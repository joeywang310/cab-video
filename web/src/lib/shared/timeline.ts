/**
 * Shared sequential-timeline accumulation for all three pipelines
 * (workspace / news / studio).
 *
 * Each pipeline keeps its own *duration formula* — workspace scenes are
 * narration-driven with dwell minimums, news parts add scaled tails, studio
 * scenes honour a user-set length — but the frame accumulation itself
 * (start offsets, total length) is identical and lives here so the three
 * cannot drift apart. Callers supply per-item frame counts; this module
 * only lays them end to end.
 *
 * Pure functions, no imports: safe for Remotion components, the editor UI,
 * the Node render scripts and `node --test` (which import this file with an
 * explicit `.ts` extension under `--experimental-strip-types`).
 */

export type SequentialEntry<T> = {
  item: T
  index: number
  /** First frame of this entry on the composition timeline. */
  startFrame: number
  durationFrames: number
}

/**
 * Lay `items` end to end. `durationFramesOf` returns each item's length in
 * frames (already rounded by the caller's formula); entries come back in
 * order with cumulative start frames, plus the total frame count.
 */
export function buildSequentialTimeline<T>(
  items: readonly T[],
  durationFramesOf: (item: T, index: number) => number,
): { entries: SequentialEntry<T>[]; totalFrames: number } {
  let cursor = 0
  const entries = items.map((item, index) => {
    const durationFrames = durationFramesOf(item, index)
    const entry: SequentialEntry<T> = { item, index, startFrame: cursor, durationFrames }
    cursor += durationFrames
    return entry
  })
  return { entries, totalFrames: cursor }
}
