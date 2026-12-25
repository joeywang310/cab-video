import { ForumStage } from './ForumStage'
import React from 'react'
import {
  AbsoluteFill,
  Easing,
  Html5Audio,
  Img,
  OffthreadVideo,
  Sequence,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion'
import { THEMES, type ThemeSpec } from '../workspace/blueprints'
import {
  AUDIO_OFFSET_FRAMES,
  computeTimeline,
  type CameraMotion,
  type ProjectAsset,
  type SceneBlock,
  type VideoProject,
} from '../workspace/schema'
import { calloutBoxRect, containRect } from '../shared/letterbox'
import { splitCaptionLine, weightedCaptionSpans } from '../shared/captions'

export type StudioMovieProps = {
  project: VideoProject
  /** Map from assetId -> resolved URL (API route in browser, or staticFile path during export) */
  assetUrls: Record<string, string>
  /** Map from blockId -> resolved audio URL */
  audioUrls: Record<string, string>
  /** Optional override for public media prefix during headless render */
  bgmUrl?: string
  sfxUrls?: Record<string, string>
  /** When previewing a single block in Step 2, display its true global index/total in the corner badge */
  previewBlockIndex?: number
  previewTotalBlocks?: number
}

// Crossfade must finish before the next scene's narration starts, otherwise
// the outgoing scene (frozen on its last frame, caption included) is still
// fading while the new voice is already speaking.
const TRANSITION_FRAMES = AUDIO_OFFSET_FRAMES

function resolveMediaUrl(url: string) {
  if (!url) return ''
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:') || url.startsWith('/api/')) {
    return url
  }
  return url.startsWith('/') ? staticFile(url.slice(1)) : url
}

type ActiveCaptionState = {
  text: string
  /** 0..1 progress through the currently active caption phrase */
  progress: number
  /** Index of the active phrase inside the block */
  segmentIndex: number
  totalSegments: number
}

function getActiveCaptionState(
  block: SceneBlock,
  localFrame: number,
  fps: number,
  audioOffsetFrames: number,
): ActiveCaptionState | null {
  const spokenMs = Math.max(0, ((localFrame - audioOffsetFrames) / fps) * 1000)
  const segments = block.audio?.captions
  if (segments && segments.length > 0) {
    let idx = segments.findIndex((s) => spokenMs >= s.startMs && spokenMs <= s.endMs)
    if (idx === -1) {
      idx = spokenMs > segments[segments.length - 1].endMs ? segments.length - 1 : 0
    }
    const seg = segments[idx]
    const span = Math.max(120, seg.endMs - seg.startMs)
    const progress = Math.max(0, Math.min(1, (spokenMs - seg.startMs) / span))
    return { text: seg.text, progress, segmentIndex: idx, totalSegments: segments.length }
  }
  const clean = block.text.trim()
  if (!clean) return null
  const chunks = splitCaptionLine(clean, 18, '，。！？；：')
  const estMs = Math.max(1600, (clean.length / 4.6) * 1000)
  const spans = weightedCaptionSpans(chunks)
  const frac = Math.max(0, Math.min(0.999999, spokenMs / estMs))
  const found = spans.findIndex((span) => frac >= span.startFrac && frac < span.endFrac)
  const idx = found === -1 ? chunks.length - 1 : found
  const span = spans[idx]
  const progress = Math.max(0, Math.min(1, (frac - span.startFrac) / Math.max(0.01, span.endFrac - span.startFrac)))
  return { text: chunks[idx] ?? clean, progress, segmentIndex: idx, totalSegments: chunks.length }
}

function formatAnimatedDisplayValue(value: number, displayValue: string | undefined, unit: string, t: number): string {
  const clamped = Math.max(0, Math.min(1, t))
  const current = value * clamped
  if (!displayValue) {
    const rounded = Number.isInteger(value) ? Math.round(current) : Number(current.toFixed(1))
    return `${rounded.toLocaleString('en-US')}${unit}`
  }
  // Animate the first numeric token inside displayValue (e.g. "1,113 块" or "59.4 kg")
  const match = displayValue.match(/(-?\d[\d,]*(?:\.\d+)?)/)
  if (!match || match.index === undefined) return displayValue
  const rawToken = match[1]
  const hasComma = rawToken.includes(',')
  const decPart = rawToken.split('.')[1]
  const decimals = decPart ? decPart.length : 0
  const parsed = Number(rawToken.replaceAll(',', ''))
  if (!Number.isFinite(parsed)) return displayValue
  const animated = parsed * clamped
  const formattedNum = hasComma
    ? animated.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
    : decimals > 0
      ? animated.toFixed(decimals)
      : String(Math.round(animated))
  return `${displayValue.slice(0, match.index)}${formattedNum}${displayValue.slice(match.index + rawToken.length)}`
}

function resolveEffectiveMotion(block: SceneBlock, asset: ProjectAsset): Exclude<CameraMotion, 'auto'> {
  const explicit = block.cameraMotion || 'auto'
  if (explicit !== 'auto') return explicit
  if (asset.kind === 'video') return 'none'
  // Default to steady full framing; only zoom when explicitly selected by the user/director
  if (block.type === 'hook' && asset.analysis?.contentType === 'photo-demo') return 'zoom-in'
  return 'none'
}

/**
 * Decide whether the foreground media should be `cover` (fill frame cleanly) or
 * `contain` (preserve 100% of screenshot/UI details on top of a blurred ambient backdrop).
 */
function resolveMediaFit(
  block: SceneBlock,
  asset: ProjectAsset,
  frameWidth: number,
  frameHeight: number,
): 'cover' | 'contain' {
  const explicit = block.mediaFit || 'auto'
  if (explicit === 'cover' || explicit === 'contain') return explicit
  // Videos & screenshots with spotlight annotation should never clip UI edges by default
  if (asset.kind === 'video' || block.type === 'spotlight' || block.showPointer) return 'contain'
  if (asset.width && asset.height && frameWidth > 0 && frameHeight > 0) {
    const assetRatio = asset.width / asset.height
    const frameRatio = frameWidth / frameHeight
    const distortion = Math.max(assetRatio / frameRatio, frameRatio / assetRatio)
    // Only cover when aspect ratios are fairly close (<= 1.32x crop); otherwise show full image over blurred backdrop
    return distortion <= 1.32 ? 'cover' : 'contain'
  }
  return 'contain'
}

/**
 * Compute camera transform (scale + pan) in percentage coordinates so that zooming into
 * `(focusX%, focusY%)` smoothly brings the target region toward frame center without exposing empty edges.
 */
function computeCameraTransform({
  motion,
  localFrame,
  durationFrames,
  focusX,
  focusY,
  focusZoom,
  fps,
}: {
  motion: Exclude<CameraMotion, 'auto'>
  localFrame: number
  durationFrames: number
  focusX: number
  focusY: number
  focusZoom: number
  fps: number
}): { scale: number; txPct: number; tyPct: number } {
  const safeDur = Math.max(24, durationFrames)
  const progress = interpolate(localFrame, [0, safeDur], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.inOut(Easing.quad),
  })
  const targetZoom = Math.max(1.08, Math.min(2.4, focusZoom || 1.38))

  if (motion === 'none') {
    return { scale: 1, txPct: 0, tyPct: 0 }
  }

  if (motion === 'focus-zoom') {
    // 0 -> ~22% hold full context, then smoothly push into the focus point and settle
    const zoomSpring = spring({
      frame: Math.max(0, localFrame - Math.round(fps * 0.25)),
      fps,
      config: { damping: 20, stiffness: 68, mass: 1.1 },
    })
    const drift = interpolate(localFrame, [Math.round(fps * 0.8), safeDur], [0, 0.04], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    })
    const scale = 1 + (targetZoom - 1) * zoomSpring + drift
    const maxShift = ((scale - 1) / (2 * scale)) * 100
    const desiredTx = (50 - focusX) * 0.85 * zoomSpring
    const desiredTy = (50 - focusY) * 0.85 * zoomSpring
    return {
      scale,
      txPct: Math.max(-maxShift, Math.min(maxShift, desiredTx)),
      tyPct: Math.max(-maxShift, Math.min(maxShift, desiredTy)),
    }
  }

  if (motion === 'zoom-in') {
    const endScale = Math.min(1.22, Math.max(1.07, 1 + (targetZoom - 1) * 0.35))
    const scale = 1 + (endScale - 1) * progress
    const maxShift = ((scale - 1) / (2 * scale)) * 100
    const txPct = Math.max(-maxShift, Math.min(maxShift, (50 - focusX) * 0.35 * progress))
    const tyPct = Math.max(-maxShift, Math.min(maxShift, (50 - focusY) * 0.35 * progress))
    return { scale, txPct, tyPct }
  }

  if (motion === 'zoom-out') {
    const startScale = Math.min(1.22, Math.max(1.08, 1 + (targetZoom - 1) * 0.35))
    const scale = startScale - (startScale - 1.0) * progress
    return { scale, txPct: 0, tyPct: 0 }
  }

  // 'pan': gentle horizontal drift across wide imagery
  const scale = 1.14
  const maxShift = ((scale - 1) / (2 * scale)) * 100
  const txPct = interpolate(progress, [0, 1], [-maxShift * 0.8, maxShift * 0.8])
  return { scale, txPct, tyPct: 0 }
}

function AssetFrame({
  asset,
  url,
  block,
  localFrame,
  durationFrames,
  fps,
  theme,
  height,
  frameWidth,
  enterDelay = 6,
}: {
  asset?: ProjectAsset
  url?: string
  block: SceneBlock
  localFrame: number
  durationFrames: number
  fps: number
  theme: ThemeSpec
  height: number
  frameWidth: number
  enterDelay?: number
}) {
  const frameIn = spring({
    frame: Math.max(0, localFrame - enterDelay),
    fps,
    config: { damping: 18, stiffness: 130 },
  })

  if (!asset || !url) {
    return (
      <div
        style={{
          width: '100%',
          height,
          borderRadius: 24,
          border: `2px dashed ${theme.border}`,
          background: theme.surfaceAlt,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 36,
          textAlign: 'center',
          gap: 14,
          opacity: frameIn,
          transform: `translateY(${(1 - frameIn) * 20}px)`,
        }}
      >
        <div
          style={{
            fontSize: 22,
            letterSpacing: 4,
            color: theme.accent,
            textTransform: 'uppercase',
            fontFamily: 'monospace',
          }}
        >
          VISUAL SLOT · {block.type.toUpperCase()}
        </div>
        <div style={{ fontSize: 34, fontWeight: 800, color: theme.text, lineHeight: 1.35 }}>
          {block.headline || '拖入截图或录屏即可展示'}
        </div>
        {block.note ? (
          <div style={{ fontSize: 24, color: theme.muted, lineHeight: 1.5, maxWidth: 640 }}>{block.note}</div>
        ) : null}
      </div>
    )
  }

  const resolved = resolveMediaUrl(url)
  const motion = resolveEffectiveMotion(block, asset)
  const fit = resolveMediaFit(block, asset, frameWidth, height)
  const cam = computeCameraTransform({
    motion,
    localFrame,
    durationFrames,
    focusX: block.focusX ?? 50,
    focusY: block.focusY ?? 50,
    focusZoom: block.focusZoom ?? 1.38,
    fps,
  })
  const cameraStyle: React.CSSProperties = {
    position: 'absolute',
    inset: 0,
    transform: `scale(${cam.scale.toFixed(4)}) translate(${cam.txPct.toFixed(2)}%, ${cam.tyPct.toFixed(2)}%)`,
    transformOrigin: '50% 50%',
  }

  if (asset.kind === 'video') {
    const startFrom = Math.max(0, Math.round((block.trimStartSec || 0) * fps))
    return (
      <div
        style={{
          position: 'relative',
          width: '100%',
          height,
          borderRadius: 24,
          overflow: 'hidden',
          border: `2px solid ${theme.border}`,
          background: '#050811',
          boxShadow: '0 24px 60px rgba(0,0,0,0.45)',
          opacity: frameIn,
          transform: `translateY(${(1 - frameIn) * 16}px)`,
        }}
      >
        <div style={cameraStyle}>
          <OffthreadVideo
            src={resolved}
            startFrom={startFrom}
            playbackRate={block.playbackRate || 1.5}
            muted
            style={{ width: '100%', height: '100%', objectFit: fit }}
          />
        </div>
        <div
          style={{
            position: 'absolute',
            top: 18,
            right: 18,
            background: 'rgba(0,0,0,0.74)',
            border: `1px solid ${theme.accent}`,
            color: theme.accent,
            padding: '6px 14px',
            borderRadius: 999,
            fontSize: 20,
            fontFamily: 'monospace',
            fontWeight: 700,
          }}
        >
          REC · {(block.playbackRate || 1.5).toFixed(1)}x
        </div>
      </div>
    )
  }

  const pulse = 1 + 0.04 * Math.sin(localFrame * 0.22)
  const spotAppear = spring({
    frame: Math.max(0, localFrame - 8),
    fps,
    config: { damping: 16, stiffness: 150 },
  })
  const rPct = block.focusRadius || 18
  const annotationStyle =
    block.annotationStyle && block.annotationStyle !== 'none'
      ? block.annotationStyle
      : block.showPointer
        ? block.type === 'spotlight' && motion === 'focus-zoom'
          ? 'spotlight'
          : 'callout'
        : 'none'

  // Map image-space percentages (0..100 as seen by the multimodal model) into container-space
  // percentages when objectFit='contain' creates top/bottom or left/right letterbox margins.
  // Shared with the news pipeline's arrow mapping (lib/shared/letterbox).
  const contain =
    fit === 'contain'
      ? containRect(frameWidth, height, asset.width, asset.height)
      : { leftPct: 0, topPct: 0, widthPct: 100, heightPct: 100 }
  const imgLeftPct = contain.leftPct
  const imgTopPct = contain.topPct
  const imgWidthPct = contain.widthPct
  const imgHeightPct = contain.heightPct

  const mappedFocusX = imgLeftPct + ((block.focusX ?? 50) / 100) * imgWidthPct
  const mappedFocusY = imgTopPct + ((block.focusY ?? 50) / 100) * imgHeightPct
  // Keep spotlight cutout circular in screen pixels instead of squashing into an oval
  const boxAspect = frameWidth > 0 && height > 0 ? frameWidth / height : 1
  const spotBase = (rPct / 100) * Math.min(imgWidthPct, imgHeightPct / boxAspect)
  const mappedRx = spotBase
  const mappedRy = spotBase * boxAspect

  // Compute callout box bounds mapped onto the actual rendered image area
  const callout = calloutBoxRect({
    contain,
    focusX: block.focusX ?? 50,
    focusY: block.focusY ?? 50,
    focusRadius: rPct,
    focusWidth: block.focusWidth,
    focusHeight: block.focusHeight,
  })
  const boxW = callout.widthPct
  const boxH = callout.heightPct
  const boxLeft = callout.leftPct
  const boxTop = callout.topPct
  const labelAbove = callout.labelAbove
  const labelAlignRight = callout.labelAlignRight

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height,
        borderRadius: 24,
        overflow: 'hidden',
        border: `2px solid ${theme.border}`,
        background: '#080c16',
        boxShadow: '0 24px 60px rgba(0,0,0,0.38)',
        opacity: frameIn,
        transform: `translateY(${(1 - frameIn) * 16}px)`,
      }}
    >
      {/* Ambient blurred backdrop when using contain — eliminates awkward black letterbox bars */}
      {fit === 'contain' ? (
        <Img
          src={resolved}
          style={{
            position: 'absolute',
            inset: '-10%',
            width: '120%',
            height: '120%',
            objectFit: 'cover',
            filter: 'blur(28px) saturate(1.15) brightness(0.38)',
            transform: `scale(${(1.04 + (cam.scale - 1) * 0.25).toFixed(3)})`,
          }}
        />
      ) : null}

      {/* Camera stage: image + annotation overlay move together so annotations stay locked on target pixels */}
      <div style={cameraStyle}>
        <Img
          src={resolved}
          style={{
            width: '100%',
            height: '100%',
            objectFit: fit,
          }}
        />

        {/* L1 Callout Box: crisp glowing outline + label WITHOUT dimming or cropping surrounding context */}
        {annotationStyle === 'callout' ? (
          <div
            style={{
              position: 'absolute',
              left: `${boxLeft}%`,
              top: `${boxTop}%`,
              width: `${boxW}%`,
              height: `${boxH}%`,
              borderRadius: 16,
              border: `3.5px solid ${theme.accent}`,
              background: `${theme.accent}12`,
              boxShadow: `0 0 28px ${theme.accent}66, inset 0 0 18px ${theme.accent}22`,
              opacity: spotAppear,
              transform: `scale(${(0.92 + 0.08 * spotAppear) * (0.99 + 0.01 * pulse)})`,
              pointerEvents: 'none',
            }}
          >
            {block.calloutLabel ? (
              <div
                style={{
                  position: 'absolute',
                  ...(labelAlignRight ? { right: 10 } : { left: 10 }),
                  ...(labelAbove ? { bottom: 'calc(100% + 10px)' } : { top: 'calc(100% + 10px)' }),
                  padding: '6px 14px',
                  borderRadius: 10,
                  background: theme.accent,
                  color: '#090d16',
                  fontSize: 22,
                  fontWeight: 900,
                  whiteSpace: 'nowrap',
                  boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
                }}
              >
                {block.calloutLabel}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* L3 Spotlight: heavy darkened surround cutout — only when multimodal director explicitly chooses it */}
        {annotationStyle === 'spotlight' ? (
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
          >
            <defs>
              <mask id={`spot-${block.id}`}>
                <rect x="0" y="0" width="100" height="100" fill="white" />
                <ellipse
                  cx={mappedFocusX}
                  cy={mappedFocusY}
                  rx={mappedRx * spotAppear}
                  ry={mappedRy * spotAppear}
                  fill="black"
                />
              </mask>
            </defs>
            <rect
              x="0"
              y="0"
              width="100"
              height="100"
              fill="rgba(4, 7, 15, 0.48)"
              mask={`url(#spot-${block.id})`}
            />
            <ellipse
              cx={mappedFocusX}
              cy={mappedFocusY}
              rx={mappedRx * pulse * spotAppear}
              ry={mappedRy * pulse * spotAppear}
              fill="none"
              stroke={theme.accent}
              strokeWidth="0.85"
            />
            <circle cx={mappedFocusX} cy={mappedFocusY} r="1.25" fill={theme.accent} />
          </svg>
        ) : null}
      </div>

      {/* Subtle top-left badge when camera is actively zooming into a detail */}
      {motion === 'focus-zoom' && cam.scale > 1.12 ? (
        <div
          style={{
            position: 'absolute',
            top: 16,
            left: 16,
            padding: '5px 12px',
            borderRadius: 999,
            background: 'rgba(6, 10, 20, 0.72)',
            border: `1px solid ${theme.accent}`,
            color: theme.accent,
            fontFamily: 'monospace',
            fontSize: 18,
            fontWeight: 700,
          }}
        >
          ZOOM {cam.scale.toFixed(1)}x
        </div>
      ) : null}
    </div>
  )
}

function PromptWindow({
  block,
  localFrame,
  durationFrames,
  theme,
  vertical,
  fps,
}: {
  block: SceneBlock
  localFrame: number
  durationFrames: number
  theme: ThemeSpec
  vertical: boolean
  fps: number
}) {
  const code = block.code || '# 在右侧编辑区输入提示词或终端命令'
  const cardIn = spring({ frame: Math.max(0, localFrame - 6), fps, config: { damping: 16, stiffness: 130 } })
  const allLines = code.split('\n')
  const nonEmptyIndices = allLines
    .map((line, i) => ({ line: line.trim(), i }))
    .filter((item) => item.line.length > 0 && !item.line.startsWith('#'))
    .map((item) => item.i)

  // Typewriter finishes within first ~42% of scene, then beat-sync highlights active code lines
  const typeEnd = Math.max(22, Math.round(durationFrames * 0.42))
  const typeProgress = interpolate(localFrame, [6, typeEnd], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
  const visibleChars = Math.max(1, Math.floor(code.length * typeProgress))
  const blink = Math.floor(localFrame / 10) % 2 === 0

  // Determine which lines are highlighted as the narrator speaks through the block
  const explicitLines = (block.highlightLines ?? []).map((n) => n - 1).filter((n) => n >= 0 && n < allLines.length)
  const focusPool = explicitLines.length > 0 ? explicitLines : nonEmptyIndices
  const beatActive = localFrame >= Math.max(18, Math.round(typeEnd * 0.75)) && focusPool.length > 1
  const beatProgress = interpolate(localFrame, [Math.round(typeEnd * 0.75), Math.max(typeEnd + 10, durationFrames - 8)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
  const activePoolIdx = Math.min(focusPool.length - 1, Math.floor(beatProgress * focusPool.length))
  const activeLineIdx = beatActive ? focusPool[activePoolIdx] : -1

  // Build line-by-line slices respecting visibleChars (pure reduce without mutating closed-over variable)
  const renderedLines = allLines.reduce<
    Array<{ idx: number; full: string; shownText: string; isTypingHere: boolean; isComment: boolean; nextOffset: number }>
  >((acc, line, idx) => {
    const start = idx === 0 ? 0 : acc[idx - 1].nextOffset
    const end = start + line.length
    const shownText =
      visibleChars <= start ? '' : visibleChars >= end ? line : line.slice(0, Math.max(0, visibleChars - start))
    const isTypingHere = visibleChars >= start && visibleChars <= end && typeProgress < 1
    acc.push({ idx, full: line, shownText, isTypingHere, isComment: line.trim().startsWith('#'), nextOffset: end + 1 })
    return acc
  }, [])

  const fontSize = vertical ? (allLines.length > 8 ? 24 : 28) : allLines.length > 9 ? 23 : 27

  return (
    <div
      style={{
        width: '100%',
        borderRadius: 24,
        overflow: 'hidden',
        border: `2px solid ${theme.border}`,
        background: '#090d16',
        boxShadow: '0 24px 64px rgba(0,0,0,0.5)',
        display: 'flex',
        flexDirection: 'column',
        opacity: cardIn,
        transform: `translateY(${(1 - cardIn) * 24}px)`,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '15px 24px',
          background: 'rgba(255,255,255,0.05)',
          borderBottom: `1px solid ${theme.border}`,
        }}
      >
        <span style={{ width: 14, height: 14, borderRadius: '50%', background: '#ff5f56' }} />
        <span style={{ width: 14, height: 14, borderRadius: '50%', background: '#ffbd2e' }} />
        <span style={{ width: 14, height: 14, borderRadius: '50%', background: '#27c93f' }} />
        <span
          style={{
            marginLeft: 12,
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: vertical ? 22 : 20,
            color: '#94a3b8',
          }}
        >
          {block.codeTitle || 'command.sh'}
        </span>
        <span
          style={{
            marginLeft: 'auto',
            fontSize: 18,
            color: theme.accent,
            fontFamily: 'monospace',
            padding: '4px 12px',
            borderRadius: 999,
            background: theme.accentSoft,
          }}
        >
          {block.codeTitle?.endsWith('.py') ? 'PYTHON' : block.codeTitle?.endsWith('.sh') ? 'TERMINAL' : 'PROMPT'}
        </span>
      </div>
      <div
        style={{
          padding: vertical ? '28px 24px' : '26px 32px',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          fontSize,
          lineHeight: 1.58,
          minHeight: vertical ? 420 : 340,
          maxHeight: vertical ? 780 : 500,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
        }}
      >
        {renderedLines.map((row) => {
          const isFocused = activeLineIdx === row.idx
          const isDimmed = activeLineIdx >= 0 && !isFocused && row.full.trim().length > 0
          return (
            <div
              key={row.idx}
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 16,
                padding: '4px 12px',
                borderRadius: 10,
                background: isFocused ? theme.accentSoft : 'transparent',
                borderLeft: isFocused ? `4px solid ${theme.accent}` : '4px solid transparent',
                opacity: isDimmed ? 0.45 : 1,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              }}
            >
              <span
                style={{
                  minWidth: 28,
                  textAlign: 'right',
                  color: isFocused ? theme.accent : '#475569',
                  fontSize: fontSize - 4,
                  userSelect: 'none',
                }}
              >
                {row.idx + 1}
              </span>
              <span style={{ color: row.isComment ? '#64748b' : isFocused ? '#ffffff' : '#e2e8f0', flex: 1 }}>
                {row.shownText || (row.full === '' ? '\u00a0' : '')}
                {row.isTypingHere ? (
                  <span
                    style={{
                      display: 'inline-block',
                      width: 12,
                      height: fontSize,
                      marginLeft: 4,
                      verticalAlign: 'middle',
                      background: blink ? theme.accent : 'transparent',
                    }}
                  />
                ) : null}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function StatGridStage({
  block,
  localFrame,
  durationFrames,
  fps,
  theme,
  vertical,
}: {
  block: SceneBlock
  localFrame: number
  durationFrames: number
  fps: number
  theme: ThemeSpec
  vertical: boolean
}) {
  const items = block.stats.length
    ? block.stats
    : [
        { label: '核心指标', value: block.emphasis || '3 秒', detail: block.note || '极速上手', accent: true },
        { label: '流式延迟', value: '97ms', detail: '端到端首包', accent: false },
        { label: '硬件门槛', value: '6~8GB', detail: '消费级显存', accent: false },
      ]
  const beatProgress = interpolate(localFrame, [16, Math.max(30, durationFrames - 10)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
  const activeIdx = Math.min(items.length - 1, Math.floor(beatProgress * items.length))
  const cols = vertical ? (items.length <= 2 ? '1fr' : '1fr 1fr') : items.length === 4 ? 'repeat(4, 1fr)' : `repeat(${items.length}, 1fr)`

  return (
    <div style={{ display: 'grid', gridTemplateColumns: cols, gap: vertical ? 22 : 26, width: '100%' }}>
      {items.map((item, idx) => {
        const delay = 6 + idx * 6
        const pop = spring({ frame: Math.max(0, localFrame - delay), fps, config: { damping: 15, stiffness: 135 } })
        const countT = interpolate(localFrame, [delay, delay + 22], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: Easing.out(Easing.cubic),
        })
        const isCurrent = localFrame >= 16 && idx === activeIdx
        const highlighted = item.accent || isCurrent
        const animatedVal = formatAnimatedDisplayValue(0, item.value, '', countT)
        return (
          <div
            key={idx}
            style={{
              position: 'relative',
              borderRadius: 24,
              padding: vertical ? '30px 26px' : '36px 30px',
              background: highlighted ? theme.surface : theme.surfaceAlt,
              border: `2px solid ${isCurrent ? theme.accent : item.accent ? theme.secondary : theme.border}`,
              boxShadow: isCurrent ? `0 18px 48px ${theme.accentSoft}` : '0 12px 32px rgba(0,0,0,0.22)',
              opacity: pop,
              transform: `translateY(${(1 - pop) * 24}px) scale(${isCurrent ? 1.03 : 1})`,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 14,
              minHeight: vertical ? 240 : 270,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span
                style={{
                  fontSize: vertical ? 24 : 22,
                  fontWeight: 700,
                  color: isCurrent ? theme.accent : theme.muted,
                  letterSpacing: 1,
                }}
              >
                {item.label}
              </span>
              <span
                style={{
                  fontFamily: 'monospace',
                  fontSize: 18,
                  color: isCurrent ? theme.accent : theme.muted,
                  opacity: 0.7,
                }}
              >
                0{idx + 1}
              </span>
            </div>
            <div
              style={{
                fontSize: vertical ? (item.value.length > 6 ? 48 : 60) : item.value.length > 6 ? 52 : 64,
                fontWeight: 900,
                lineHeight: 1.08,
                color: isCurrent ? theme.accent : theme.text,
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {animatedVal}
            </div>
            {item.detail ? (
              <div style={{ fontSize: vertical ? 23 : 22, color: theme.muted, lineHeight: 1.4 }}>{item.detail}</div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

function PipelineStage({
  block,
  localFrame,
  durationFrames,
  fps,
  theme,
  vertical,
}: {
  block: SceneBlock
  localFrame: number
  durationFrames: number
  fps: number
  theme: ThemeSpec
  vertical: boolean
}) {
  const steps = block.steps.length
    ? block.steps
    : [
        { title: '准备干声', detail: '3~10 秒干净录音 + 准确原文', badge: 'INPUT' },
        { title: '缓存特征', detail: '提取说话人向量，无需重复计算', badge: 'CACHE' },
        { title: '批量合成', detail: '离线流式生成高保真音频', badge: 'OUTPUT' },
      ]
  const beatProgress = interpolate(localFrame, [10, Math.max(28, durationFrames - 10)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
  const activeStep = Math.min(steps.length - 1, Math.floor(beatProgress * steps.length))

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: vertical ? 'column' : 'row',
        alignItems: 'stretch',
        gap: vertical ? 14 : 18,
        width: '100%',
      }}
    >
      {steps.map((st, idx) => {
        const pop = spring({
          frame: Math.max(0, localFrame - (6 + idx * 6)),
          fps,
          config: { damping: 16, stiffness: 130 },
        })
        const isActive = idx === activeStep
        const isPassed = idx < activeStep
        return (
          <React.Fragment key={idx}>
            <div
              style={{
                flex: 1,
                borderRadius: 24,
                padding: vertical ? '26px 28px' : '32px 28px',
                background: isActive ? theme.surface : theme.surfaceAlt,
                border: `2px solid ${isActive ? theme.accent : isPassed ? theme.secondary : theme.border}`,
                boxShadow: isActive ? `0 18px 50px ${theme.accentSoft}` : '0 10px 28px rgba(0,0,0,0.2)',
                opacity: pop * (isActive ? 1 : isPassed ? 0.88 : 0.62),
                transform: `translateY(${(1 - pop) * 20}px) scale(${isActive ? 1.03 : 1})`,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 14,
                minHeight: vertical ? 150 : 300,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <span
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 14,
                    background: isActive ? theme.accent : isPassed ? theme.secondary : 'rgba(255,255,255,0.08)',
                    color: isActive || isPassed ? '#090d16' : theme.text,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontFamily: 'monospace',
                    fontSize: 22,
                    fontWeight: 900,
                  }}
                >
                  0{idx + 1}
                </span>
                {st.badge ? (
                  <span
                    style={{
                      padding: '5px 12px',
                      borderRadius: 999,
                      background: isActive ? theme.accentSoft : 'rgba(255,255,255,0.06)',
                      color: isActive ? theme.accent : theme.muted,
                      fontSize: 18,
                      fontFamily: 'monospace',
                      fontWeight: 700,
                    }}
                  >
                    {st.badge}
                  </span>
                ) : null}
              </div>
              <div>
                <div
                  style={{
                    fontSize: vertical ? 32 : 30,
                    fontWeight: 900,
                    color: isActive ? theme.accent : theme.text,
                    lineHeight: 1.25,
                  }}
                >
                  {st.title}
                </div>
                {st.detail ? (
                  <div style={{ marginTop: 10, fontSize: vertical ? 24 : 22, color: theme.muted, lineHeight: 1.48 }}>
                    {st.detail}
                  </div>
                ) : null}
              </div>
            </div>

            {idx < steps.length - 1 ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: idx < activeStep ? theme.accent : theme.muted,
                  fontSize: vertical ? 30 : 34,
                  fontWeight: 900,
                  opacity: idx <= activeStep ? 1 : 0.35,
                  flexShrink: 0,
                }}
              >
                {vertical ? '↓' : '→'}
              </div>
            ) : null}
          </React.Fragment>
        )
      })}
    </div>
  )
}

function ChecklistStage({
  block,
  localFrame,
  durationFrames,
  fps,
  theme,
  vertical,
}: {
  block: SceneBlock
  localFrame: number
  durationFrames: number
  fps: number
  theme: ThemeSpec
  vertical: boolean
}) {
  const items = block.checklist.length
    ? block.checklist
    : [
        { title: '推荐做法', detail: '准备 5~10 秒干净干声并配齐一字不差的原文', tone: 'good' as const },
        { title: '常见踩坑', detail: '背景噪音或回声会导致合成出现电音与跑调', tone: 'warn' as const },
        { title: '合规红线', detail: '只克隆本人或已获明确授权的声音', tone: 'bad' as const },
      ]
  const beatProgress = interpolate(localFrame, [10, Math.max(28, durationFrames - 10)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
  const activeIdx = Math.min(items.length - 1, Math.floor(beatProgress * items.length))
  const toneMeta = {
    good: { icon: '✓', color: theme.accent, bg: theme.accentSoft },
    info: { icon: 'i', color: theme.secondary, bg: 'rgba(124,108,255,0.18)' },
    warn: { icon: '!', color: '#fbbf24', bg: 'rgba(251,191,36,0.18)' },
    bad: { icon: '✕', color: '#f87171', bg: 'rgba(248,113,113,0.18)' },
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: vertical ? 18 : 16, width: '100%' }}>
      {items.map((item, idx) => {
        const pop = spring({
          frame: Math.max(0, localFrame - (6 + idx * 6)),
          fps,
          config: { damping: 16, stiffness: 135 },
        })
        const isCurrent = idx === activeIdx
        const meta = toneMeta[item.tone || 'good']
        return (
          <div
            key={idx}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 22,
              borderRadius: 22,
              padding: vertical ? '24px 26px' : '22px 30px',
              background: isCurrent ? theme.surface : theme.surfaceAlt,
              border: `2px solid ${isCurrent ? meta.color : theme.border}`,
              boxShadow: isCurrent ? `0 14px 40px ${meta.bg}` : 'none',
              opacity: pop * (isCurrent ? 1 : 0.72),
              transform: `translateX(${(1 - pop) * 28}px) scale(${isCurrent ? 1.015 : 1})`,
            }}
          >
            <div
              style={{
                width: 54,
                height: 54,
                borderRadius: 16,
                background: meta.bg,
                border: `2px solid ${meta.color}`,
                color: meta.color,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 28,
                fontWeight: 900,
                flexShrink: 0,
              }}
            >
              {meta.icon}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontSize: vertical ? 32 : 30,
                  fontWeight: 800,
                  color: isCurrent ? theme.text : theme.text,
                  lineHeight: 1.28,
                }}
              >
                {item.title}
              </div>
              {item.detail ? (
                <div style={{ marginTop: 6, fontSize: vertical ? 24 : 23, color: theme.muted, lineHeight: 1.45 }}>
                  {item.detail}
                </div>
              ) : null}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function WaveformStage({
  block,
  localFrame,
  fps,
  theme,
  vertical,
}: {
  block: SceneBlock
  localFrame: number
  fps: number
  theme: ThemeSpec
  vertical: boolean
}) {
  const pop = spring({ frame: Math.max(0, localFrame - 6), fps, config: { damping: 16, stiffness: 130 } })
  const barCount = vertical ? 28 : 44

  return (
    <div
      style={{
        width: '100%',
        borderRadius: 28,
        border: `2px solid ${theme.border}`,
        background: theme.surface,
        padding: vertical ? '44px 34px' : '46px 52px',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        textAlign: 'center',
        gap: 28,
        opacity: pop,
        transform: `scale(${0.95 + 0.05 * pop})`,
        boxShadow: `0 24px 64px ${theme.accentSoft}`,
      }}
    >
      {/* Live procedural audio spectrum bars */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: vertical ? 8 : 10,
          height: vertical ? 120 : 110,
          width: '100%',
        }}
      >
        {Array.from({ length: barCount }).map((_, i) => {
          const centerDist = Math.abs(i - (barCount - 1) / 2) / ((barCount - 1) / 2)
          const envelope = Math.max(0.22, 1 - centerDist * 0.72)
          const wave =
            0.5 +
            0.35 * Math.sin(localFrame * 0.24 + i * 0.55) +
            0.15 * Math.cos(localFrame * 0.37 - i * 0.9)
          const h = Math.max(14, Math.round(envelope * wave * (vertical ? 114 : 104)))
          return (
            <div
              key={i}
              style={{
                width: vertical ? 10 : 12,
                height: h,
                borderRadius: 999,
                background: `linear-gradient(180deg, ${theme.accent}, ${theme.secondary})`,
                opacity: 0.45 + 0.55 * envelope,
              }}
            />
          )
        })}
      </div>

      <div
        style={{
          fontSize: vertical ? 52 : 50,
          fontWeight: 900,
          color: theme.text,
          lineHeight: 1.24,
          maxWidth: 1120,
        }}
      >
        {block.headline || block.text}
      </div>

      {block.emphasis ? (
        <div
          style={{
            padding: '12px 28px',
            borderRadius: 16,
            background: theme.accent,
            color: '#090d16',
            fontSize: vertical ? 36 : 34,
            fontWeight: 900,
          }}
        >
          {block.emphasis}
        </div>
      ) : null}

      {block.note ? (
        <div style={{ fontSize: vertical ? 26 : 25, color: theme.muted, maxWidth: 960, lineHeight: 1.5 }}>
          {block.note}
        </div>
      ) : null}
    </div>
  )
}

function BenchmarkBars({
  block,
  localFrame,
  fps,
  theme,
  vertical,
}: {
  block: SceneBlock
  localFrame: number
  fps: number
  theme: ThemeSpec
  vertical: boolean
}) {
  const rows = block.benchmarks.length
    ? block.benchmarks
    : [
        { label: '方案 A', value: 100, displayValue: '100', highlight: true },
        { label: '方案 B', value: 65, displayValue: '65', highlight: false },
      ]
  const maxVal = Math.max(1, ...rows.map((r) => Math.abs(r.value)))
  const cardIn = spring({ frame: Math.max(0, localFrame - 6), fps, config: { damping: 16, stiffness: 130 } })

  return (
    <div
      style={{
        width: '100%',
        borderRadius: 24,
        border: `2px solid ${theme.border}`,
        background: theme.surface,
        padding: vertical ? '34px 32px' : '32px 42px',
        display: 'flex',
        flexDirection: 'column',
        gap: vertical ? 28 : 22,
        opacity: cardIn,
        transform: `translateY(${(1 - cardIn) * 20}px)`,
      }}
    >
      {rows.map((row, idx) => {
        const delay = 8 + idx * 6
        const grow = spring({
          frame: Math.max(0, localFrame - delay),
          fps,
          config: { damping: 16, stiffness: 110 },
        })
        const countT = interpolate(localFrame, [delay, delay + 24], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: Easing.out(Easing.cubic),
        })
        const pct = Math.max(8, (Math.abs(row.value) / maxVal) * 100) * grow
        const shownValue = formatAnimatedDisplayValue(row.value, row.displayValue, block.benchmarkUnit, countT)
        return (
          <div key={idx} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 16 }}>
              <span
                style={{
                  fontSize: vertical ? 30 : 26,
                  fontWeight: row.highlight ? 800 : 600,
                  color: row.highlight ? theme.accent : theme.text,
                }}
              >
                {row.highlight ? '★ ' : ''}
                {row.label}
              </span>
              <span
                style={{
                  fontSize: vertical ? 34 : 30,
                  fontWeight: 900,
                  fontFamily: 'monospace',
                  fontVariantNumeric: 'tabular-nums',
                  color: row.highlight ? theme.accent : theme.text,
                }}
              >
                {shownValue}
              </span>
            </div>
            <div
              style={{
                width: '100%',
                height: vertical ? 28 : 24,
                borderRadius: 999,
                background: theme.surfaceAlt,
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${pct}%`,
                  height: '100%',
                  borderRadius: 999,
                  background: row.highlight
                    ? `linear-gradient(90deg, ${theme.accent}, ${theme.secondary})`
                    : theme.muted,
                }}
              />
            </div>
          </div>
        )
      })}
    </div>
  )
}

function CompareCards({
  block,
  localFrame,
  durationFrames,
  fps,
  theme,
  vertical,
  asset,
  assetUrl,
  frameWidth,
}: {
  block: SceneBlock
  localFrame: number
  durationFrames: number
  fps: number
  theme: ThemeSpec
  vertical: boolean
  asset?: ProjectAsset
  assetUrl?: string
  frameWidth: number
}) {
  const leftIn = spring({ frame: Math.max(0, localFrame - 6), fps, config: { damping: 16, stiffness: 130 } })
  const rightIn = spring({ frame: Math.max(0, localFrame - 15), fps, config: { damping: 16, stiffness: 130 } })
  const hasAsset = Boolean(asset && assetUrl)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: vertical ? 22 : 20, width: '100%' }}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: vertical ? '1fr' : '1fr 1fr',
          gap: 20,
          width: '100%',
        }}
      >
        <div
          style={{
            borderRadius: 24,
            border: `2px solid ${theme.border}`,
            background: theme.surfaceAlt,
            padding: vertical ? (hasAsset ? 24 : 32) : hasAsset ? 24 : 34,
            opacity: leftIn,
            transform: `translateY(${(1 - leftIn) * 28}px)`,
          }}
        >
          <div style={{ fontSize: 22, color: theme.muted, fontWeight: 700, letterSpacing: 2 }}>
            ✕ {block.beforeLabel || '传统做法'}
          </div>
          <div
            style={{
              marginTop: 14,
              fontSize: vertical ? (hasAsset ? 28 : 32) : hasAsset ? 25 : 28,
              lineHeight: 1.48,
              color: theme.text,
              fontWeight: 600,
            }}
          >
            {block.beforeText || '手动反复试错，步骤繁琐且难以复用。'}
          </div>
        </div>

        <div
          style={{
            borderRadius: 24,
            border: `2px solid ${theme.accent}`,
            background: theme.surface,
            padding: vertical ? (hasAsset ? 24 : 32) : hasAsset ? 24 : 34,
            boxShadow: `0 16px 48px ${theme.accentSoft}`,
            opacity: rightIn,
            transform: `translateY(${(1 - rightIn) * 28}px)`,
          }}
        >
          <div style={{ fontSize: 22, color: theme.accent, fontWeight: 800, letterSpacing: 2 }}>
            ✦ {block.afterLabel || 'AI 骚操作'}
          </div>
          <div
            style={{
              marginTop: 14,
              fontSize: vertical ? (hasAsset ? 30 : 34) : hasAsset ? 26 : 30,
              lineHeight: 1.48,
              color: theme.text,
              fontWeight: 800,
            }}
          >
            {block.afterText || '一键结构化输出，自动校验并沉淀成可复用模板。'}
          </div>
        </div>
      </div>

      {hasAsset ? (
        <AssetFrame
          asset={asset}
          url={assetUrl}
          block={block}
          localFrame={localFrame}
          durationFrames={durationFrames}
          fps={fps}
          theme={theme}
          height={vertical ? 440 : 320}
          frameWidth={frameWidth}
          enterDelay={20}
        />
      ) : null}
    </div>
  )
}

function DialogueStage({
  project,
  block,
  localFrame,
  durationFrames,
  fps,
  theme,
  vertical,
  asset,
  assetUrl,
  frameWidth,
}: {
  project: VideoProject
  block: SceneBlock
  localFrame: number
  durationFrames: number
  fps: number
  theme: ThemeSpec
  vertical: boolean
  asset?: ProjectAsset
  assetUrl?: string
  frameWidth: number
}) {
  const isRight = block.speakerSide === 'right'
  const pop = spring({ frame: Math.max(0, localFrame - 4), fps, config: { damping: 14, stiffness: 150 } })
  const leftName = project.voiceConfig.primaryName || '主讲'
  const rightName = project.voiceConfig.secondaryName || '吐槽位'

  const renderAvatar = (name: string, active: boolean, accentColor: string) => (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 10,
        opacity: active ? 1 : 0.42,
        transform: `scale(${active ? 1.06 : 0.92})`,
      }}
    >
      <div
        style={{
          width: vertical ? 112 : 96,
          height: vertical ? 112 : 96,
          borderRadius: '50%',
          background: active ? accentColor : theme.surfaceAlt,
          border: `4px solid ${active ? accentColor : theme.border}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: vertical ? 44 : 38,
          fontWeight: 900,
          color: active ? '#090d16' : theme.text,
          boxShadow: active ? `0 0 36px ${accentColor}55` : 'none',
        }}
      >
        {name.slice(0, 1)}
      </div>
      <div style={{ fontSize: 24, fontWeight: 800, color: active ? accentColor : theme.muted }}>{name}</div>
    </div>
  )

  return (
    <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 26 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 24px' }}>
        {renderAvatar(leftName, !isRight, theme.accent)}
        <div
          style={{
            padding: '10px 22px',
            borderRadius: 999,
            background: theme.surfaceAlt,
            border: `1px solid ${theme.border}`,
            fontSize: 22,
            color: theme.muted,
            fontFamily: 'monospace',
          }}
        >
          {isRight ? '← 灵魂追问' : '硬核解答 →'}
        </div>
        {renderAvatar(rightName, isRight, theme.secondary)}
      </div>

      <div
        style={{
          alignSelf: isRight ? 'flex-end' : 'flex-start',
          maxWidth: '92%',
          borderRadius: 28,
          padding: vertical ? '32px 34px' : '26px 34px',
          background: theme.surface,
          border: `2px solid ${isRight ? theme.secondary : theme.accent}`,
          transform: `scale(${0.92 + 0.08 * pop})`,
          opacity: pop,
          boxShadow: '0 20px 50px rgba(0,0,0,0.35)',
        }}
      >
        <div
          style={{
            fontSize: 22,
            fontWeight: 800,
            color: isRight ? theme.secondary : theme.accent,
            marginBottom: 12,
          }}
        >
          {block.speakerLabel || (isRight ? rightName : leftName)} · {block.kicker || '发言中'}
        </div>
        <div style={{ fontSize: vertical ? 38 : 34, fontWeight: 800, lineHeight: 1.38, color: theme.text }}>
          {block.headline || block.text}
        </div>
        {block.emphasis ? (
          <div
            style={{
              marginTop: 16,
              display: 'inline-block',
              padding: '8px 18px',
              borderRadius: 12,
              background: theme.accentSoft,
              color: theme.accent,
              fontSize: 26,
              fontWeight: 800,
            }}
          >
            {block.emphasis}
          </div>
        ) : null}
      </div>

      {asset && assetUrl ? (
        <AssetFrame
          asset={asset}
          url={assetUrl}
          block={block}
          localFrame={localFrame}
          durationFrames={durationFrames}
          fps={fps}
          theme={theme}
          height={vertical ? 440 : 280}
          frameWidth={frameWidth}
          enterDelay={12}
        />
      ) : null}
    </div>
  )
}

function KaraokeCaption({
  caption,
  theme,
  vertical,
}: {
  caption: ActiveCaptionState
  theme: ThemeSpec
  vertical: boolean
}) {
  const chars = Array.from(caption.text)
  // Smoothly sweep highlight slightly ahead of raw linear progress so speech feels responsive
  const litCount = Math.min(chars.length, Math.max(1, Math.ceil(chars.length * Math.min(1, caption.progress * 1.08 + 0.05))))
  const activePart = chars.slice(0, litCount).join('')
  const restPart = chars.slice(litCount).join('')
  const isLightTheme = theme.id === 'editorial'
  const highlightColor = isLightTheme ? '#fde047' : theme.accent

  return (
    <div
      style={{
        position: 'absolute',
        left: vertical ? 52 : 120,
        right: vertical ? 52 : 120,
        bottom: vertical ? 96 : 36,
        display: 'flex',
        justifyContent: 'center',
      }}
    >
      <div
        style={{
          position: 'relative',
          overflow: 'hidden',
          padding: vertical ? '18px 30px 22px 30px' : '14px 32px 18px 32px',
          borderRadius: 20,
          background: isLightTheme ? 'rgba(22, 40, 42, 0.94)' : 'rgba(6, 10, 20, 0.88)',
          border: `2px solid ${theme.accent}`,
          fontSize: vertical ? 40 : 35,
          fontWeight: 800,
          lineHeight: 1.32,
          textAlign: 'center',
          boxShadow: '0 14px 36px rgba(0,0,0,0.42)',
          maxWidth: '100%',
        }}
      >
        <span style={{ color: highlightColor }}>{activePart}</span>
        <span style={{ color: 'rgba(255,255,255,0.72)' }}>{restPart}</span>
        {/* Subtle phrase progress underline for micro-motion */}
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: 4,
            background: 'rgba(255,255,255,0.12)',
          }}
        >
          <div
            style={{
              width: `${Math.round(caption.progress * 100)}%`,
              height: '100%',
              background: highlightColor,
            }}
          />
        </div>
      </div>
    </div>
  )
}

function SceneView({
  project,
  block,
  index,
  totalBlocks,
  localFrame,
  durationFrames,
  audioOffsetFrames,
  assetUrls,
  theme,
  opacityOverride = 1,
}: {
  project: VideoProject
  block: SceneBlock
  index: number
  totalBlocks: number
  localFrame: number
  durationFrames: number
  audioOffsetFrames: number
  assetUrls: Record<string, string>
  theme: ThemeSpec
  opacityOverride?: number
}) {
  const { fps } = useVideoConfig()
  const vertical = project.aspect === '9:16'
  const stageWidth = vertical ? 1080 - 128 : 1920 - 168

  // Staggered entrance springs: kicker -> headline -> emphasis -> visual/note
  const kickerIn = spring({ frame: localFrame, fps, config: { damping: 18, stiffness: 160 } })
  const titleIn = spring({ frame: Math.max(0, localFrame - 4), fps, config: { damping: 17, stiffness: 145 } })
  const emphIn = spring({ frame: Math.max(0, localFrame - 10), fps, config: { damping: 15, stiffness: 140 } })
  const noteIn = spring({ frame: Math.max(0, localFrame - 14), fps, config: { damping: 18, stiffness: 130 } })

  const asset = project.assets.find((a) => a.id === block.assetId)
  const assetUrl = asset ? assetUrls[asset.id] : undefined
  const hasAsset = Boolean(asset && assetUrl)
  const caption = getActiveCaptionState(block, localFrame, fps, audioOffsetFrames)

  if (project.workflow === 'linux-daily') {
    return <ForumStage durationFrames={durationFrames} visualUrl={id => assetUrls[id] && resolveMediaUrl(assetUrls[id])} project={project} block={block} src={assetUrl && resolveMediaUrl(assetUrl)}
      frame={localFrame} fps={fps} caption={caption?.text} opacity={opacityOverride} />
  }

  // Dynamic headline sizing so long titles never push assets off-screen
  const headlineLen = (block.headline || project.title || '').length
  const hookTitleSize = vertical
    ? hasAsset
      ? headlineLen > 20
        ? 54
        : 62
      : headlineLen > 22
        ? 64
        : 74
    : hasAsset
      ? headlineLen > 20
        ? 48
        : 54
      : headlineLen > 22
        ? 60
        : 68

  const mediaTitleSize = vertical ? (headlineLen > 20 ? 40 : 46) : headlineLen > 22 ? 40 : 46

  const renderMainBody = () => {
    switch (block.type) {
      case 'hook':
        if (!vertical && hasAsset) {
          // Landscape hook with visual: split 2-column hero so the image/video gets generous stage
          return (
            <div
              style={{
                flex: 1,
                display: 'grid',
                gridTemplateColumns: '0.95fr 1.05fr',
                gap: 44,
                alignItems: 'center',
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
                <div
                  style={{
                    alignSelf: 'flex-start',
                    padding: '10px 22px',
                    borderRadius: 999,
                    background: theme.badgeBg,
                    color: theme.badgeText,
                    fontSize: 22,
                    fontWeight: 800,
                    letterSpacing: 3,
                    opacity: kickerIn,
                    transform: `translateY(${(1 - kickerIn) * 14}px)`,
                  }}
                >
                  ⚡ {block.kicker || project.seriesName}
                </div>
                <div
                  style={{
                    fontSize: hookTitleSize,
                    fontWeight: 900,
                    lineHeight: 1.18,
                    color: theme.text,
                    letterSpacing: -0.8,
                    opacity: titleIn,
                    transform: `translateY(${(1 - titleIn) * 20}px)`,
                  }}
                >
                  {block.headline || project.title}
                </div>
                {block.emphasis ? (
                  <div
                    style={{
                      alignSelf: 'flex-start',
                      padding: '12px 26px',
                      borderRadius: 16,
                      background: theme.accent,
                      color: '#090d16',
                      fontSize: 38,
                      fontWeight: 900,
                      opacity: emphIn,
                      transform: `scale(${0.92 + 0.08 * emphIn})`,
                    }}
                  >
                    {block.emphasis}
                  </div>
                ) : null}
                {block.note ? (
                  <div
                    style={{
                      fontSize: 26,
                      color: theme.muted,
                      lineHeight: 1.48,
                      opacity: noteIn,
                    }}
                  >
                    {block.note}
                  </div>
                ) : null}
              </div>
              <AssetFrame
                asset={asset}
                url={assetUrl}
                block={block}
                localFrame={localFrame}
                durationFrames={durationFrames}
                fps={fps}
                theme={theme}
                height={620}
                frameWidth={Math.round(stageWidth * 0.52)}
                enterDelay={10}
              />
            </div>
          )
        }

        return (
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              gap: vertical ? (hasAsset ? 24 : 32) : 24,
            }}
          >
            <div
              style={{
                alignSelf: 'flex-start',
                padding: '10px 22px',
                borderRadius: 999,
                background: theme.badgeBg,
                color: theme.badgeText,
                fontSize: vertical ? 26 : 22,
                fontWeight: 800,
                letterSpacing: 3,
                opacity: kickerIn,
                transform: `translateY(${(1 - kickerIn) * 14}px)`,
              }}
            >
              ⚡ {block.kicker || project.seriesName}
            </div>
            <div
              style={{
                fontSize: hookTitleSize,
                fontWeight: 900,
                lineHeight: 1.18,
                color: theme.text,
                letterSpacing: -1,
                opacity: titleIn,
                transform: `translateY(${(1 - titleIn) * 20}px)`,
              }}
            >
              {block.headline || project.title}
            </div>
            {block.emphasis ? (
              <div
                style={{
                  alignSelf: 'flex-start',
                  padding: vertical ? '12px 26px' : '14px 28px',
                  borderRadius: 18,
                  background: theme.accent,
                  color: '#090d16',
                  fontSize: vertical ? (hasAsset ? 42 : 50) : 44,
                  fontWeight: 900,
                  opacity: emphIn,
                  transform: `scale(${0.92 + 0.08 * emphIn})`,
                }}
              >
                {block.emphasis}
              </div>
            ) : null}
            {block.note ? (
              <div
                style={{
                  fontSize: vertical ? 28 : 28,
                  color: theme.muted,
                  lineHeight: 1.45,
                  opacity: noteIn,
                }}
              >
                {block.note}
              </div>
            ) : null}
            {hasAsset ? (
              <AssetFrame
                asset={asset}
                url={assetUrl}
                block={block}
                localFrame={localFrame}
                durationFrames={durationFrames}
                fps={fps}
                theme={theme}
                height={vertical ? 640 : 380}
                frameWidth={stageWidth}
                enterDelay={12}
              />
            ) : null}
          </div>
        )

      case 'stat-grid':
        return (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 28 }}>
            <div style={{ opacity: titleIn, transform: `translateY(${(1 - titleIn) * 16}px)` }}>
              <div
                style={{
                  display: 'inline-block',
                  padding: '8px 20px',
                  borderRadius: 999,
                  background: theme.badgeBg,
                  color: theme.badgeText,
                  fontSize: 22,
                  fontWeight: 800,
                  letterSpacing: 2,
                }}
              >
                ⚡ {block.kicker || project.seriesName}
              </div>
              <div
                style={{
                  marginTop: 14,
                  fontSize: vertical ? 54 : 52,
                  fontWeight: 900,
                  color: theme.text,
                  lineHeight: 1.2,
                }}
              >
                {block.headline || project.title}
              </div>
              {block.note ? (
                <div style={{ marginTop: 10, fontSize: 26, color: theme.muted, opacity: noteIn }}>{block.note}</div>
              ) : null}
            </div>
            <StatGridStage
              block={block}
              localFrame={localFrame}
              durationFrames={durationFrames}
              fps={fps}
              theme={theme}
              vertical={vertical}
            />
          </div>
        )

      case 'pipeline':
        return (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 28 }}>
            <div style={{ opacity: titleIn, transform: `translateY(${(1 - titleIn) * 16}px)` }}>
              <div style={{ fontSize: 24, color: theme.accent, fontWeight: 800, letterSpacing: 2 }}>
                {block.kicker || '核心流程'}
              </div>
              <div
                style={{
                  marginTop: 10,
                  fontSize: vertical ? 50 : 46,
                  fontWeight: 900,
                  color: theme.text,
                  lineHeight: 1.22,
                }}
              >
                {block.headline}
              </div>
              {block.note ? (
                <div style={{ marginTop: 8, fontSize: 25, color: theme.muted, opacity: noteIn }}>{block.note}</div>
              ) : null}
            </div>
            <PipelineStage
              block={block}
              localFrame={localFrame}
              durationFrames={durationFrames}
              fps={fps}
              theme={theme}
              vertical={vertical}
            />
          </div>
        )

      case 'checklist':
        return (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 26 }}>
            <div style={{ opacity: titleIn, transform: `translateY(${(1 - titleIn) * 16}px)` }}>
              <div style={{ fontSize: 24, color: theme.accent, fontWeight: 800, letterSpacing: 2 }}>
                {block.kicker || '选型与避坑'}
              </div>
              <div
                style={{
                  marginTop: 10,
                  fontSize: vertical ? 50 : 46,
                  fontWeight: 900,
                  color: theme.text,
                  lineHeight: 1.22,
                }}
              >
                {block.headline}
              </div>
            </div>
            <ChecklistStage
              block={block}
              localFrame={localFrame}
              durationFrames={durationFrames}
              fps={fps}
              theme={theme}
              vertical={vertical}
            />
          </div>
        )

      case 'waveform':
        return (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 22 }}>
            <div style={{ alignSelf: 'center', opacity: kickerIn }}>
              <span
                style={{
                  padding: '8px 22px',
                  borderRadius: 999,
                  background: theme.badgeBg,
                  color: theme.badgeText,
                  fontSize: 22,
                  fontWeight: 800,
                  letterSpacing: 2,
                }}
              >
                {block.kicker || '声音实测'}
              </span>
            </div>
            <WaveformStage block={block} localFrame={localFrame} fps={fps} theme={theme} vertical={vertical} />
          </div>
        )

      case 'prompt':
        return (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 24 }}>
            <div style={{ opacity: titleIn, transform: `translateY(${(1 - titleIn) * 16}px)` }}>
              <div style={{ fontSize: 24, color: theme.accent, fontWeight: 800, letterSpacing: 2 }}>
                {block.kicker || '核心指令'}
              </div>
              <div
                style={{
                  marginTop: 10,
                  fontSize: vertical ? 48 : 44,
                  fontWeight: 900,
                  color: theme.text,
                  lineHeight: 1.24,
                }}
              >
                {block.headline}
              </div>
            </div>
            <PromptWindow
              block={block}
              localFrame={localFrame}
              durationFrames={durationFrames}
              theme={theme}
              vertical={vertical}
              fps={fps}
            />
            {block.note ? (
              <div style={{ fontSize: 26, color: theme.muted, opacity: noteIn }}>{block.note}</div>
            ) : null}
          </div>
        )

      case 'benchmark':
        return (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 26 }}>
            <div style={{ opacity: titleIn, transform: `translateY(${(1 - titleIn) * 16}px)` }}>
              <div style={{ fontSize: 24, color: theme.accent, fontWeight: 800, letterSpacing: 2 }}>
                {block.kicker || '实测数据'}
              </div>
              <div
                style={{
                  marginTop: 10,
                  fontSize: vertical ? 50 : 46,
                  fontWeight: 900,
                  color: theme.text,
                  lineHeight: 1.22,
                }}
              >
                {block.headline}
              </div>
              {block.note ? (
                <div style={{ marginTop: 10, fontSize: 26, color: theme.muted, opacity: noteIn }}>{block.note}</div>
              ) : null}
            </div>
            <BenchmarkBars block={block} localFrame={localFrame} fps={fps} theme={theme} vertical={vertical} />
          </div>
        )

      case 'compare':
        return (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 24 }}>
            <div style={{ opacity: titleIn, transform: `translateY(${(1 - titleIn) * 16}px)` }}>
              <div style={{ fontSize: 24, color: theme.accent, fontWeight: 800, letterSpacing: 2 }}>
                {block.kicker || '前后对比'}
              </div>
              <div
                style={{
                  marginTop: 10,
                  fontSize: vertical ? 48 : 44,
                  fontWeight: 900,
                  color: theme.text,
                  lineHeight: 1.22,
                }}
              >
                {block.headline}
              </div>
            </div>
            <CompareCards
              block={block}
              localFrame={localFrame}
              durationFrames={durationFrames}
              fps={fps}
              theme={theme}
              vertical={vertical}
              asset={asset}
              assetUrl={assetUrl}
              frameWidth={stageWidth}
            />
          </div>
        )

      case 'dialogue':
        return (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
            <DialogueStage
              project={project}
              block={block}
              localFrame={localFrame}
              durationFrames={durationFrames}
              fps={fps}
              theme={theme}
              vertical={vertical}
              asset={asset}
              assetUrl={assetUrl}
              frameWidth={stageWidth}
            />
          </div>
        )

      case 'outro':
        return (
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              alignItems: 'center',
              textAlign: 'center',
              gap: 28,
            }}
          >
            <div
              style={{
                padding: '10px 26px',
                borderRadius: 999,
                background: theme.badgeBg,
                color: theme.badgeText,
                fontSize: 26,
                fontWeight: 800,
                letterSpacing: 3,
                opacity: kickerIn,
                transform: `translateY(${(1 - kickerIn) * 12}px)`,
              }}
            >
              {block.kicker || '总结与互动'}
            </div>
            <div
              style={{
                fontSize: vertical ? 62 : 56,
                fontWeight: 900,
                color: theme.text,
                lineHeight: 1.25,
                maxWidth: 900,
                opacity: titleIn,
                transform: `translateY(${(1 - titleIn) * 20}px)`,
              }}
            >
              {block.headline || '关注不迷路，下期继续实测'}
            </div>
            {block.emphasis ? (
              <div
                style={{
                  padding: '16px 34px',
                  borderRadius: 20,
                  border: `2px solid ${theme.accent}`,
                  background: theme.accentSoft,
                  color: theme.accent,
                  fontSize: 40,
                  fontWeight: 900,
                  opacity: emphIn,
                  transform: `scale(${0.92 + 0.08 * emphIn})`,
                }}
              >
                {block.emphasis}
              </div>
            ) : null}
            {block.note ? (
              <div style={{ fontSize: 28, color: theme.muted, maxWidth: 800, lineHeight: 1.5, opacity: noteIn }}>
                {block.note}
              </div>
            ) : null}
          </div>
        )

      case 'screencast':
      case 'spotlight':
      default: {
        // Compute adaptive vertical media height based on asset aspect ratio so portrait & landscape both fit naturally
        const assetRatio = asset?.width && asset?.height ? asset.width / asset.height : 16 / 9
        const verticalMediaHeight = assetRatio < 0.9 ? 880 : assetRatio > 1.5 ? 680 : 780

        return vertical ? (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 22 }}>
            <div style={{ opacity: titleIn, transform: `translateY(${(1 - titleIn) * 16}px)` }}>
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                <span
                  style={{
                    padding: '6px 16px',
                    borderRadius: 999,
                    background: theme.badgeBg,
                    color: theme.badgeText,
                    fontSize: 22,
                    fontWeight: 800,
                  }}
                >
                  {block.kicker || (block.type === 'screencast' ? '实操录屏' : '划重点')}
                </span>
                {block.emphasis ? (
                  <span style={{ fontSize: 28, fontWeight: 900, color: theme.accent, opacity: emphIn }}>
                    {block.emphasis}
                  </span>
                ) : null}
              </div>
              <div
                style={{
                  marginTop: 12,
                  fontSize: mediaTitleSize,
                  fontWeight: 900,
                  color: theme.text,
                  lineHeight: 1.24,
                }}
              >
                {block.headline}
              </div>
            </div>
            <AssetFrame
              asset={asset}
              url={assetUrl}
              block={block}
              localFrame={localFrame}
              durationFrames={durationFrames}
              fps={fps}
              theme={theme}
              height={verticalMediaHeight}
              frameWidth={stageWidth}
              enterDelay={8}
            />
            {block.note ? (
              <div style={{ fontSize: 26, color: theme.muted, lineHeight: 1.45, opacity: noteIn }}>{block.note}</div>
            ) : null}
          </div>
        ) : (
          <div style={{ flex: 1, display: 'grid', gridTemplateColumns: '0.84fr 1.16fr', gap: 44, alignItems: 'center' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
              <span
                style={{
                  alignSelf: 'flex-start',
                  padding: '8px 18px',
                  borderRadius: 999,
                  background: theme.badgeBg,
                  color: theme.badgeText,
                  fontSize: 22,
                  fontWeight: 800,
                  opacity: kickerIn,
                }}
              >
                {block.kicker || (block.type === 'screencast' ? '实操录屏' : '划重点')}
              </span>
              <div
                style={{
                  fontSize: mediaTitleSize,
                  fontWeight: 900,
                  color: theme.text,
                  lineHeight: 1.24,
                  opacity: titleIn,
                  transform: `translateY(${(1 - titleIn) * 16}px)`,
                }}
              >
                {block.headline}
              </div>
              {block.emphasis ? (
                <div
                  style={{
                    fontSize: 52,
                    fontWeight: 900,
                    color: theme.accent,
                    lineHeight: 1.15,
                    opacity: emphIn,
                    transform: `scale(${0.92 + 0.08 * emphIn})`,
                    transformOrigin: 'left center',
                  }}
                >
                  {block.emphasis}
                </div>
              ) : null}
              {block.note ? (
                <div style={{ fontSize: 26, color: theme.muted, lineHeight: 1.5, opacity: noteIn }}>{block.note}</div>
              ) : null}
            </div>
            <AssetFrame
              asset={asset}
              url={assetUrl}
              block={block}
              localFrame={localFrame}
              durationFrames={durationFrames}
              fps={fps}
              theme={theme}
              height={640}
              frameWidth={Math.round(stageWidth * 0.57)}
              enterDelay={8}
            />
          </div>
        )
      }
    }
  }

  return (
    <AbsoluteFill
      style={{
        padding: vertical ? '80px 64px 235px 64px' : '52px 84px 145px 84px',
        display: 'flex',
        flexDirection: 'column',
        opacity: opacityOverride,
      }}
    >
      {/* Top Series Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: vertical ? 28 : 22,
          paddingBottom: 14,
          borderBottom: `1px solid ${theme.border}`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <span
            style={{
              width: 14,
              height: 14,
              borderRadius: '50%',
              background: theme.accent,
              boxShadow: `0 0 18px ${theme.accent}`,
            }}
          />
          <span style={{ fontSize: vertical ? 28 : 26, fontWeight: 800, color: theme.text }}>
            {project.seriesName || 'CAB Video'}
          </span>
        </div>
        <div style={{ fontFamily: 'monospace', fontSize: 22, color: theme.muted }}>
          {String(index + 1).padStart(2, '0')} / {String(totalBlocks).padStart(2, '0')}
          {project.dateLabel ? ` · ${project.dateLabel}` : ''}
        </div>
      </div>

      {/* Main Content Stage */}
      {renderMainBody()}

      {/* Karaoke Dynamic Caption Bar */}
      {caption ? <KaraokeCaption caption={caption} theme={theme} vertical={vertical} /> : null}
    </AbsoluteFill>
  )
}

export const StudioMovie: React.FC<StudioMovieProps> = ({
  project,
  assetUrls,
  audioUrls,
  bgmUrl,
  sfxUrls,
  previewBlockIndex,
  previewTotalBlocks,
}) => {
  const frame = useCurrentFrame()
  const { entries, totalFrames } = computeTimeline(project)
  const theme = THEMES[project.theme] || THEMES.cyber
  const activeIdx = Math.max(
    0,
    entries.findIndex((e) => frame < e.startFrame + e.durationFrames),
  )
  const active = entries[activeIdx] ?? entries[entries.length - 1]
  const prev = activeIdx > 0 ? entries[activeIdx - 1] : null
  const localFrame = active ? frame - active.startFrame : 0

  // Smooth cross-dissolve between consecutive scenes over the first TRANSITION_FRAMES
  const inCrossfade = Boolean(prev && localFrame < TRANSITION_FRAMES)
  const enterOpacity = inCrossfade
    ? interpolate(localFrame, [0, TRANSITION_FRAMES], [0, 1], { extrapolateRight: 'clamp' })
    : interpolate(localFrame, [0, 5], [0, 1], { extrapolateRight: 'clamp' })
  const exitOpacity = inCrossfade
    ? interpolate(localFrame, [0, TRANSITION_FRAMES], [1, 0], { extrapolateRight: 'clamp' })
    : 0

  const progressPct = ((frame + 1) / Math.max(1, totalFrames)) * 100
  const resolvedBgm = bgmUrl ? resolveMediaUrl(bgmUrl) : ''
  const isSinglePreview = typeof previewBlockIndex === 'number' && typeof previewTotalBlocks === 'number'

  return (
    <AbsoluteFill
      style={{
        background: theme.bg,
        color: theme.text,
        fontFamily: '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif',
        overflow: 'hidden',
      }}
    >
      {/* Subtle decorative tech grid */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          backgroundImage: `radial-gradient(${theme.border} 1.2px, transparent 1.2px)`,
          backgroundSize: '28px 28px',
          opacity: 0.5,
          pointerEvents: 'none',
        }}
      />

      {/* Background Music (only mounted when bgmUrl is explicitly provided or non-empty) */}
      {project.voiceConfig.bgmEnabled && resolvedBgm ? (
        <Html5Audio
          src={resolvedBgm}
          loop
          volume={
            Math.min(1, (totalFrames - frame) / 24) * Math.max(0, Math.min(0.4, project.voiceConfig.bgmVolume ?? 0.14))
          }
        />
      ) : null}

      {/* Per-block Voice Audio + Entry SFX */}
      {entries.map((entry) => {
        const audioUrl = audioUrls[entry.block.id]
        const sfxType = entry.block.sfx
        const sfxSrc =
          project.voiceConfig.sfxEnabled && sfxType && sfxType !== 'none'
            ? resolveMediaUrl(sfxUrls?.[sfxType] || `/sfx/${sfxType}.wav`)
            : ''
        return (
          <React.Fragment key={entry.block.id}>
            {sfxSrc ? (
              <Sequence from={entry.startFrame} durationInFrames={Math.min(20, entry.durationFrames)}>
                <Html5Audio src={sfxSrc} volume={0.35} />
              </Sequence>
            ) : null}
            {audioUrl ? (
              <Sequence
                from={entry.startFrame + entry.audioOffsetFrames}
                durationInFrames={Math.max(1, entry.durationFrames - entry.audioOffsetFrames)}
              >
                <Html5Audio src={resolveMediaUrl(audioUrl)} />
              </Sequence>
            ) : null}
          </React.Fragment>
        )
      })}

      {/* Outgoing Scene during crossfade */}
      {inCrossfade && prev ? (
        <SceneView
          project={project}
          block={prev.block}
          index={isSinglePreview ? previewBlockIndex : prev.index}
          totalBlocks={isSinglePreview ? previewTotalBlocks : entries.length}
          localFrame={prev.durationFrames - 1}
          durationFrames={prev.durationFrames}
          audioOffsetFrames={prev.audioOffsetFrames}
          assetUrls={assetUrls}
          theme={theme}
          opacityOverride={exitOpacity}
        />
      ) : null}

      {/* Active Scene */}
      {active ? (
        <SceneView
          project={project}
          block={active.block}
          index={isSinglePreview ? previewBlockIndex : active.index}
          totalBlocks={isSinglePreview ? previewTotalBlocks : entries.length}
          localFrame={localFrame}
          durationFrames={active.durationFrames}
          audioOffsetFrames={active.audioOffsetFrames}
          assetUrls={assetUrls}
          theme={theme}
          opacityOverride={enterOpacity}
        />
      ) : null}

      {/* Segmented bottom progress bar */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: 10,
          background: 'rgba(255,255,255,0.1)',
        }}
      >
        <div
          style={{
            width: `${progressPct}%`,
            height: '100%',
            background: `linear-gradient(90deg, ${theme.accent}, ${theme.secondary})`,
          }}
        />
      </div>
    </AbsoluteFill>
  )
}

export const StudioCover: React.FC<{
  project: VideoProject
  assetUrls: Record<string, string>
}> = ({ project, assetUrls }) => {
  const theme = THEMES[project.theme] || THEMES.cyber
  const vertical = project.aspect === '9:16'
  const coverAsset =
    project.assets.find((a) => a.id === project.packaging.coverAssetId && a.kind === 'image') ??
    project.assets.find((a) => a.kind === 'image')
  const imgUrl = coverAsset ? assetUrls[coverAsset.id] : ''
  const title = project.packaging.coverTitle || project.blocks[0]?.headline || project.title
  const subtitle = project.packaging.coverSubtitle || project.blocks[0]?.emphasis || project.seriesName
  const badge = project.packaging.coverBadge || 'AI 实测'
  const coverTitleSize = vertical
    ? title.length > 16
      ? 72
      : 86
    : title.length > 18
      ? 68
      : 80

  return (
    <AbsoluteFill
      style={{
        background: theme.bg,
        color: theme.text,
        fontFamily: '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif',
        padding: vertical ? '100px 72px' : '68px 96px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span
          style={{
            padding: '12px 26px',
            borderRadius: 999,
            background: theme.accent,
            color: '#090d16',
            fontSize: vertical ? 32 : 28,
            fontWeight: 900,
          }}
        >
          ⚡ {badge}
        </span>
        <span style={{ fontSize: 28, fontWeight: 700, color: theme.muted }}>{project.seriesName}</span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
        <div style={{ fontSize: coverTitleSize, fontWeight: 900, lineHeight: 1.16, color: theme.text }}>{title}</div>
        {subtitle ? (
          <div
            style={{
              alignSelf: 'flex-start',
              padding: '14px 28px',
              borderRadius: 18,
              background: theme.accentSoft,
              border: `2px solid ${theme.accent}`,
              color: theme.accent,
              fontSize: vertical ? 42 : 36,
              fontWeight: 900,
            }}
          >
            {subtitle}
          </div>
        ) : null}
      </div>

      {imgUrl ? (
        <div
          style={{
            position: 'relative',
            width: '100%',
            height: vertical ? 660 : 400,
            borderRadius: 28,
            overflow: 'hidden',
            border: `3px solid ${theme.border}`,
            background: '#090d16',
          }}
        >
          <Img
            src={resolveMediaUrl(imgUrl)}
            style={{
              position: 'absolute',
              inset: '-10%',
              width: '120%',
              height: '120%',
              objectFit: 'cover',
              filter: 'blur(26px) brightness(0.4)',
            }}
          />
          <Img
            src={resolveMediaUrl(imgUrl)}
            style={{ position: 'relative', width: '100%', height: '100%', objectFit: 'contain' }}
          />
        </div>
      ) : (
        <div
          style={{
            borderTop: `2px solid ${theme.border}`,
            paddingTop: 28,
            display: 'flex',
            justifyContent: 'space-between',
            fontSize: 28,
            color: theme.muted,
          }}
        >
          <span>{project.packaging.hashtags.slice(0, 3).join('  ')}</span>
          <span>{project.dateLabel}</span>
        </div>
      )}
    </AbsoluteFill>
  )
}
