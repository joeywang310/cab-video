import 'server-only'
import { createHash } from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { applyPronunciation } from './pronunciation'
import { buildCaptionSegments, extractWavEnvelope, splitCaptionChunks } from './captions'
import {
  joinSpeechTexts,
  planSpeechGroups,
  processSpeechWav,
  speechWeight,
  splitSpeechAudio,
  type PcmAudio,
} from '../studio/speech'
import {
  computeTimeline,
  FPS,
  resolveBlockVoice,
  type BlockAudio,
  type SceneBlock,
  type VideoProject,
} from './schema'
import { ensureProjectDirs, projectFilePath } from './store'

export { buildCaptionSegments, extractWavEnvelope, splitCaptionChunks }

const execFileAsync = promisify(execFile)

export type SynthesisProgress = {
  current: number
  total: number
  blockId?: string
  engine: 'qwen' | 'mac'
}

export type SynthesisInput = {
  blockId: string
  voice: string
  text: string
  spokenText: string
  mood: SceneBlock['mood']
  strength: number
  tempo: number
  seed: number
}

/**
 * Cache signature. `proc2` versions the post-processing (loudness alignment
 * + silence trim + short-block merge/split): bumping it re-synthesizes
 * existing projects once so old unprocessed audio isn't mixed with new.
 */
const SIGNATURE_VERSION = 'proc2'

export function buildVoiceSignature(input: Omit<SynthesisInput, 'blockId'>) {
  return createHash('sha1')
    .update(
      JSON.stringify([
        SIGNATURE_VERSION,
        input.voice,
        input.spokenText.trim(),
        input.mood,
        Number(input.strength.toFixed(2)),
        Number(input.tempo.toFixed(2)),
        input.seed,
      ]),
    )
    .digest('hex')
    .slice(0, 16)
}

async function runVoiceBatchWithProgress(
  voiceStudioRoot: string,
  manifestInputPath: string,
  outDir: string,
  onStep?: (current: number, total: number) => void,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let stderrBuf = ''
    let lineBuf = ''
    const child = spawn(
      path.join(voiceStudioRoot, 'voice'),
      ['batch', manifestInputPath, '--format', 'wav', '--out', outDir],
      { cwd: voiceStudioRoot },
    )
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      reject(new Error('Voice Studio 批量配音超时'))
    }, 2_700_000)

    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8')
      stderrBuf += text
      lineBuf += text
      const lines = lineBuf.split(/\r?\n/)
      lineBuf = lines.pop() ?? ''
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) continue
        try {
          const evt = JSON.parse(trimmed) as { stage?: string; current?: number; total?: number }
          if (evt.stage === 'batch' && typeof evt.current === 'number' && typeof evt.total === 'number') {
            onStep?.(evt.current, evt.total)
          }
        } catch {
          // ignore non-JSON stderr
        }
      }
    })

    child.on('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error(stderrBuf.slice(-400) || `Voice Studio 退出码 ${code}`))
    })
  })
}

async function synthesizeMac(voiceName: string, spokenText: string, tempo: number): Promise<Buffer> {
  const macVoice = voiceName === 'Meijia' ? 'Meijia' : 'Tingting'
  const rate = Math.round(Math.max(130, Math.min(240, 185 * tempo)))
  const tmp = await mkdtemp(path.join(tmpdir(), 'cab-mac-voice-'))
  const outWavPath = path.join(tmp, 'voice.wav')
  try {
    await execFileAsync(
      '/usr/bin/say',
      [
        '-v',
        macVoice,
        '-r',
        String(rate),
        '-o',
        outWavPath,
        '--file-format=WAVE',
        '--data-format=LEI16@22050',
        '--',
        spokenText.replace(/[[\]]/g, ''),
      ],
      { timeout: 30_000 },
    )
    const wav = await readFile(outWavPath)
    if (wav.length <= 44) throw new Error('macOS 系统语音输出为空')
    return wav
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => {})
  }
}

type Candidate = SynthesisInput & {
  block: SceneBlock
  index: number
  signature: string
  filename: string
}

type SpeechGroup = {
  members: Candidate[]
  /** Merged spoken text actually sent to the synthesizer. */
  spokenText: string
  text: string
  engine: 'qwen' | 'mac'
}

/**
 * Synthesize one or more blocks using Voice Studio (`./voice batch`) or the
 * macOS `say` fallback. Results are written directly into
 * `<projectDir>/voice/<blockId>-<signature>.wav` so browser preview and
 * Remotion MP4 export share the exact same audio files without re-synthesis.
 *
 * Consistency rules (A1): mood/strength/tempo come from the project defaults
 * unless a block is explicitly marked `voiceOverride`; short blocks merge
 * into a compatible neighbour for synthesis and are split back afterwards;
 * every WAV is loudness-aligned and silence-trimmed before it is stored.
 * Cache reuse verifies the file actually exists and is non-empty (A5).
 */
export async function synthesizeProjectBlocks(
  project: VideoProject,
  blockIds?: string[],
  options?: { force?: boolean; onProgress?: (progress: SynthesisProgress) => void },
): Promise<{ updatedBlocks: Record<string, BlockAudio>; synthesized: number; reused: number }> {
  if (process.platform !== 'darwin' || process.env.VERCEL) {
    throw new Error('本地配音需要在 Mac 本地环境运行')
  }

  await ensureProjectDirs(project.id)
  const targetSet = blockIds?.length ? new Set(blockIds) : null

  const defaultMood = project.voiceConfig.defaultMood ?? 'natural'
  const defaultStrength = project.voiceConfig.defaultStrength ?? 0.75
  const defaultTempo = project.voiceConfig.defaultTempo || 1.04

  const candidates: Candidate[] = []
  project.blocks.forEach((block, index) => {
    if (targetSet && !targetSet.has(block.id)) return
    const rawText = block.text.trim()
    if (!rawText) return
    const voice = resolveBlockVoice(project, block)
    if (!voice || voice === 'off') return

    const spokenText = (
      block.spokenText.trim() ||
      (project.voiceConfig.autoPronunciation ? applyPronunciation(rawText) : rawText)
    ).slice(0, 240)

    const override = block.voiceOverride === true
    const mood = override ? block.mood || defaultMood : defaultMood
    const tempo = Math.max(
      0.8,
      Math.min(1.2, override ? block.tempo || defaultTempo : defaultTempo),
    )
    candidates.push({
      block,
      index,
      blockId: block.id,
      voice,
      text: rawText,
      spokenText,
      mood,
      strength: mood === 'natural' ? 0 : Math.max(0, Math.min(2, override ? (block.strength ?? defaultStrength) : defaultStrength)),
      tempo,
      seed: block.seed ?? 42,
      signature: '',
      filename: '',
    })
  })

  // Group short blocks into compatible neighbours (same voice/mood/tempo/seed,
  // physically adjacent in the project) for one continuous synthesis pass.
  const groupPlans = planSpeechGroups(
    candidates.map((candidate, i) => ({
      weight: speechWeight(candidate.spokenText),
      chars: candidate.spokenText.length,
      key: [candidate.voice, candidate.mood, candidate.strength, candidate.tempo, candidate.seed].join('|'),
      adjacentToNext: i + 1 < candidates.length && candidates[i + 1].index === candidate.index + 1,
    })),
  )
  const groups: SpeechGroup[] = groupPlans.map((plan) => {
    const members = plan.map((i) => candidates[i])
    const spokenText = joinSpeechTexts(members.map((m) => m.spokenText))
    members.forEach((member, pos) => {
      // Group composition is part of the signature: editing a neighbour's
      // text re-synthesizes the whole group, keeping the split consistent.
      member.signature = buildVoiceSignature({
        ...member,
        spokenText: members.length > 1 ? `${spokenText}#${pos + 1}/${members.length}` : member.spokenText,
      })
      member.filename = `${member.blockId}-${member.signature}.wav`
    })
    return {
      members,
      spokenText,
      text: joinSpeechTexts(members.map((m) => m.text)),
      engine: members[0].voice.startsWith('qwen:') ? 'qwen' : 'mac',
    }
  })

  // Cache reuse: signature match AND the file is really there and non-empty.
  // A group is reused only when every member is cached; otherwise the whole
  // group is re-synthesized so the split stays consistent.
  const updatedBlocks: Record<string, BlockAudio> = {}
  let reused = 0
  const pendingGroups: SpeechGroup[] = []
  for (const group of groups) {
    let allCached = !options?.force
    if (allCached) {
      for (const member of group.members) {
        if (member.block.audio?.signature !== member.signature || member.block.audio.file !== member.filename) {
          allCached = false
          break
        }
        const fileStat = await stat(projectFilePath(project.id, 'voice', member.filename)).catch(() => null)
        if (!fileStat || fileStat.size <= 44) {
          allCached = false
          break
        }
      }
    }
    if (allCached) {
      reused += group.members.length
    } else {
      pendingGroups.push(group)
    }
  }

  const totalPending = pendingGroups.reduce((sum, g) => sum + g.members.length, 0)
  let completedBlocks = 0
  const reportProgress = (group: SpeechGroup) => {
    completedBlocks += group.members.length
    options?.onProgress?.({
      current: completedBlocks,
      total: totalPending,
      blockId: group.members[0].blockId,
      engine: group.engine,
    })
  }

  const storeGroupAudio = async (group: SpeechGroup, rawWav: Buffer) => {
    const processed = processSpeechWav(rawWav)
    const slices =
      group.members.length === 1
        ? [{ wav: processed.wav, durationSec: processed.durationSec }]
        : splitSpeechAudio(
            processed.audio as PcmAudio,
            group.members.map((m) => speechWeight(m.spokenText)),
          )
    for (const [pos, member] of group.members.entries()) {
      const slice = slices[pos]
      const dstWav = projectFilePath(project.id, 'voice', member.filename)
      await writeFile(dstWav, slice.wav)
      const acoustic = await extractWavEnvelope(dstWav)
      updatedBlocks[member.blockId] = {
        signature: member.signature,
        file: member.filename,
        durationSec: slice.durationSec,
        captions: buildCaptionSegments(member.text, slice.durationSec, acoustic, member.spokenText),
        updatedAt: new Date().toISOString(),
      }
    }
  }

  // 1. Qwen3-TTS batch in a single model load (one entry per group)
  const qwenGroups = pendingGroups.filter((g) => g.engine === 'qwen')
  if (qwenGroups.length > 0) {
    const tmp = await mkdtemp(path.join(tmpdir(), 'cab-vs-'))
    try {
      const voiceStudioRoot = path.resolve(process.cwd(), '../voice-studio')
      const manifestInputPath = path.join(tmp, 'batch.json')
      const outDir = path.join(tmp, 'out')

      const batchPayload = qwenGroups.map((group, idx) => {
        const head = group.members[0]
        const speakerId = head.voice.slice(5)
        if (!/^[\w-]{1,96}$/.test(speakerId)) {
          throw new Error(`无效的千问音色 ID：${speakerId}`)
        }
        return {
          id: `seg_${idx}`,
          voice: speakerId,
          text: group.text,
          spokenText: group.spokenText,
          mood: head.mood,
          strength: head.strength,
          tempo: head.tempo,
          pause: 0,
          seed: head.seed,
        }
      })

      await writeFile(manifestInputPath, JSON.stringify(batchPayload, null, 2), 'utf8')
      await runVoiceBatchWithProgress(voiceStudioRoot, manifestInputPath, outDir, (current) => {
        const group = qwenGroups[current - 1]
        if (group) {
          options?.onProgress?.({
            current: Math.min(totalPending, completedBlocks + group.members.length),
            total: totalPending,
            blockId: group.members[0].blockId,
            engine: 'qwen',
          })
        }
      })

      const manifest = JSON.parse(await readFile(path.join(outDir, 'manifest.json'), 'utf8')) as Array<{
        id: string
        voice: string
        file: string
        duration: number
      }>

      for (const [idx, group] of qwenGroups.entries()) {
        const item = manifest.find((m) => m.id === `seg_${idx}`) ?? manifest[idx]
        if (!item || !(item.duration > 0)) {
          throw new Error(
            `Voice Studio 未返回段落 ${group.members.map((m) => m.blockId).join(', ')} 的音频`,
          )
        }
        const srcWav = path.join(
          outDir,
          item.file || path.join(group.members[0].voice.slice(5), `seg_${idx}.wav`),
        )
        await storeGroupAudio(group, await readFile(srcWav))
        completedBlocks += group.members.length
      }
    } finally {
      await rm(tmp, { recursive: true, force: true }).catch(() => {})
    }
  }

  // 2. macOS system speech fallback
  for (const group of pendingGroups.filter((g) => g.engine === 'mac')) {
    const head = group.members[0]
    const voiceName = head.voice.startsWith('mac:') ? head.voice.slice(4) : head.voice
    await storeGroupAudio(group, await synthesizeMac(voiceName, group.spokenText, head.tempo))
    reportProgress(group)
  }

  return {
    updatedBlocks,
    synthesized: Object.keys(updatedBlocks).length,
    reused,
  }
}

export function generateSrt(project: VideoProject): string {
  const formatSrtTime = (ms: number) => {
    const safe = Math.max(0, Math.round(ms))
    const h = Math.floor(safe / 3_600_000)
    const m = Math.floor((safe % 3_600_000) / 60_000)
    const s = Math.floor((safe % 60_000) / 1000)
    const msRem = safe % 1000
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(msRem).padStart(3, '0')}`
  }

  // Same timeline as the rendered movie, so SRT cues don't drift from picture.
  const { entries } = computeTimeline(project)
  let index = 1
  const lines: string[] = []

  for (const entry of entries) {
    const { block } = entry
    const offsetMs = (entry.audioOffsetFrames / FPS) * 1000
    const spokenSec = block.audio?.durationSec ?? Math.max(1.8, block.text.length / 4.6)
    const captions =
      block.audio?.captions?.length
        ? block.audio.captions
        : block.text.trim()
          ? buildCaptionSegments(block.text, spokenSec, null, block.spokenText || block.text)
          : []
    const startMs = (entry.startFrame / FPS) * 1000 + offsetMs
    for (const seg of captions) {
      lines.push(
        String(index++),
        `${formatSrtTime(startMs + seg.startMs)} --> ${formatSrtTime(startMs + seg.endMs)}`,
        seg.text,
        '',
      )
    }
  }
  return lines.join('\n')
}
