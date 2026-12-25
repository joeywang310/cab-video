import type { ForumVisual } from './schema.ts'

export function forumCue(images: ForumVisual[], fraction: number) {
  // Short clips need space to read the initial card.
  const ordered = images
    .map((image, i) => ({ image, at: image.at ?? 0.26 + (0.74 * i) / images.length }))
    .sort((a, b) => a.at - b.at)
  const index = ordered.findLastIndex((v) => fraction >= v.at)
  return index < 0 ? null : { image: ordered[index].image, index }
}

export function forumImageFrame(width: number, height: number, boxW: number, boxH: number, v: ForumVisual) {
  const long = height > width * 1.6
  const scale = (long ? boxW / width : Math.min(boxW / width, boxH / height)) * (v.zoom ?? 1)
  const w = width * scale,
    h = height * scale
  const left = Math.max(0, Math.min(w - boxW, (v.x ?? 0.5) * w - boxW / 2))
  const top = Math.max(0, Math.min(h - boxH, (v.y ?? (long ? 0 : 0.5)) * h - boxH / 2))
  return { w, h, left, top }
}
