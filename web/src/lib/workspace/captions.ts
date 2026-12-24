import { readFile } from 'node:fs/promises'
import { spokenCaptionWeights } from '../shared/captions'
import type { CaptionSegment } from './schema'

/**
 * Split subtitle text at readable boundaries without breaking numbers, decimals,
 * percentages, Chinese number phrases, or English words/acronyms mid-token.
 */
export function splitCaptionChunks(text: string): string[] {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return []
  const hasCjk = /[\u3400-\u9fff]/.test(clean)
  const limit = hasCjk ? 18 : 42

  const isAsciiToken = (ch: string) => /[A-Za-z0-9.%_+-]/.test(ch)
  const isZhNumToken = (ch: string) => /[零一二两三四五六七八九十百千万亿点百分之]/.test(ch)
  const findSafeHardCut = (str: string, maxLen: number) => {
    if (str.length <= maxLen) return str.length
    const cut = maxLen
    for (const matcher of [isAsciiToken, isZhNumToken]) {
      if (matcher(str[cut - 1]) && matcher(str[cut])) {
        let left = cut - 1
        while (left > 0 && matcher(str[left - 1])) left--
        if (left >= Math.floor(maxLen * 0.45)) return left
        let right = cut
        while (right < str.length && matcher(str[right])) right++
        return right
      }
    }
    return cut
  }

  const groups: string[] = []
  let rest = clean
  while (rest.length > limit) {
    // Match real clause punctuation only:
    // - Never split on decimal points (0.6B, 3.12) or thousands commas (1,113)
    // - For CJK sentences, don't eagerly split on spaces between Chinese and English words
    const findClauseCut = (str: string, minIdx: number, maxIdx: number): number => {
      let best = -1
      const endBound = Math.min(str.length, maxIdx)
      for (let i = 0; i < endBound; i++) {
        const ch = str[i]
        const prev = i > 0 ? str[i - 1] : ''
        const next = i + 1 < str.length ? str[i + 1] : ''
        let isPunct = false
        if ('，。！？；：、…!?;:'.includes(ch)) {
          isPunct = true
        } else if (ch === ',' || ch === '.') {
          // Only treat ASCII comma/period as punctuation when not embedded inside a number/version
          isPunct = !(/\d/.test(prev) && /\d/.test(next))
        } else if (!hasCjk && ch === ' ') {
          isPunct = true
        }
        if (isPunct && i + 1 >= minIdx) {
          best = i + 1
        }
      }
      return best
    }

    const minCut = Math.floor(limit * 0.34)
    let bestCut = findClauseCut(rest, minCut, limit)
    // If no clause punctuation inside `limit`, peek slightly past (+6 chars) for an upcoming clause boundary
    if (bestCut < 0) {
      bestCut = findClauseCut(rest, limit, limit + 6)
    }
    // If still no punctuation in CJK, try a clean space boundary near `limit` before hard-cutting
    if (bestCut < 0 && hasCjk) {
      for (let i = Math.min(rest.length - 1, limit); i >= Math.floor(limit * 0.55); i--) {
        if (rest[i] === ' ') {
          bestCut = i + 1
          break
        }
      }
    }
    const cut = bestCut > 0 ? bestCut : findSafeHardCut(rest, limit)
    groups.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) {
    if (groups.length && rest.replace(/[，。！？；：、,.!?\s]/g, '').length <= 3) {
      groups[groups.length - 1] = `${groups[groups.length - 1]}${hasCjk ? '' : ' '}${rest}`
    } else {
      groups.push(rest)
    }
  }
  return groups.filter(Boolean)
}

/**
 * Parse a local PCM WAV file (16-bit, 24-bit, or 32-bit float) and compute
 * a 10ms RMS energy envelope in dBFS — mirrors Voice Studio `mastering.frames()`.
 */
export async function extractWavEnvelope(
  wavPath: string,
): Promise<{ envDb: Float32Array; durationMs: number } | null> {
  try {
    const buf = await readFile(wavPath)
    if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
      return null
    }
    let offset = 12
    let audioFormat = 1
    let channels = 1
    let sampleRate = 48000
    let bitsPerSample = 16
    let dataOffset = -1
    let dataSize = 0

    while (offset + 8 <= buf.length) {
      const id = buf.toString('ascii', offset, offset + 4)
      const size = buf.readUInt32LE(offset + 4)
      const bodyStart = offset + 8
      if (id === 'fmt ' && bodyStart + 16 <= buf.length) {
        audioFormat = buf.readUInt16LE(bodyStart)
        channels = buf.readUInt16LE(bodyStart + 2)
        sampleRate = buf.readUInt32LE(bodyStart + 4)
        bitsPerSample = buf.readUInt16LE(bodyStart + 14)
      } else if (id === 'data') {
        dataOffset = bodyStart
        dataSize = Math.min(size, buf.length - bodyStart)
        break
      }
      offset = bodyStart + size + (size % 2)
    }

    if (dataOffset < 0 || dataSize <= 0 || sampleRate <= 0 || channels <= 0) return null
    const bytesPerSample = bitsPerSample / 8
    const frameStride = bytesPerSample * channels
    if (!Number.isInteger(frameStride) || frameStride <= 0) return null
    const totalFrames = Math.floor(dataSize / frameStride)
    if (totalFrames < sampleRate * 0.05) return null

    const winSize = Math.max(1, Math.floor(sampleRate / 100)) // 10ms window
    const numBins = Math.floor(totalFrames / winSize)
    if (numBins <= 0) return null
    const envDb = new Float32Array(numBins)

    for (let b = 0; b < numBins; b++) {
      let sumSq = 0
      const startFrame = b * winSize
      for (let i = 0; i < winSize; i++) {
        const pos = dataOffset + (startFrame + i) * frameStride
        let sample = 0
        if (audioFormat === 3 && bitsPerSample === 32) {
          sample = buf.readFloatLE(pos)
        } else if (bitsPerSample === 16) {
          sample = buf.readInt16LE(pos) / 32768
        } else if (bitsPerSample === 24) {
          const b0 = buf[pos]
          const b1 = buf[pos + 1]
          const b2 = buf[pos + 2]
          let v = b0 | (b1 << 8) | (b2 << 16)
          if (v & 0x800000) v |= ~0xffffff
          sample = v / 8388608
        } else if (bitsPerSample === 32) {
          sample = buf.readInt32LE(pos) / 2147483648
        }
        sumSq += sample * sample
      }
      envDb[b] = 10 * Math.log10(1e-12 + sumSq / winSize)
    }

    return { envDb, durationMs: Math.round((totalFrames * 1000) / sampleRate) }
  } catch {
    return null
  }
}

/**
 * Align caption chunks to real speech energy valleys near punctuation (same algorithm as
 * Voice Studio `mastering.cues()`), falling back gracefully to weighted proportional timing.
 */
export function buildCaptionSegments(
  text: string,
  durationSec: number,
  acoustic?: { envDb: Float32Array; durationMs: number } | null,
  spokenText?: string,
): CaptionSegment[] {
  const chunks = splitCaptionChunks(text)
  if (!chunks.length) return []

  const totalMs = Math.max(200, acoustic?.durationMs || Math.round(durationSec * 1000))
  // Weight by what is actually spoken (numbers/abbreviations expanded), not
  // the display text — the two lengths differ enough to skew boundaries.
  const weights = spokenCaptionWeights(chunks, spokenText)
  const totalWeight = weights.reduce((a, b) => a + b, 0)

  if (chunks.length === 1) {
    return [{ text: chunks[0], startMs: 0, endMs: totalMs }]
  }

  const marks: number[] = [0]
  const minSpan = Math.min(520, Math.floor(totalMs / (chunks.length * 2)))
  let accWeight = 0

  for (let n = 1; n < chunks.length; n++) {
    accWeight += weights[n - 1]
    const frac = accWeight / totalWeight
    let target = Math.round(frac * totalMs)
    const lo = marks[marks.length - 1] + minSpan
    const hi = totalMs - minSpan * (chunks.length - n)
    target = Math.min(hi, Math.max(lo, target))

    if (acoustic && acoustic.envDb.length > 0) {
      const zStart = Math.max(0, Math.ceil(Math.max(lo, target - 480) / 10))
      const zEnd = Math.min(acoustic.envDb.length - 1, Math.floor(Math.min(hi, target + 480) / 10))
      if (zEnd >= zStart) {
        let bestIdx = zStart
        let bestCost = Number.POSITIVE_INFINITY
        for (let z = zStart; z <= zEnd; z++) {
          const energy = Math.max(acoustic.envDb[z], -52)
          const distPenalty = Math.abs(z * 10 - target) * 0.035
          const cost = energy + distPenalty
          if (cost < bestCost) {
            bestCost = cost
            bestIdx = z
          }
        }
        target = bestIdx * 10
      }
    }
    marks.push(target)
  }
  marks.push(totalMs)

  return chunks.map((chunk, idx) => {
    const startMs = marks[idx]
    const endMs = Math.max(startMs + 80, marks[idx + 1])
    return { text: chunk, startMs, endMs }
  })
}
