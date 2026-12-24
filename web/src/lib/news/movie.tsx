import { Signal } from './signal'
import { AbsoluteFill, Html5Audio, Img, Sequence, staticFile, useCurrentFrame } from 'remotion'
import { Host } from './host'
import { sequence, type Props } from './model'
import { containRect, imageSizeFromDataUrl, mapImagePointToBox } from '../shared/letterbox'
import { weightedCaptionIndex } from '../shared/captions'
const teal = '#096d65',
  ink = '#152f36',
  red = '#c9442a',
  muted = '#617472'
const ease = (x: number) => 1 - (1 - Math.max(0, Math.min(1, x))) ** 3
function pathOf(src: string) {
  return src.startsWith('/') ? staticFile(src.substring(1)) : src
}

export function Bulletin({ show, speech }: Props) {
  const frame = useCurrentFrame()
  const { parts, total } = sequence(show, speech)
  const active = parts.find((p) => frame < p.start + p.frames) ?? parts[parts.length - 1]
  const t = frame - active.start,
    appear = ease(t / 10)
  const item = show.items[active.item],
    line = item?.lines[active.line]
  const image = line && item.images[line.image]
  const caption = active.text.replace(/\s+/g, ' ').match(/.{1,28}(?:[，。？！；]|$)|.{1,28}/gu) ?? []
  const spoken = Math.max(0, t - 4) / (active.sound ? active.sound.duration * 24 : active.frames - 5)
  const sub = caption[weightedCaptionIndex(caption, spoken)]
  // Arrow target is stored in image space; map through the contain letterbox
  // of the 562×443 image box so it lands on the clicked content.
  const imageSize =
    (image ? imageSizeFromDataUrl(image) : null) ?? (line ? item?.imageSizes?.[line.image] : null) ?? null
  const arrowPoint = line
    ? mapImagePointToBox(line.x, line.y, containRect(562, 443, imageSize?.width, imageSize?.height))
    : null
  const arrowX = arrowPoint ? 320 + (arrowPoint.xPct / 100) * 562 : 0
  const arrowY = arrowPoint ? 22 + (arrowPoint.yPct / 100) * 443 : 0
  const tag = String(active.item + 1).padStart(2, '0')
  const last = active.item === show.items.length
  const mood = line?.mood ?? 'happy'
  return (
    <AbsoluteFill
      style={{
        background: '#f6f3ea',
        color: ink,
        fontFamily: '"PingFang SC","Microsoft YaHei",sans-serif',
        fontWeight: 600,
      }}
    >
      {show.music && (
        <Html5Audio src={staticFile('coast.m4a')} loop volume={Math.min(1, (total - frame) / 20) * 0.15} />
      )}
      {parts.map(
        (p) =>
          p.sound && (
            <Sequence key={p.start} from={p.start + 4} durationInFrames={p.frames - 4}>
              <Html5Audio src={pathOf(p.sound.src)} />
            </Sequence>
          ),
      )}
      {show.style === 'signal' ? (
        <Signal
          show={show}
          index={active.item}
          row={active.line}
          sub={sub ?? ''}
          progress={(frame + 1) / total}
          appear={appear}
        />
      ) : (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            width: 1280,
            height: 720,
            transform: 'scale(1.5)',
            transformOrigin: 'top left',
            overflow: 'hidden',
            backgroundImage: 'radial-gradient(#15302e0d 1.3px, transparent 1.3px)',
            backgroundSize: '15px 15px',
          }}
        >
          <div
            style={{
              position: 'absolute',
              left: 48,
              top: 28,
              width: 1184,
              display: 'flex',
              alignItems: 'center',
              gap: 14,
              fontSize: 27,
            }}
          >
            <div
              style={{
                width: 48,
                height: 42,
                background: teal,
                borderRadius: 13,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 4,
              }}
            >
              {[12, 23, 30, 19, 10].map((v) => (
                <div
                  key={v}
                  style={{
                    background: '#fff7cd',
                    width: 4,
                    height: v + Math.sin(frame * 0.3 + v) * 4,
                    borderRadius: 5,
                  }}
                />
              ))}
            </div>
            {show.name}
            <span style={{ fontSize: 16, color: muted, letterSpacing: 3, marginLeft: 7 }}>CAB DAILY</span>
            <div style={{ flex: 1 }} />
            <span style={{ fontSize: 20, color: teal }}>
              {item
                ? '新闻 ' + tag + ' / ' + String(show.items.length).padStart(2, '0')
                : last
                  ? '节目结束'
                  : '本期速览'}
            </span>
            <span style={{ fontSize: 19, marginLeft: 20, borderLeft: '2px solid #d4d6cb', paddingLeft: 28 }}>
              {show.date}
            </span>
          </div>
          <div
            style={{
              position: 'absolute',
              left: 48,
              top: 94,
              width: 1184,
              height: 487,
              borderRadius: 26,
              background: '#e9e9dd',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                position: 'absolute',
                right: 0,
                width: 277,
                height: 487,
                background: '#dee8de',
                display: 'flex',
                alignItems: 'center',
                flexDirection: 'column',
                paddingTop: 28,
              }}
            >
              <div style={{ fontSize: 15, color: teal, letterSpacing: 3 }}>{item ? '消息来源' : '本期主播'}</div>
              <div
                style={{
                  textAlign: 'center',
                  lineHeight: 1.22,
                  width: 244,
                  overflowWrap: 'anywhere',
                  fontSize: (item?.source.length ?? 0) > 25 ? 16 : 20,
                  marginTop: 9,
                }}
              >
                {item?.source || '橘子'}
              </div>
              <div
                style={{
                  position: 'absolute',
                  width: 242,
                  height: 242,
                  borderRadius: '50%',
                  background: '#fff8e9',
                  bottom: 60,
                }}
              />
              <div style={{ position: 'absolute', bottom: 29, width: 252, height: 309 }}>
                <Host frame={frame} mood={mood} talking={spoken > 0 && spoken < 0.97 && show.voice !== 'off'} />
              </div>
            </div>
            {!line ? (
              <div
                style={{
                  position: 'absolute',
                  width: 907,
                  height: 487,
                  background: '#fffdf6',
                  padding: '55px 58px',
                  transform: 'translateX(' + -32 * (1 - appear) + 'px)',
                }}
              >
                <div style={{ fontSize: 19, color: teal, letterSpacing: 4 }}>
                  {item ? '第 ' + tag + ' 条　/　新闻简报' : last ? '本期回顾　/　RECAP' : '本期看点　/　BRIEFING'}
                </div>
                <div
                  style={{
                    fontSize: item && item.title.length > 24 ? 45 : 56,
                    letterSpacing: -1,
                    lineHeight: 1.32,
                    marginTop: 24,
                    fontWeight: 800,
                    overflowWrap: 'anywhere',
                  }}
                >
                  {item?.title || (last ? '感谢收看' : show.name)}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 25 }}>
                  {(item
                    ? item.lines
                        .map((l) => l.emphasis)
                        .filter(Boolean)
                        .slice(0, item.title.length > 12 ? 2 : 3)
                    : show.items.map((it) => it.title).slice(0, 3)
                  ).map((text, i) => (
                    <div
                      key={i}
                      style={{
                        fontSize: 24,
                        overflow: 'hidden',
                        whiteSpace: 'nowrap',
                        textOverflow: 'ellipsis',
                        background: '#eef3e7',
                        borderLeft: '5px solid ' + teal,
                        padding: '9px 20px',
                        opacity: ease((t - i * 3) / 8),
                      }}
                    >
                      {text}
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <>
                <div
                  style={{
                    position: 'absolute',
                    top: 22,
                    left: 320,
                    width: 562,
                    height: 443,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: '#fffcf6',
                    borderRadius: 16,
                    boxShadow: '0 7px 18px #2039310b',
                    overflow: 'hidden',
                  }}
                >
                  {image ? (
                    <Img src={pathOf(image)} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                  ) : (
                    <div style={{ padding: 36, width: '100%', overflowWrap: 'anywhere' }}>
                      <div style={{ color: teal, fontSize: 20, letterSpacing: 3 }}>资讯摘要</div>
                      <div style={{ fontWeight: 800, fontSize: 32, margin: '20px 0', lineHeight: 1.35 }}>
                        {item.title}
                      </div>
                      <div style={{ fontSize: 24, lineHeight: 1.55, color: muted }}>
                        {line.text.slice(0, 82)}
                        {line.text.length > 82 ? '…' : ''}
                      </div>
                    </div>
                  )}
                </div>
                <div
                  style={{
                    position: 'absolute',
                    left: 28,
                    top: 44,
                    width: 267,
                    fontSize: 21,
                    textWrap: 'balance',
                    color: teal,
                    overflowWrap: 'anywhere',
                  }}
                >
                  {item.title}
                </div>
                <div
                  style={{
                    position: 'absolute',
                    left: 28,
                    top: 160,
                    width: 264,
                    transform: 'translateY(' + (1 - appear) * 20 + 'px)',
                    opacity: appear,
                    overflowWrap: 'anywhere',
                  }}
                >
                  <div style={{ color: red, fontSize: 18, letterSpacing: 3 }}>●　划重点</div>
                  <div
                    style={{
                      fontSize:
                        line.emphasis.length > 12
                          ? 26
                          : line.emphasis.length > 9
                            ? 31
                            : line.emphasis.length > 6
                              ? 36
                              : 43,
                      fontWeight: 900,
                      lineHeight: 1.23,
                      margin: '15px 0',
                      textDecoration: 'underline',
                      textDecorationColor: '#efb845',
                      textUnderlineOffset: 7,
                    }}
                  >
                    {line.emphasis || '新闻解读'}
                  </div>
                  <div style={{ fontSize: 20, color: muted, lineHeight: 1.42, marginTop: 24 }}>{line.note}</div>
                </div>
                {image && line.pointer && (
                  <svg style={{ position: 'absolute', inset: 0, width: 907, height: 487 }} viewBox="0 0 907 487">
                    <defs>
                      <marker
                        id="tip"
                        viewBox="0 0 10 10"
                        refX="9"
                        refY="5"
                        markerWidth="5"
                        markerHeight="5"
                        orient="auto"
                      >
                        <path d="M0 0L10 5L0 10Z" fill={red} />
                      </marker>
                    </defs>
                    <path
                      d={`M255 185 Q282 ${arrowY - 2} ${arrowX - 15} ${arrowY}`}
                      stroke={red}
                      strokeWidth="4"
                      pathLength="1"
                      strokeDasharray="1"
                      strokeDashoffset={1 - appear}
                      fill="none"
                      markerEnd="url(#tip)"
                    />
                    <circle
                      cx={arrowX}
                      cy={arrowY}
                      r={14 + 2 * Math.sin(frame * 0.2)}
                      fill="#ee782133"
                      stroke={red}
                      strokeWidth="3"
                    />
                  </svg>
                )}
              </>
            )}
          </div>
          <div
            style={{
              position: 'absolute',
              top: 590,
              left: 55,
              width: 1170,
              height: 88,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              textAlign: 'center',
              fontSize: 34,
              lineHeight: 1.25,
              overflowWrap: 'anywhere',
            }}
          >
            {sub}
          </div>
          <div
            style={{
              position: 'absolute',
              top: 690,
              left: 48,
              width: 1184,
              background: '#d8dcd1',
              height: 5,
              borderRadius: 3,
            }}
          >
            <div style={{ width: (100 * (frame + 1)) / total + '%', background: teal, height: 5 }} />
          </div>
        </div>
      )}
    </AbsoluteFill>
  )
}
