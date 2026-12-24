/**
* Shared caption splitting and timing for all three pipelines
* (workspace / news / studio).
*
* Every pipeline splits narration into caption chunks and spreads them over
* the spoken duration. Splitting the time evenly per chunk makes short
* chunks linger and long chunks rush; weighting by spoken character count
* tracks the voice far better. Where a separate spoken text exists
* (numbers/abbreviations expanded for TTS), the weights must come from that
* text, not the display text.
*
* `splitCaptionLine` is the frame-time splitter used by the renderers;
* `splitCaptionChunks` + `buildCaptionSegments` build timed segments at
* synthesis time (moved here from workspace/captions.ts, which now only
* keeps the WAV envelope reader).
*
* Pure functions, no imports.
*/

const STRIP_RE = /[，。！？；：、,.!?;:\s"'“”‘’「」『』（）()[\]…—·-]/g

/** Spoken-length weight of a caption chunk: characters that take time to say. */
export function captionWeight(text: string): number {
return Math.max(1, text.replace(STRIP_RE, '').length)
}

export type WeightedSpan = { startFrac: number; endFrac: number}

/**
* Cumulative [start, end) fractions of total duration for each chunk,
* proportional to `weights` (defaults to each chunk's own caption weight).
*/
export function weightedCaptionSpans(chunks: string[], weights?: number[]): WeightedSpan[] {
if (!chunks.length) return []
const ws = chunks.map((chunk, i) => {
const w = weights?.[i]
return typeof w === 'number' && Number.isFinite(w) && w > 0? w: captionWeight(chunk)
})
const total = ws.reduce((a, b) => a + b, 0)
let acc = 0
return ws.map((w) => {
const startFrac = acc / total
acc += w
return { startFrac, endFrac: acc / total}
})
}

/**
* Index of the caption chunk active at `progress` (0..1 through the spoken
* audio), using character-weighted spans instead of an even split.
*/
export function weightedCaptionIndex(chunks: string[], progress: number, weights?: number[]): number {
if (!chunks.length) return 0
const clamped = Math.max(0, Math.min(0.999999, progress))
const spans = weightedCaptionSpans(chunks, weights)
const idx = spans.findIndex((span) => clamped >= span.startFrac && clamped < span.endFrac)
return idx === -1? chunks.length - 1: idx
}

const CLAUSE_SPLIT_RE = /(?<=[，。！？；：、,.!?;:])/

function splitClauses(text: string): string[] {
return text
.split(CLAUSE_SPLIT_RE)
.map((s) => s.trim())
.filter(Boolean)
}

/**
* Weights for display caption chunks derived from the spoken text.
*
* Display and spoken text share clause structure (spokenText only expands
* numbers/abbreviations inside clauses), so when both split into the same
* number of clauses, each display chunk inherits its clause's spoken weight
* in proportion to its share of the clause's display weight. Falls back to
* display weights when the clause structures don't line up.
*/
export function spokenCaptionWeights(displayChunks: string[], spokenText?: string | null): number[] {
const displayWeights = displayChunks.map(captionWeight)
const spoken = spokenText?.trim()
if (!spoken ||!displayChunks.length) return displayWeights

const displayClauses = splitClauses(displayChunks.join(''))
const spokenClauses = splitClauses(spoken)
if (displayClauses.length!== spokenClauses.length || displayClauses.length === 0) {
// Same chunk count after identical splitting is still usable directly.
return displayWeights
}

const clauseDisplayWeights = displayClauses.map(captionWeight)
const clauseSpokenWeights = spokenClauses.map(captionWeight)
const totalDisplay = clauseDisplayWeights.reduce((a, b) => a + b, 0)
if (totalDisplay <= 0) return displayWeights

// Assign each chunk to the clause its cumulative display weight falls in.
const clauseBounds: number[] = []
let acc = 0
for (const w of clauseDisplayWeights) {
acc += w
clauseBounds.push(acc)
}
let chunkAcc = 0
return displayChunks.map((chunk, i) => {
const w = displayWeights[i]
const mid = chunkAcc + w / 2
chunkAcc += w
let clauseIdx = clauseBounds.findIndex((bound) => mid <= bound)
if (clauseIdx === -1) clauseIdx = clauseBounds.length - 1
const share = w / Math.max(1, clauseDisplayWeights[clauseIdx])
return Math.max(0.5, clauseSpokenWeights[clauseIdx] * share)
})
}

/** One timed caption cue; structurally the workspace `CaptionSegment`. */
export type CaptionCue = { text: string; startMs: number; endMs: number }

/**
 * Split one narration line into display chunks of at most `maxChars`,
 * preferring to break after clause punctuation. This is the lightweight
 * splitter the news/studio/workspace-preview renderers use at frame time
 * (each pipeline keeps its own width/punctuation set); the heavier
 * `splitCaptionChunks` below is for synthesis-time segment building.
 */
export function splitCaptionLine(text: string, maxChars: number, punctuation: string): string[] {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return []
  const pattern = new RegExp(`.{1,${maxChars}}(?:[${punctuation}]|$)|.{1,${maxChars}}`, 'gu')
  return clean.match(pattern) ?? [clean]
}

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
 * Align caption chunks to real speech energy valleys near punctuation (same algorithm as
 * Voice Studio `mastering.cues()`), falling back gracefully to weighted proportional timing.
 */
export function buildCaptionSegments(
  text: string,
  durationSec: number,
  acoustic?: { envDb: Float32Array; durationMs: number } | null,
  spokenText?: string,
): CaptionCue[] {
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
