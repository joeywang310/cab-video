/**
 * Shared `objectFit: contain` geometry.
 *
 * Pointer/focus coordinates are stored in *image space* (0..100 percent of the
 * image itself, as seen by the user clicking the picture or by a multimodal
 * model). When the image is rendered with `contain` inside a box of a
 * different aspect ratio, letterbox/pillarbox margins appear and image-space
 * percentages must be mapped through the actually-displayed rectangle —
 * mapping them straight onto the box puts arrows off target.
 *
 * Pure functions, no imports: safe for Remotion components, the editor UI and
 * the Node render scripts (which import this file with an explicit `.ts`
 * extension under `--experimental-strip-types`).
 */

export type ContainRect = {
  /** Left edge of the displayed image, percent of box width. */
  leftPct: number
  /** Top edge of the displayed image, percent of box height. */
  topPct: number
  /** Displayed image width, percent of box width. */
  widthPct: number
  /** Displayed image height, percent of box height. */
  heightPct: number
}

const FULL_BOX: ContainRect = { leftPct: 0, topPct: 0, widthPct: 100, heightPct: 100 }

/**
 * Rectangle actually occupied by an image rendered with `objectFit: contain`
 * in a `boxWidth × boxHeight` box. Unknown/invalid dimensions fall back to
 * the full box (the pre-fix behaviour), so callers without size metadata
 * degrade gracefully instead of breaking.
 */
export function containRect(
  boxWidth: number,
  boxHeight: number,
  imageWidth?: number | null,
  imageHeight?: number | null,
): ContainRect {
  if (!imageWidth || !imageHeight || boxWidth <= 0 || boxHeight <= 0) return { ...FULL_BOX }
  const imageRatio = imageWidth / imageHeight
  const boxRatio = boxWidth / boxHeight
  if (imageRatio > boxRatio) {
    // Letterboxed top & bottom
    const heightPct = (boxRatio / imageRatio) * 100
    return { leftPct: 0, topPct: (100 - heightPct) / 2, widthPct: 100, heightPct }
  }
  if (imageRatio < boxRatio) {
    // Pillarboxed left & right
    const widthPct = (imageRatio / boxRatio) * 100
    return { leftPct: (100 - widthPct) / 2, topPct: 0, widthPct, heightPct: 100 }
  }
  return { ...FULL_BOX }
}

export type CalloutBoxRect = {
  /** Container-space percentage bounds for the callout outline. */
  leftPct: number
  topPct: number
  widthPct: number
  heightPct: number
  /** Whether the floating pill label fits cleanly above the box. */
  labelAbove: boolean
  /** Align the pill label to the right edge when the box sits on the right side. */
  labelAlignRight: boolean
}

/**
 * Compute an image-space callout box mapped into container-space percentages.
 *
 * When explicit `focusWidth`/`focusHeight` (0..100 image-space percent) are
 * supplied, they are used directly. Otherwise dimensions are derived from
 * `focusRadius` with edge-aware clamping: a focus near the left or right edge
 * (e.g. `focusX=83` on the right column of a 3-column diagram) hugs that
 * column instead of overflowing across into the middle panel.
 */
export function calloutBoxRect(input: {
  contain: ContainRect
  focusX: number
  focusY: number
  focusRadius: number
  focusWidth?: number | null
  focusHeight?: number | null
}): CalloutBoxRect {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
  const fx = clamp(input.focusX, 0, 100)
  const fy = clamp(input.focusY, 0, 100)
  const r = clamp(input.focusRadius || 18, 8, 45)

  let imgW: number
  if (typeof input.focusWidth === 'number' && Number.isFinite(input.focusWidth)) {
    imgW = clamp(input.focusWidth, 8, 96)
  } else {
    imgW = clamp(r * 1.45, 14, 84)
    const edgeDistX = Math.min(fx, 100 - fx)
    if (edgeDistX >= 8) {
      imgW = Math.min(imgW, Math.max(18, edgeDistX * 2.02))
    }
  }

  let imgH: number
  if (typeof input.focusHeight === 'number' && Number.isFinite(input.focusHeight)) {
    imgH = clamp(input.focusHeight, 8, 96)
  } else {
    imgH = clamp(r * 1.95, 16, 90)
    const edgeDistY = Math.min(fy, 100 - fy)
    if (edgeDistY >= 8) {
      imgH = Math.min(imgH, Math.max(20, edgeDistY * 2.02))
    }
  }

  const imgLeft = clamp(fx - imgW / 2, 1, Math.max(1, 99 - imgW))
  const imgTop = clamp(fy - imgH / 2, 1, Math.max(1, 99 - imgH))

  const { contain } = input
  const leftPct = contain.leftPct + (imgLeft / 100) * contain.widthPct
  const topPct = contain.topPct + (imgTop / 100) * contain.heightPct
  const widthPct = (imgW / 100) * contain.widthPct
  const heightPct = (imgH / 100) * contain.heightPct

  return {
    leftPct,
    topPct,
    widthPct,
    heightPct,
    labelAbove: topPct > 14,
    labelAlignRight: leftPct + widthPct > 75 && leftPct > 25,
  }
}

/** Image-space point (0..100 %) → box-space point (0..100 %). */
export function mapImagePointToBox(
  xPct: number,
  yPct: number,
  rect: ContainRect,
): { xPct: number; yPct: number } {
  return {
    xPct: rect.leftPct + (xPct / 100) * rect.widthPct,
    yPct: rect.topPct + (yPct / 100) * rect.heightPct,
  }
}

/**
 * Box-space point (0..100 %, e.g. a click inside the contain box) →
 * image-space point, clamped to the image so clicks in the letterbox margin
 * land on the nearest image edge instead of outside the picture.
 */
export function mapBoxPointToImage(
  xPct: number,
  yPct: number,
  rect: ContainRect,
): { xPct: number; yPct: number } {
  const clamp = (v: number) => Math.max(0, Math.min(100, v))
  return {
    xPct: clamp(((xPct - rect.leftPct) / rect.widthPct) * 100),
    yPct: clamp(((yPct - rect.topPct) / rect.heightPct) * 100),
  }
}

/**
 * Read pixel dimensions from JPEG/PNG bytes without decoding the image.
 * Returns null for anything unrecognised. News screenshots are stored as
 * JPEG data URLs, so this is how renderers learn the natural size needed
 * for the contain mapping above.
 */
export function imageSizeFromBytes(bytes: Uint8Array): { width: number; height: number } | null {
  // PNG: 8-byte signature, IHDR width/height are big-endian u32 at 16/20.
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const width = (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]
    const height = (bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]
    return width > 0 && height > 0 ? { width, height } : null
  }
  // JPEG: walk segments to a Start-Of-Frame marker (C0/C1/C2, not DHT/JPG/DAC).
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) return null
      const marker = bytes[offset + 1]
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        const height = (bytes[offset + 5] << 8) | bytes[offset + 6]
        const width = (bytes[offset + 7] << 8) | bytes[offset + 8]
        return width > 0 && height > 0 ? { width, height } : null
      }
      // Standalone markers (RSTn, SOI, EOI, TEM) carry no length field.
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
        offset += 2
        continue
      }
      const length = (bytes[offset + 2] << 8) | bytes[offset + 3]
      if (length < 2) return null
      offset += 2 + length
    }
  }
  return null
}

/** Dimensions from a `data:image/...;base64,...` URL, or null if not parseable. */
export function imageSizeFromDataUrl(src: string): { width: number; height: number } | null {
  const match = /^data:image\/[a-z+.-]+;base64,([A-Za-z0-9+/=]+)$/.exec(src.trim())
  if (!match) return null
  const base64 = match[1]
  // Only the header is needed; decode a prefix so multi-MB screenshots stay cheap.
  const prefix = base64.slice(0, 65536)
  let binary: string
  try {
    binary = atob(prefix)
  } catch {
    return null
  }
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return imageSizeFromBytes(bytes)
}
