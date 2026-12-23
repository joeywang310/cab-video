import 'server-only'
import { createHash } from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { applyPronunciation } from './pronunciation'
import { buildCaptionSegments, extractWavEnvelope, splitCaptionChunks } from './captions'
import {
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

export function buildVoiceSignature(input: Omit<SynthesisInput, 'blockId'>) {
  return createHash('sha1')
    .update(
      JSON.stringify([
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

async function synthesizeMac(
  voiceName: string,
  spokenText: string,
  tempo: number,
  outWavPath: string,
): Promise<{ durationSec: number }> {
  const macVoice = voiceName === 'Meijia' ? 'Meijia' : 'Tingting'
  const rate = Math.round(Math.max(130, Math.min(240, 185 * tempo)))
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
      spokenText.replace(/[\[\]]/g, ''),
    ],
    { timeout: 20_000 },
  )
  const wav = await readFile(outWavPath)
  const dataOffset = wav.indexOf('data')
  if (dataOffset < 0 || !wav.readUInt32LE(dataOffset + 4)) {
    throw new Error('macOS 系统语音输出为空')
  }
  return { durationSec: wav.readUInt32LE(dataOffset + 4) / 44100 }
}

/**
 * Synthesize one or more blocks using Voice Studio (`./voice batch` with full mood, strength,
 * spokenText, tempo, seed support) or macOS `say` fallback.
 * Results are written directly into `<projectDir>/voice/<blockId>-<signature>.wav` so
 * browser preview and Remotion MP4 export share the exact same audio files without re-synthesis.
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
  const qwenTasks: (SynthesisInput & { signature: string; filename: string })[] = []
  const macTasks: (SynthesisInput & { signature: string; filename: string })[] = []
  const updatedBlocks: Record<string, BlockAudio> = {}
  let reused = 0

  for (const block of project.blocks) {
    if (targetSet && !targetSet.has(block.id)) continue
    const rawText = block.text.trim()
    if (!rawText) continue
    const voice = resolveBlockVoice(project, block)
    if (!voice || voice === 'off') continue

    const spokenText = (
      block.spokenText.trim() ||
      (project.voiceConfig.autoPronunciation ? applyPronunciation(rawText) : rawText)
    ).slice(0, 240)

    const tempo = Math.max(0.8, Math.min(1.2, block.tempo || project.voiceConfig.defaultTempo || 1.04))
    const input: SynthesisInput = {
      blockId: block.id,
      voice,
      text: rawText,
      spokenText,
      mood: block.mood || 'natural',
      strength: block.mood === 'natural' ? 0 : Math.max(0, Math.min(2, block.strength ?? 0.75)),
      tempo,
      seed: block.seed ?? 42,
    }
    const signature = buildVoiceSignature(input)
    const filename = `${block.id}-${signature}.wav`

    if (!options?.force && block.audio?.signature === signature && block.audio.file === filename) {
      reused++
      continue
    }

    if (voice.startsWith('qwen:')) {
      qwenTasks.push({ ...input, signature, filename })
    } else {
      macTasks.push({ ...input, signature, filename })
    }
  }

  const totalPending = qwenTasks.length + macTasks.length

  // 1. Run Qwen3-TTS batch in a single model load with full emotion + spokenText + seed
  if (qwenTasks.length > 0) {
    const tmp = await mkdtemp(path.join(tmpdir(), 'cab-vs-'))
    try {
      const voiceStudioRoot = path.resolve(process.cwd(), '../voice-studio')
      const manifestInputPath = path.join(tmp, 'batch.json')
      const outDir = path.join(tmp, 'out')

      const batchPayload = qwenTasks.map((task, idx) => {
        const speakerId = task.voice.slice(5)
        if (!/^[\w-]{1,96}$/.test(speakerId)) {
          throw new Error(`无效的千问音色 ID：${speakerId}`)
        }
        return {
          id: `seg_${idx}`,
          voice: speakerId,
          text: task.text,
          spokenText: task.spokenText,
          mood: task.mood,
          strength: task.strength,
          tempo: task.tempo,
          pause: 0,
          seed: task.seed,
        }
      })

      await writeFile(manifestInputPath, JSON.stringify(batchPayload, null, 2), 'utf8')
      await runVoiceBatchWithProgress(voiceStudioRoot, manifestInputPath, outDir, (current) => {
        const task = qwenTasks[current - 1]
        options?.onProgress?.({
          current,
          total: totalPending,
          blockId: task?.blockId,
          engine: 'qwen',
        })
      })

      const manifest = JSON.parse(await readFile(path.join(outDir, 'manifest.json'), 'utf8')) as Array<{
        id: string
        voice: string
        file: string
        duration: number
      }>

      for (const [idx, task] of qwenTasks.entries()) {
        const item = manifest.find((m) => m.id === `seg_${idx}`) ?? manifest[idx]
        if (!item || !(item.duration > 0)) {
          throw new Error(`Voice Studio 未返回段落 ${task.blockId} 的音频`)
        }
        const srcWav = path.join(outDir, item.file || path.join(task.voice.slice(5), `seg_${idx}.wav`))
        const dstWav = projectFilePath(project.id, 'voice', task.filename)
        await copyFile(srcWav, dstWav)
        const acoustic = await extractWavEnvelope(dstWav)
        updatedBlocks[task.blockId] = {
          signature: task.signature,
          file: task.filename,
          durationSec: Number(item.duration),
          captions: buildCaptionSegments(task.text, Number(item.duration), acoustic),
          updatedAt: new Date().toISOString(),
        }
      }
    } finally {
      await rm(tmp, { recursive: true, force: true }).catch(() => {})
    }
  }

  // 2. Run macOS system speech fallback if selected
  for (const [idx, task] of macTasks.entries()) {
    options?.onProgress?.({
      current: qwenTasks.length + idx + 1,
      total: totalPending,
      blockId: task.blockId,
      engine: 'mac',
    })
    const voiceName = task.voice.startsWith('mac:') ? task.voice.slice(4) : task.voice
    const dstWav = projectFilePath(project.id, 'voice', task.filename)
    const { durationSec } = await synthesizeMac(voiceName, task.spokenText, task.tempo, dstWav)
    const acoustic = await extractWavEnvelope(dstWav)
    updatedBlocks[task.blockId] = {
      signature: task.signature,
      file: task.filename,
      durationSec,
      captions: buildCaptionSegments(task.text, durationSec, acoustic),
      updatedAt: new Date().toISOString(),
    }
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

  let cursorMs = 0
  let index = 1
  const lines: string[] = []

  for (const block of project.blocks) {
    const offsetMs = 133 // 4 frames @ 30fps
    const spokenSec = block.audio?.durationSec ?? Math.max(1.8, block.text.length / 4.6)
    const blockMs = Math.max(block.minDurationSec * 1000, spokenSec * 1000 + block.pauseMs + offsetMs)
    const captions =
      block.audio?.captions?.length
        ? block.audio.captions
        : block.text.trim()
          ? buildCaptionSegments(block.text, spokenSec)
          : []
    for (const seg of captions) {
      lines.push(
        String(index++),
        `${formatSrtTime(cursorMs + offsetMs + seg.startMs)} --> ${formatSrtTime(cursorMs + offsetMs + seg.endMs)}`,
        seg.text,
        '',
      )
    }
    cursorMs += blockMs
  }
  return lines.join('\n')
}
