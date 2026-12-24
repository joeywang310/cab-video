import { readFile } from 'node:fs/promises'

/**
 * Workspace caption helpers that need the filesystem. The pure splitting /
 * segment-building logic lives in `lib/shared/captions.ts` and is re-exported
 * here for existing callers (`tts.ts`).
 */
export { buildCaptionSegments, splitCaptionChunks } from '../shared/captions'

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
