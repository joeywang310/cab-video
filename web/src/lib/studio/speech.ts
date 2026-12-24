import { execFile} from 'node:child_process'
import { readFileSync, readdirSync, statSync} from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile} from 'node:fs/promises'
import { promisify} from 'node:util'
import path from 'node:path'
// Explicit `.ts` extension: render scripts load this file directly under
// --experimental-strip-types, which cannot resolve extensionless imports.
import {
composeVoiceRevision,
shortHash,
speechSignature,
VOICE_STUDIO_REVISION_PLACEHOLDER,
} from '../shared/signature.ts'
const run = promisify(execFile)
type Settings = { voice: string; rate: number}

/**
* Speech synthesis bridge shared by the news/studio pipelines, plus the WAV
* post-processing every pipeline needs (loudness alignment, silence trim,
* short-line merge/split). The workspace pipeline imports the WAV helpers
* from here because this module is also loaded directly by the Node render
* scripts (`--experimental-strip-types`), which cannot resolve extensionless
* relative imports — any relative import here must carry its `.ts` extension
* and point at a pure shared module.
*
* Consistency defaults (A1): one voice, one tempo (from `rate`), one seed for
* the whole project. Per-line mood/tempo variation is what made adjacent
* lines sound spliced together, so it is not offered here.
*/
export const SPEECH_SEED = 42
/** Gated-RMS loudness target for narration, dBFS. Consistency across lines matters more than the absolute value. */
export const TARGET_RMS_DBFS = -19
const PEAK_CEILING = 0.89
const MAX_GAIN_DB = 12
/** Lines at or below this spoken weight (~2s) are merged into a neighbour instead of synthesized alone. */
export const SHORT_LINE_WEIGHT = 10
const MIN_GROUP_WEIGHT = 14
const MAX_GROUP_LINES = 3
const MAX_GROUP_CHARS = 240

// ---------------------------------------------------------------------------
// Voice Studio location + revision (C3: single source, cache invalidation)
// ---------------------------------------------------------------------------

/**
 * Embedded voice-studio copy. cwd is web/ for the Next server and the render
 * scripts alike, so the copy is always `../voice-studio` unless overridden.
 * It is a synced snapshot of the standalone joeywang310/voice-studio repo —
 * see docs/voice-studio-sync.md before editing anything inside it.
 */
export function voiceStudioRoot(): string {
  return process.env.CAB_VOICE_STUDIO_DIR
    ? path.resolve(process.env.CAB_VOICE_STUDIO_DIR)
    : path.resolve('../voice-studio')
}

const revisionCache = new Map<string, { stamp: string; revision: string }>()

function fileStamp(file: string): string {
  try {
    const info = statSync(file)
    return `${info.mtimeMs}:${info.size}`
  } catch {
    return 'missing'
  }
}

function readJsonSafe(file: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * Stable revision of everything outside this repo that changes how a voice
 * sounds: voice-studio package version + installed model directory identity
 * + a hash of the character profile (`audio/characters/<id>/profile.json`
 * and its speaker vector, or the `voices.json` entry for built-in voices).
 * Folded into every speech signature/cache key, so retraining a character
 * or swapping weights re-synthesizes instead of reusing stale audio.
 *
 * Never derived from the current time: unchanged files give an unchanged
 * revision. Unreadable pieces degrade to explicit markers; a wholly
 * uninspectable copy yields VOICE_STUDIO_REVISION_PLACEHOLDER. Results are
 * cached per voice and re-read when a relevant file's mtime/size changes,
 * so retraining while the server runs is picked up on the next synthesis.
 */
export function voiceStudioRevision(voice: string): string {
  if (!voice.startsWith('qwen:')) return 'mac-say'
  const speakerId = voice.slice(5)
  if (!/^[\w-]{1,96}$/.test(speakerId)) return VOICE_STUDIO_REVISION_PLACEHOLDER
  const root = voiceStudioRoot()
  const dataHome = process.env.VOICE_STUDIO_HOME
    ? path.resolve(process.env.VOICE_STUDIO_HOME)
    : path.join(root, 'audio')
  const characterDir = path.join(dataHome, 'characters', speakerId)
  const profileFile = path.join(characterDir, 'profile.json')
  const speakerFile = path.join(characterDir, 'speaker.npy')
  const packageFile = path.join(root, 'package.json')
  const voicesFile = path.join(root, 'voices.json')
  const modelsDir = path.join(root, 'models')
  let modelId: string | null = null
  try {
    const models = readdirSync(modelsDir).filter((name) => !name.startsWith('.')).sort()
    modelId = models.length ? models.join('+') : null
  } catch {
    modelId = null
  }
  const stamp = [
    fileStamp(packageFile),
    fileStamp(profileFile),
    fileStamp(speakerFile),
    fileStamp(voicesFile),
    modelId ?? 'no-model',
  ].join('|')
  const cached = revisionCache.get(speakerId)
  if (cached && cached.stamp === stamp) return cached.revision

  const packageVersion = readJsonSafe(packageFile)?.version
  let profileHash: string | null = null
  try {
    const profile = readFileSync(profileFile)
    let speaker: Buffer = Buffer.alloc(0)
    try {
      speaker = readFileSync(speakerFile)
    } catch {
      // Reference-only characters have no trained speaker vector.
    }
    profileHash = shortHash(Buffer.concat([profile, speaker]))
  } catch {
    const entry = readJsonSafe(voicesFile)?.[speakerId]
    if (entry) profileHash = shortHash(JSON.stringify(entry))
  }
  const revision =
    packageVersion === undefined && modelId === null && profileHash === null
      ? VOICE_STUDIO_REVISION_PLACEHOLDER
      : composeVoiceRevision({
          packageVersion: typeof packageVersion === 'string' ? packageVersion : null,
          modelId,
          profileHash,
        })
  revisionCache.set(speakerId, { stamp, revision })
  return revision
}

/** Spoken-length weight; mirrors `captionWeight` in lib/shared/captions.ts. */
export function speechWeight(text: string): number {
return Math.max(1, text.replace(/[，。！？；：、,.!?;:\s"'“”‘’「」『』（）()[\]…—·-]/g, '').length)
}

export type SpeechGroupItem = {
weight: number
chars: number
/** Compatibility key: only adjacent items with the same key may merge (same voice/mood/tempo/seed). */
key: string
/** Whether this item is physically adjacent to the next one (false breaks merging). */
adjacentToNext: boolean
}

/**
* Plan synthesis groups: a short line is never synthesized alone — it merges
* forward into the next compatible line (or backward at the end) so prosody
* and timbre stay continuous. Returns groups of item indices, in order.
*/
export function planSpeechGroups(items: SpeechGroupItem[]): number[][] {
const groups: number[][] = []
let i = 0
while (i < items.length) {
const group = [i]
let weight = items[i].weight
let chars = items[i].chars
while (
weight < MIN_GROUP_WEIGHT &&
group.length < MAX_GROUP_LINES &&
i + group.length < items.length &&
items[i + group.length - 1].adjacentToNext &&
items[i + group.length].key === items[i].key &&
chars + items[i + group.length].chars <= MAX_GROUP_CHARS
) {
const next = i + group.length
group.push(next)
weight += items[next].weight
chars += items[next].chars
}
groups.push(group)
i += group.length
}
// A trailing short singleton merges backward into the previous group.
if (groups.length > 1) {
const last = groups[groups.length - 1]
const prev = groups[groups.length - 2]
if (
last.length === 1 &&
items[last[0]].weight <= SHORT_LINE_WEIGHT &&
prev.length < MAX_GROUP_LINES &&
items[prev[prev.length - 1]].adjacentToNext &&
items[last[0]].key === items[prev[0]].key &&
prev.reduce((sum, idx) => sum + items[idx].chars, 0) + items[last[0]].chars <= MAX_GROUP_CHARS
) {
prev.push(last[0])
groups.pop()
}
}
return groups
}

/**
 * Filter full-project speech groups down to those containing at least one
 * requested candidate index. Keeping the full-project group boundaries ensures
 * single-block re-synthesis writes the exact same group signature that a full
 * export expects, preventing redundant re-synthesis on export.
 */
export function selectSpeechGroups(groups: number[][], targetIndices: ReadonlySet<number> | null): number[][] {
  if (!targetIndices) return groups
  return groups.filter((group) => group.some((idx) => targetIndices.has(idx)))
}

/** Join lines for one synthesis pass, adding a clause pause where punctuation is missing. */
export function joinSpeechTexts(texts: string[]): string {
let joined = ''
for (const text of texts) {
const clean = text.trim()
if (!clean) continue
if (joined &&!/[，。！？；：、,.!?;:…]$/.test(joined)) joined += '，'
joined += clean
}
return joined
}

// ---------------------------------------------------------------------------
// WAV parsing / processing (pure Node, no ffmpeg dependency)
// ---------------------------------------------------------------------------

export type PcmAudio = {
sampleRate: number
channels: number
/** Interleaved samples in [-1, 1]. */
samples: Float32Array
}

export function parseWav(buf: Buffer): PcmAudio {
if (buf.length < 44 || buf.toString('ascii', 0, 4)!== 'RIFF' || buf.toString('ascii', 8, 12)!== 'WAVE') {
throw new Error('音频不是有效的 WAV 文件')
}
let offset = 12
let audioFormat = 1
let channels = 0
let sampleRate = 0
let bitsPerSample = 0
let dataOffset = -1
let dataSize = 0
while (offset + 8 <= buf.length) {
const id = buf.toString('ascii', offset, offset + 4)
const size = buf.readUInt32LE(offset + 4)
const body = offset + 8
if (id === 'fmt ' && body + 16 <= buf.length) {
audioFormat = buf.readUInt16LE(body)
channels = buf.readUInt16LE(body + 2)
sampleRate = buf.readUInt32LE(body + 4)
bitsPerSample = buf.readUInt16LE(body + 14)
// WAVE_FORMAT_EXTENSIBLE: real format is the first u16 of the SubFormat GUID.
if (audioFormat === 0xfffe && size >= 40 && body + 26 <= buf.length) {
audioFormat = buf.readUInt16LE(body + 24)
}
} else if (id === 'data') {
dataOffset = body
dataSize = Math.min(size, buf.length - body)
break
}
offset = body + size + (size % 2)
}
if (dataOffset < 0 || dataSize <= 0 || sampleRate <= 0 || channels <= 0) {
throw new Error('WAV 文件缺少音频数据')
}
const supported =
(audioFormat === 1 && (bitsPerSample === 16 || bitsPerSample === 24 || bitsPerSample === 32)) ||
(audioFormat === 3 && bitsPerSample === 32)
if (!supported) {
throw new Error(`不支持的 WAV 格式：format=${audioFormat} bits=${bitsPerSample}（仅支持 PCM 16/24/32 与 float32）`)
}
const bytesPerSample = bitsPerSample / 8
const totalSamples = Math.floor(dataSize / bytesPerSample)
const samples = new Float32Array(totalSamples)
for (let i = 0; i < totalSamples; i++) {
const pos = dataOffset + i * bytesPerSample
if (audioFormat === 3) {
samples[i] = buf.readFloatLE(pos)
} else if (bitsPerSample === 16) {
samples[i] = buf.readInt16LE(pos) / 32768
} else if (bitsPerSample === 24) {
let v = buf[pos] | (buf[pos + 1] << 8) | (buf[pos + 2] << 16)
if (v & 0x800000) v |= ~0xffffff
samples[i] = v / 8388608
} else {
samples[i] = buf.readInt32LE(pos) / 2147483648
}
}
return { sampleRate, channels, samples}
}

export function encodeWav16(audio: PcmAudio): Buffer {
const { sampleRate, channels, samples} = audio
const dataSize = samples.length * 2
const buf = Buffer.alloc(44 + dataSize)
buf.write('RIFF', 0, 'ascii')
buf.writeUInt32LE(36 + dataSize, 4)
buf.write('WAVE', 8, 'ascii')
buf.write('fmt ', 12, 'ascii')
buf.writeUInt32LE(16, 16)
buf.writeUInt16LE(1, 20)
buf.writeUInt16LE(channels, 22)
buf.writeUInt32LE(sampleRate, 24)
buf.writeUInt32LE(sampleRate * channels * 2, 28)
buf.writeUInt16LE(channels * 2, 32)
buf.writeUInt16LE(16, 34)
buf.write('data', 36, 'ascii')
buf.writeUInt32LE(dataSize, 40)
for (let i = 0; i < samples.length; i++) {
const clamped = Math.max(-1, Math.min(1, samples[i]))
buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2)
}
return buf
}

function frameCount(audio: PcmAudio): number {
return Math.floor(audio.samples.length / audio.channels)
}

function windowRmsDb(audio: PcmAudio, startFrame: number, frames: number): number {
const { samples, channels} = audio
let sumSq = 0
let count = 0
const end = Math.min(frameCount(audio), startFrame + frames)
for (let f = startFrame; f < end; f++) {
for (let c = 0; c < channels; c++) {
const s = samples[f * channels + c]
sumSq += s * s
count++
}
}
if (!count) return -Infinity
return 10 * Math.log10(sumSq / count + 1e-12)
}

/** Trim head/tail silence (below -45 dBFS), keeping a short pad so speech onset isn't clipped. */
function trimSilence(audio: PcmAudio): PcmAudio {
const total = frameCount(audio)
const win = Math.max(1, Math.round(audio.sampleRate * 0.01)) // 10ms
const thresholdDb = -45
let first = -1
let last = -1
for (let start = 0; start < total; start += win) {
if (windowRmsDb(audio, start, win) > thresholdDb) {
if (first === -1) first = start
last = start + win
}
}
if (first === -1) return audio // all silence: leave untouched, caller decides
const headPad = Math.round(audio.sampleRate * 0.03)
const tailPad = Math.round(audio.sampleRate * 0.08)
const from = Math.max(0, first - headPad)
const to = Math.min(total, last + tailPad)
if (from === 0 && to === total) return audio
return {
sampleRate: audio.sampleRate,
channels: audio.channels,
samples: audio.samples.slice(from * audio.channels, to * audio.channels),
}
}

/** Gated RMS loudness in dBFS (absolute + relative gating, LUFS-style approximation). */
function gatedRmsDb(audio: PcmAudio): number {
const total = frameCount(audio)
const win = Math.max(1, Math.round(audio.sampleRate * 0.1)) // 100ms blocks
const blockDb: number[] = []
for (let start = 0; start < total; start += win) {
blockDb.push(windowRmsDb(audio, start, Math.min(win, total - start)))
}
const aboveAbsolute = blockDb.filter((db) => db > -70)
if (!aboveAbsolute.length) return -Infinity
const meanPower = (dbs: number[]) => dbs.reduce((sum, db) => sum + 10 ** (db / 10), 0) / dbs.length
const ungatedDb = 10 * Math.log10(meanPower(aboveAbsolute))
const gated = aboveAbsolute.filter((db) => db > ungatedDb - 20)
return 10 * Math.log10(meanPower(gated.length? gated: aboveAbsolute))
}

function normalizeLoudness(audio: PcmAudio, targetDb = TARGET_RMS_DBFS): PcmAudio {
const currentDb = gatedRmsDb(audio)
if (!Number.isFinite(currentDb)) return audio
let gainDb = Math.max(-MAX_GAIN_DB, Math.min(MAX_GAIN_DB, targetDb - currentDb))
let peak = 0
for (const s of audio.samples) peak = Math.max(peak, Math.abs(s))
if (peak > 0) {
const maxGainDb = 20 * Math.log10(PEAK_CEILING / peak)
gainDb = Math.min(gainDb, maxGainDb)
}
if (Math.abs(gainDb) < 0.1) return audio
const gain = 10 ** (gainDb / 20)
const samples = new Float32Array(audio.samples.length)
for (let i = 0; i < samples.length; i++) samples[i] = audio.samples[i] * gain
return {...audio, samples}
}

/**
* Post-process one synthesized WAV: trim head/tail silence, align loudness to
* the shared target, re-encode as 16-bit PCM. Duration is measured from the
* processed audio, not the synthesizer's manifest.
*/
export function processSpeechWav(buf: Buffer): { wav: Buffer; durationSec: number; audio: PcmAudio} {
const audio = normalizeLoudness(trimSilence(parseWav(buf)))
const durationSec = frameCount(audio) / audio.sampleRate
if (!(durationSec > 0)) throw new Error('合成音频为空')
return { wav: encodeWav16(audio), durationSec, audio}
}

/**
* Split one merged synthesis back into per-line WAVs. Boundaries start from
* spoken-weight proportions and snap to the quietest 10ms window nearby
* (the inter-sentence pause), so cuts land between words rather than inside
* them. Slices are not re-normalized — the merged audio was aligned as a
* whole, keeping loudness continuous across the cut.
*/
export function splitSpeechAudio(audio: PcmAudio, weights: number[]): { wav: Buffer; durationSec: number}[] {
const total = frameCount(audio)
const totalWeight = weights.reduce((a, b) => a + Math.max(1, b), 0)
const win = Math.max(1, Math.round(audio.sampleRate * 0.01))
const minSlice = Math.round(audio.sampleRate * 0.15)
const bounds: number[] = [0]
let accWeight = 0
for (let i = 0; i < weights.length - 1; i++) {
accWeight += Math.max(1, weights[i])
const target = Math.round((accWeight / totalWeight) * total)
const search = Math.min(Math.round(audio.sampleRate * 0.35), Math.floor(total / (weights.length * 4)))
const lo = Math.max(bounds[bounds.length - 1] + minSlice, target - search)
const hi = Math.min(total - minSlice * (weights.length - 1 - i), target + search)
let best = Math.max(lo, Math.min(hi, target))
let bestDb = Infinity
for (let start = lo; start <= hi; start += win) {
const db = windowRmsDb(audio, start, win)
if (db < bestDb) {
bestDb = db
best = start
}
}
bounds.push(best)
}
bounds.push(total)

const fade = Math.max(1, Math.round(audio.sampleRate * 0.004))
return weights.map((_, i) => {
const from = bounds[i]
const to = bounds[i + 1]
const samples = audio.samples.slice(from * audio.channels, to * audio.channels)
const frames = to - from
for (let f = 0; f < Math.min(fade, frames); f++) {
const gainIn = f / fade
const gainOut = (frames - 1 - f) / fade
for (let c = 0; c < audio.channels; c++) {
samples[f * audio.channels + c] *= gainIn
samples[(frames - 1 - f) * audio.channels + c] *= Math.max(0, gainOut)
}
}
const slice: PcmAudio = { sampleRate: audio.sampleRate, channels: audio.channels, samples}
return { wav: encodeWav16(slice), durationSec: frames / audio.sampleRate}
})
}

// ---------------------------------------------------------------------------
// On-disk speech cache (B1: preview audio == export audio)
// ---------------------------------------------------------------------------

/**
* Preview synthesis (news/studio routes) and export synthesis (render
* scripts) both go through `synthesize`, so caching at that layer makes the
* export reuse the exact WAV the user previewed instead of re-synthesizing.
* The cache key covers everything that changes the audio: post-processing
* version, voice-studio revision (package/model/character profile), voice,
* rate, seed and the group's member texts (group composition
* matters — the same joined string split differently slices differently).
* Entries are the *processed* group WAV (trimmed + loudness-aligned), so a
* cache hit slices byte-identically to the preview.
*
* Location: CAB_SPEECH_CACHE_DIR, else `<repo-root>/.speech-cache` (cwd is
* web/ for both the Next server and the render scripts, same assumption as
* `voiceStudioRoot()` above). Bounded by TTL + total size with
* opportunistic oldest-first eviction on write; any cache I/O failure
* degrades to plain synthesis rather than failing the request.
*/
const SPEECH_CACHE_VERSION = 'speech-cache-v1-proc2'
const SPEECH_CACHE_TTL_MS = 7 * 24 * 3600 * 1000
const SPEECH_CACHE_MAX_BYTES = 512 * 1024 * 1024
let lastCacheSweep = 0

export function speechCacheDir(): string {
return process.env.CAB_SPEECH_CACHE_DIR
? path.resolve(process.env.CAB_SPEECH_CACHE_DIR)
: path.resolve('../.speech-cache')
}

function speechCacheKey(settings: Settings, memberTexts: string[]): string {
// The voice-studio revision is part of the key: retraining the character or
// swapping model weights must not hit audio synthesized by the old voice.
return speechSignature(
[SPEECH_CACHE_VERSION, voiceStudioRevision(settings.voice), settings.voice, settings.rate, SPEECH_SEED, memberTexts],
40,
)
}

async function readSpeechCache(key: string): Promise<Buffer | null> {
try {
const file = path.join(speechCacheDir(), key + '.wav')
const info = await stat(file)
if (info.size <= 44 || Date.now() - info.mtimeMs > SPEECH_CACHE_TTL_MS) return null
const wav = await readFile(file)
parseWav(wav) // validate; a corrupt entry is a miss, overwritten on write
return wav
} catch {
return null
}
}

async function writeSpeechCache(key: string, wav: Buffer): Promise<void> {
try {
const dir = speechCacheDir()
await mkdir(dir, { recursive: true})
const tmp = path.join(dir, `.${key}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`)
await writeFile(tmp, wav)
await rename(tmp, path.join(dir, key + '.wav'))
void sweepSpeechCache(dir)
} catch {
// Cache is best-effort; synthesis result is already in hand.
}
}

/** Evict expired entries, then oldest-first until under the size cap. Throttled per process. */
async function sweepSpeechCache(dir: string): Promise<void> {
const now = Date.now()
if (now - lastCacheSweep < 60_000) return
lastCacheSweep = now
try {
const names = (await readdir(dir)).filter((n) => n.endsWith('.wav'))
const entries = await Promise.all(
names.map(async (name) => {
const info = await stat(path.join(dir, name)).catch(() => null)
return info ? { name, size: info.size, mtimeMs: info.mtimeMs} : null
}),
)
let total = 0
const alive: { name: string; size: number; mtimeMs: number}[] = []
for (const entry of entries) {
if (!entry) continue
if (now - entry.mtimeMs > SPEECH_CACHE_TTL_MS) {
await rm(path.join(dir, entry.name), { force: true}).catch(() => {})
} else {
total += entry.size
alive.push(entry)
}
}
alive.sort((a, b) => a.mtimeMs - b.mtimeMs)
for (const entry of alive) {
if (total <= SPEECH_CACHE_MAX_BYTES) break
await rm(path.join(dir, entry.name), { force: true}).catch(() => {})
total -= entry.size
}
} catch {
// ignore
}
}

// ---------------------------------------------------------------------------
// Synthesis
// ---------------------------------------------------------------------------

async function mac({ voice, rate}: Settings, text: string, file: string) {
if (!['Tingting', 'Meijia'].includes(voice)) throw Error('音色不可用')
await run(
'/usr/bin/say',
[
'-v',
voice,
'-r',
String(rate),
'-o',
file,
'--file-format=WAVE',
'--data-format=LEI16@22050',
'--',
text.replace(/[[\]]/g, ''),
],
{ timeout: 15000},
)
const wav = await readFile(file)
if (wav.length <= 44) throw Error('语音为空')
return wav
}

// 一次提交一批台词，只加载一次模型。短句与相邻句合并合成再切分，
// 避免逐句独立合成的音色/韵律跳变；每条返回的时长以处理后 WAV 实测为准。
export async function synthesize(settings: Settings, texts: string[], dir: string) {
if (!texts.length) return []
const groups = planSpeechGroups(
texts.map((text) => ({
weight: speechWeight(text),
chars: text.trim().length,
key: 'same-voice',
adjacentToNext: true,
})),
)
const groupTexts = groups.map((group) => joinSpeechTexts(group.map((idx) => texts[idx])))
// B1: reuse the exact processed group WAV from preview when the group
// (voice/rate/seed/member texts) matches; only cache misses synthesize.
const groupKeys = groups.map((group) => speechCacheKey(settings, group.map((idx) => texts[idx].trim())))
const cachedWavs = await Promise.all(groupKeys.map((key) => readSpeechCache(key)))
const missIdx = groups.map((_, i) => i).filter((i) => !cachedWavs[i])
const processedGroups: { wav: Buffer; durationSec: number; audio: PcmAudio}[] = new Array(groups.length)
cachedWavs.forEach((wav, i) => {
if (!wav) return
const audio = parseWav(wav)
processedGroups[i] = { wav, durationSec: frameCount(audio) / audio.sampleRate, audio}
})
if (missIdx.length) {
const missTexts = missIdx.map((i) => groupTexts[i])
const tmp = await mkdtemp(path.join(dir, 'speech-'))
try {
let missWavs: Buffer[]
if (!settings.voice.startsWith('qwen:')) {
missWavs = []
for (const text of missTexts) missWavs.push(await mac(settings, text, path.join(tmp, 'voice.wav')))
} else {
const voice = settings.voice.slice(5)
if (!/^[\w-]{1,96}$/.test(voice)) throw Error('无效人物')
const root = voiceStudioRoot()
const input = path.join(tmp, 'lines.json'),
out = path.join(tmp, 'output')
const tempo = Math.max(0.8, Math.min(1.2, settings.rate / 180))
await writeFile(
input,
JSON.stringify(missTexts.map((text, i) => ({ id: 'line' + i, text, voice, tempo, seed: SPEECH_SEED}))),
)
await run(path.join(root, 'voice'), ['batch', input, '--out', out], {
cwd: root,
timeout: 2700000,
maxBuffer: 8 * 1024 * 1024,
})
const manifest = JSON.parse(await readFile(path.join(out, 'manifest.json'), 'utf8'))
missWavs = await Promise.all(
missTexts.map(async (_, i) => {
const duration = manifest[i]?.duration
if (!(duration > 0) || manifest[i].id!== 'line' + i) throw Error('配音清单异常')
const wav = await readFile(path.join(out, voice, 'line' + i + '.wav'))
if (wav.length <= 44) throw Error('配音文件为空')
return wav
}),
)
}
await Promise.all(
missIdx.map(async (groupIdx, i) => {
const processed = processSpeechWav(missWavs[i])
processedGroups[groupIdx] = processed
await writeSpeechCache(groupKeys[groupIdx], processed.wav)
}),
)
} finally {
await rm(tmp, { recursive: true, force: true})
}
}

const results: { wav: Buffer; duration: number}[] = new Array(texts.length)
groups.forEach((group, groupIdx) => {
const processed = processedGroups[groupIdx]
if (group.length === 1) {
results[group[0]] = { wav: processed.wav, duration: processed.durationSec}
} else {
const slices = splitSpeechAudio(
processed.audio,
group.map((idx) => speechWeight(texts[idx])),
)
group.forEach((textIdx, sliceIdx) => {
results[textIdx] = { wav: slices[sliceIdx].wav, duration: slices[sliceIdx].durationSec}
})
}
})
return results
}
