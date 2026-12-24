/**
* Shared caption timing weights.
*
* All three pipelines (workspace / news / studio) split narration into
* caption chunks and must spread them over the spoken duration. Splitting
* the time evenly per chunk makes short chunks linger and long chunks rush;
* weighting by spoken character count tracks the voice far better. Where a
* separate spoken text exists (numbers/abbreviations expanded for TTS), the
* weights must come from that text, not the display text.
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
