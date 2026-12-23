import { AbsoluteFill, Img, staticFile } from 'remotion'
import type { Show } from './model'
export function Signal({
  show,
  index,
  row,
  sub,
  progress,
  appear,
}: {
  show: Show
  index: number
  row: number
  sub: string
  progress: number
  appear: number
}) {
  const item = show.items[index],
    line = item?.lines[row],
    image = line && item.images[line.image]
  const lime = '#c1f95a'
  return (
    <AbsoluteFill
      style={{
        background: 'radial-gradient(ellipse at 70% 90%,#193649,#091727 68%)',
        color: '#eef4fa',
        padding: '68px 85px',
        fontWeight: 700,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 36,
          fontSize: 35,
          borderBottom: '2px solid #425669',
          paddingBottom: 32,
        }}
      >
        <span style={{ color: lime, fontFamily: 'monospace' }}>● SIGNAL</span>
        {show.name}
        <span style={{ marginLeft: 'auto', color: '#9eb3c2', fontWeight: 400 }}>
          {item?.source.slice(0, 38)}　{show.date}
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 62, height: 736 }}>
        <div
          style={{
            width: line ? 780 : '100%',
            overflowWrap: 'anywhere',
            transform: 'translateY(' + (1 - appear) * 32 + 'px)',
            opacity: appear,
          }}
        >
          <div style={{ fontSize: 28, color: lime, letterSpacing: 5 }}>
            {item
              ? 'REPORT　' + String(index + 1).padStart(2, '0') + ' / ' + show.items.length
              : index < 0
                ? '本期速览'
                : '本期回顾'}
          </div>
          <div style={{ fontSize: line ? 40 : 80, marginTop: 40, lineHeight: 1.28 }}>
            {item?.title ?? (index < 0 ? show.name : '感谢收看')}
          </div>
          {line ? (
            <>
              <div
                style={{ fontSize: line.emphasis.length > 10 ? 68 : 94, lineHeight: 1.15, color: lime, marginTop: 45 }}
              >
                {line.emphasis || '新闻解读'}
              </div>
              <div style={{ marginTop: 32, fontSize: 36, color: '#c6d8e6' }}>{line.note}</div>
            </>
          ) : (
            <div style={{ marginTop: 45, fontSize: 37, color: '#c6d8e6' }}>
              {(item ? item.lines.map((l) => l.emphasis) : show.items.map((i) => i.title))
                .filter(Boolean)
                .slice(0, 3)
                .map((v, i) => (
                  <p key={i} style={{ margin: '16px 0' }}>
                    ↗　{v}
                  </p>
                ))}
            </div>
          )}
        </div>
        {line && (
          <div
            style={{
              width: 904,
              height: (904 * 443) / 562,
              borderRadius: 28,
              overflow: 'hidden',
              position: 'relative',
              background: image ? '#fff' : '#183146',
            }}
          >
            {image ? (
              <>
                <Img
                  src={image.startsWith('/') ? staticFile(image.slice(1)) : image}
                  style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                />
                {line.pointer && (
                  <svg viewBox="0 0 562 443" style={{ position: 'absolute', inset: 0, width: '100%' }}>
                    <path
                      stroke="#ec473d"
                      strokeWidth="4"
                      d={`M0 225 L${line.x * 5.62} ${line.y * 4.43}`}
                      pathLength={1}
                      strokeDasharray={1}
                      strokeDashoffset={1 - appear}
                    />
                    <circle
                      cx={line.x * 5.62}
                      cy={line.y * 4.43}
                      r="16"
                      fill="#f004"
                      stroke="#ec473d"
                      strokeWidth={3}
                    />
                  </svg>
                )}
              </>
            ) : (
              <div style={{ fontSize: 43, padding: 60, lineHeight: 1.6, overflowWrap: 'anywhere' }}>{line.text}</div>
            )}
          </div>
        )}
      </div>
      <div style={{ fontSize: 49, textAlign: 'center' }}>{sub}</div>
      <div
        style={{ height: 8, background: lime, width: 100 * progress + '%', position: 'absolute', bottom: 0, left: 0 }}
      />
    </AbsoluteFill>
  )
}
