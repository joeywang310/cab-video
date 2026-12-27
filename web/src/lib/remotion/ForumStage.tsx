import { ForumInsert } from './ForumInsert'
import { forumCue } from '../workspace/forum-visual'
import { AbsoluteFill, Img, spring } from 'remotion'
import type { SceneBlock, VideoProject } from '../workspace/schema'

const gold = '#ffc345'
const ink = '#15181e'
const clamp = (lines: number) => ({
  display: '-webkit-box',
  WebkitLineClamp: lines,
  WebkitBoxOrient: 'vertical' as const,
  overflow: 'hidden',
  overflowWrap: 'anywhere' as const,
})

export function ForumStage({
  project,
  durationFrames,
  visualUrl,
  block,
  src,
  frame,
  fps,
  caption,
  opacity,
}: {
  durationFrames: number
  visualUrl: (id: string) => string
  project: VideoProject
  block: SceneBlock
  src?: string
  frame: number
  fps: number
  caption?: string
  opacity: number
}) {
  const tall = project.aspect === '9:16'
  const topics = project.blocks.filter((b) => b.kicker === '主楼').map((b) => b.headline)
  const titles = project.blocks.length > 1 ? topics : (project.forumTopics ?? []).map((t) => t.title)
  const entry = spring({ frame, fps, config: { damping: 22, stiffness: 140 } })
  const detail = block.type === 'spotlight'
  const comment = block.kicker.startsWith('热评')
  const active = Number(block.emphasis)
  const steps =
    project.blocks.length > 1
      ? project.blocks.filter((b) => b.type === 'spotlight' && b.emphasis === block.emphasis).map((b) => b.kicker)
      : (project.forumTopics?.[active - 1]?.shots ?? []).map((_, i) => (i ? '热评 ' + i : '主楼'))
  const length = Array.from(block.headline).reduce((sum, c) => sum + (/[ -~]/.test(c) ? 0.57 : 1), 0)
  const headlineSize = length <= 21 ? 72 : length <= 28 ? 66 : length <= 36 ? 59 : length <= 48 ? 53 : 47
  const images = block.forumVisuals ?? []
  const cue = forumCue(images, frame / durationFrames)
  const asset = cue && project.assets.find((a) => a.id === cue.image.assetId)
  const url = asset && visualUrl(asset.id)
  return (
    <AbsoluteFill
      style={{
        opacity,
        background: ink,
        color: '#faf8f2',
        fontFamily: '"PingFang SC",system-ui,sans-serif',
        padding: tall ? 60 : '48px 64px',
      }}
    >
      <AbsoluteFill
        style={{
          background:
            'radial-gradient(ellipse at 85% 25%,#35332d,transparent 58%),radial-gradient(#ffffff0c 1.5px,transparent 2px)',
          backgroundSize: 'auto,28px 28px',
        }}
      />
      <div
        style={{
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          gap: 24,
          fontSize: 36,
          fontWeight: 800,
        }}
      >
        <span
          style={{ background: gold, color: ink, borderRadius: 14, padding: '6px 16px', fontFamily: 'monospace' }}
        >
          L / D
        </span>
        {project.seriesName}
        <span style={{ marginLeft: 'auto', fontFamily: 'monospace', fontSize: 30, color: '#c4c8cf' }}>
          {project.dateLabel}
        </span>
      </div>
      <div style={{ position: 'relative', display: 'flex', gap: 12, marginTop: 32 }}>
        {titles.map((title, i) => (
          <div
            key={i}
            style={{
              flex: 1,
              minWidth: 0,
              borderTop: '5px solid ' + (active === i + 1 ? gold : '#535760'),
              paddingTop: 14,
              fontSize: 29,
              color: active === i + 1 ? gold : '#c3c6ce',
              whiteSpace: 'nowrap',
              textOverflow: 'ellipsis',
              overflow: 'hidden',
            }}
          >
            0{i + 1}　{title}
          </div>
        ))}
      </div>
      <div
        style={{
          flex: 1,
          minHeight: 0,
          marginBottom: tall ? 200 : 100,
          display: 'flex',
          justifyContent: 'center',
          flexDirection: 'column',
          transform: 'translateY(' + (1 - entry) * 36 + 'px)',
        }}
      >
        {detail && cue && asset && url ? (
          <ForumInsert
            block={block}
            asset={asset}
            url={url}
            visual={cue.image}
            count={images.length}
            index={cue.index}
            tall={tall}
          />
        ) : detail ? (
          <div style={{ display: 'flex', flexDirection: tall ? 'column' : 'row', gap: 38, alignItems: 'center' }}>
            <div style={{ width: tall ? '100%' : 620, flexShrink: 0 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 20,
                  fontSize: 32,
                  fontWeight: 700,
                  color: gold,
                }}
              >
                <span style={{ fontFamily: 'monospace', fontSize: 72 }}>{block.emphasis}</span>
                <span
                  style={{
                    background: comment ? gold : '#f7f4eb',
                    color: ink,
                    borderRadius: 40,
                    padding: '9px 26px',
                  }}
                >
                  {block.kicker}
                </span>
              </div>
              <div
                style={{
                  ...clamp(tall ? 4 : 5),
                  fontSize: tall ? Math.min(headlineSize, length > 40 ? 56 : 84) : headlineSize,
                  letterSpacing: '-0.035em',
                  textWrap: block.headline.includes('\n') ? 'wrap' : 'balance',
                  whiteSpace: 'pre-line',
                  fontWeight: 800,
                  lineHeight: 1.17,
                  margin: '24px 0',
                }}
              >
                {block.headline}
              </div>
              <div style={{ fontSize: 27, color: '#c1c5ce', fontFamily: 'monospace', marginTop: 34 }}>
                {block.note}
              </div>
              <div style={{ display: 'flex', gap: 12, marginTop: 32 }}>
                {steps.map((step, i) => (
                  <div
                    key={i}
                    style={{
                      fontSize: 25,
                      fontWeight: 700,
                      background: step === block.kicker ? '#ffca5020' : '#ffffff0a',
                      color: step === block.kicker ? gold : '#a6aab4',
                      borderTop: '4px solid ' + (step === block.kicker ? gold : '#545860'),
                      padding: '14px 24px',
                      flex: 1,
                    }}
                  >
                    {step}
                  </div>
                ))}
              </div>
            </div>
            <div
              style={{
                width: tall ? 956 : 1134,
                height: tall ? 810 : 636,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {src ? (
                <Img
                  src={src}
                  style={{
                    maxWidth: '100%',
                    maxHeight: '100%',
                    width: '100%',
                    objectFit: 'contain',
                    background: '#171310',
                    borderRadius: 22,
                    boxShadow: '0 24px 55px #0005',
                    border: '2px solid #ffffff1f',
                    transform: 'scale(' + (0.97 + 0.03 * entry) + ')',
                  }}
                />
              ) : (
                <div>请在选帖页补充截图</div>
              )}
            </div>
          </div>
        ) : (
          <div>
            <div style={{ fontSize: 30, color: gold, fontWeight: 700, letterSpacing: 5 }}>
              COMMUNITY　/　{block.kicker}
            </div>
            <div style={{ fontSize: 72, fontWeight: 900, marginBottom: 30 }}>
              {block.headline}
              <span style={{ color: gold }}> .</span>
            </div>
            {titles.map((title, i) => (
              <div
                key={i}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 32,
                  background: i === 0 ? gold : '#ffffff10',
                  color: i === 0 ? ink : '#fff',
                  borderRadius: 20,
                  padding: titles.length > 4 ? '12px 32px' : '22px 32px',
                  marginBottom: 12,
                  fontSize: tall ? 40 : titles.length > 4 ? 39 : 45,
                  fontWeight: 700,
                  opacity: spring({ frame: Math.max(0, frame - i * 3), fps }),
                }}
              >
                <span style={{ fontFamily: 'monospace' }}>0{i + 1}</span>
                <span style={clamp(tall ? 2 : 1)}>{title}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      {caption ? (
        <div style={{ position: 'absolute', bottom: tall ? 90 : 54, left: 58, right: 58, textAlign: 'center' }}>
          <span
            style={{
              display: 'inline-block',
              background: '#050609bf',
              borderRadius: 20,
              padding: '14px 32px',
              fontSize: 48,
              lineHeight: 1.178,
              ...{ overflowWrap: 'anywhere' },
            }}
          >
            {caption}
          </span>
        </div>
      ) : null}
    </AbsoluteFill>
  )
}
