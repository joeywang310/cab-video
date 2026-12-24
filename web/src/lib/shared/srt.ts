/**
 * Shared SRT subtitle document generation.
 *
 * Only the workspace pipeline exports SRT today (news/studio never had an
 * SRT path — verified 2026-12-24); the formatting lives here so a future
 * news/studio export reuses it instead of copying a third formula. Cue
 * timing must come from the same timeline the movie renders with
 * (`computeTimeline` / `sequence` / `timeline`), never from a re-derived
 * duration formula, or cues drift from picture block by block.
 *
 * Pure functions, no imports.
 */

export type SrtCue = {
  text: string
  startMs: number
  endMs: number
}

/** SRT timestamp `HH:MM:SS,mmm`; negative/NaN input clamps to zero. */
export function formatSrtTime(ms: number): string {
  const safe = Number.isFinite(ms) ? Math.max(0, Math.round(ms)) : 0
  const h = Math.floor(safe / 3_600_000)
  const m = Math.floor((safe % 3_600_000) / 60_000)
  const s = Math.floor((safe % 60_000) / 1000)
  const msRem = safe % 1000
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(msRem).padStart(3, '0')}`
}

/** Serialize cues (already in timeline order) as an SRT document. */
export function buildSrtDocument(cues: readonly SrtCue[]): string {
  const lines: string[] = []
  cues.forEach((cue, i) => {
    lines.push(
      String(i + 1),
      `${formatSrtTime(cue.startMs)} --> ${formatSrtTime(cue.endMs)}`,
      cue.text,
      '',
    )
  })
  return lines.join('\n')
}
