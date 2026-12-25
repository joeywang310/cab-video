import { Img } from 'remotion'
import type { ForumVisual, ProjectAsset, SceneBlock } from '../workspace/schema'
import { forumImageFrame } from '../workspace/forum-visual'

export function ForumInsert({
  block,
  visual,
  asset,
  url,
  tall,
  index,
  count,
}: {
  block: SceneBlock
  visual: ForumVisual
  asset: ProjectAsset
  url: string
  tall: boolean
  index: number
  count: number
}) {
  const boxW = tall ? 960 : 1320,
    boxH = tall ? 980 : 740
  const rect = forumImageFrame(asset.width || 1600, asset.height || 900, boxW, boxH, visual)
  return (
    <div style={{ display: 'flex', alignItems: 'center', flexDirection: tall ? 'column' : 'row', gap: 36 }}>
      <div style={{ width: tall ? 960 : 436, flexShrink: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 30, color: '#ffc345' }}>
          {block.emphasis}　/　{block.kicker}
        </div>
        <div
          style={{
            fontWeight: 800,
            lineHeight: 1.28,
            fontSize: tall ? 48 : 45,
            margin: '20px 0 36px',
            display: '-webkit-box',
            WebkitBoxOrient: 'vertical',
            WebkitLineClamp: tall ? 2 : 4,
            overflow: 'hidden',
            overflowWrap: 'anywhere',
          }}
        >
          {block.headline.replace(/\n/g, '')}
        </div>
        <div style={{ height: 4, background: '#ffffff22', display: 'flex', gap: 6 }}>
          {Array.from({ length: count }, (_, i) => (
            <div key={i} style={{ flex: 1, background: i === index ? '#ffc345' : '#ffffff18' }} />
          ))}
        </div>
        <div style={{ color: '#ffc345', fontSize: 28, marginTop: 26, fontWeight: 700 }}>
          帖子配图　{index + 1} / {count}
        </div>
        <div
          style={{
            fontSize: 35,
            lineHeight: 1.4,
            marginTop: 10,
            overflowWrap: 'anywhere',
            display: '-webkit-box',
            WebkitBoxOrient: 'vertical',
            WebkitLineClamp: 3,
            overflow: 'hidden',
          }}
        >
          {visual.label}
        </div>
        <div style={{ color: '#b8bec7', fontSize: 23, marginTop: 22, fontFamily: 'monospace' }}>
          {block.note.split('·')[0]}
        </div>
      </div>
      <div style={{ width: boxW, height: boxH, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div
          style={{
            width: Math.min(boxW, rect.w),
            height: Math.min(boxH, rect.h),
            overflow: 'hidden',
            borderRadius: 16,
            boxShadow: '0 15px 52px #0005',
          }}
        >
          <Img
            src={url}
            style={{
              width: rect.w,
              height: rect.h,
              maxWidth: 'none',
              transform: 'translate(' + -rect.left + 'px,' + -rect.top + 'px)',
            }}
          />
        </div>
      </div>
    </div>
  )
}
