import { AbsoluteFill, Html5Audio, Img, Sequence, staticFile, useCurrentFrame } from 'remotion'
import { Coast } from './coast'
import { fps, timeline, type MovieProps } from './model'
import { weightedCaptionIndex } from '../shared/captions'

export function Movie(props: MovieProps) {
  const frame = useCurrentFrame()
  const { shots, total } = timeline(props)
  const { project, images } = props
  const story = project.template === 'story'
  const fade = story ? 12 : 6
  return (
    <AbsoluteFill style={{ background: '#10131e', color: 'white', fontFamily: '"PingFang SC", sans-serif' }}>
      {project.music && (
        <Html5Audio
          loop
          src={staticFile('coast.m4a')}
          volume={Math.min(1, (total - frame) / fps) * (project.voice === 'off' ? 0.65 : 0.28)}
        />
      )}
      {shots.map(({ scene, start, frames, sound }, i) => {
        const local = frame - start
        const t = Math.max(0, Math.min(1, local / frames))
        const scale =
          scene.motion === 'push'
            ? 1 + t * 0.14
            : scene.motion === 'pull'
              ? 1.14 - t * 0.14
              : scene.motion === 'pan'
                ? 1.2
                : 1
        const shift = scene.motion === 'pan' ? 8 - 16 * t : 0
        const src = scene.image.startsWith('data:') ? scene.image : images[scene.image]
        const chunks =
          scene.text
            .trim()
            .replace(/\s+/g, ' ')
            .match(/.{1,17}(?:[，。！？]|$)|.{1,17}/gu) ?? []
        const progress = sound ? (local - 5) / (fps * sound.duration) : t
        const caption = chunks[weightedCaptionIndex(chunks, progress)]
        return (
          <Sequence key={i} from={start} durationInFrames={frames + fade}>
            <AbsoluteFill
              style={{ opacity: i === 0 ? 1 : Math.max(0, Math.min(1, local / fade)), background: '#13141a' }}
            >
              <AbsoluteFill
                style={{
                  inset: story ? 0 : '5% 6% 23%',
                  width: story ? '100%' : '88%',
                  height: story ? '100%' : '72%',
                  border: story ? 0 : '16px solid #fffdf4',
                  overflow: 'hidden',
                  transform: `rotate(${story ? 0 : i % 2 ? 1.4 : -1.4}deg)`,
                }}
              >
                <AbsoluteFill style={{ transform: `translateX(${shift}%) scale(${scale})` }}>
                  {src ? (
                    <Img
                      src={src.startsWith('/') ? staticFile(src.slice(1)) : src}
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : (
                    <Coast image={scene.image} frame={local} />
                  )}
                </AbsoluteFill>
              </AbsoluteFill>
              <AbsoluteFill style={{ background: 'linear-gradient(#0d11234d,transparent 45%,#071024aa)' }} />
              {sound && (
                <Sequence from={5}>
                  <Html5Audio src={sound.src.startsWith('/') ? staticFile(sound.src.slice(1)) : sound.src} />
                </Sequence>
              )}
              <div
                style={{ position: 'absolute', top: '9%', left: '8%', fontSize: 20, letterSpacing: 5, fontWeight: 600 }}
              >
                {String(i + 1).padStart(2, '0')}　/　{String(shots.length).padStart(2, '0')}
              </div>
              <div
                style={{
                  position: 'absolute',
                  top: story ? '16%' : undefined,
                  bottom: story ? undefined : '16%',
                  left: '8%',
                  width: '84%',
                  fontSize: story
                    ? project.title.length > 12
                      ? 34
                      : 60
                    : Math.min(38, Math.floor(535 / project.title.length)),
                  overflowWrap: 'anywhere',
                  letterSpacing: story ? 8 : 3,
                  fontWeight: story ? 600 : 800,
                  fontFamily: story ? '"Songti SC",serif' : 'inherit',
                  lineHeight: 1.25,
                  transform: `translateY(${20 * (1 - Math.min(1, t * 4))}px)`,
                  textShadow: '0 3px 14px #1115',
                }}
              >
                {project.title}
                <div style={{ marginTop: 22, height: 4, width: 96, background: story ? '#ffdfa6' : 'white' }} />
              </div>
              <div
                style={{
                  position: 'absolute',
                  bottom: story ? '12%' : '5%',
                  left: '6%',
                  width: '88%',
                  textAlign: 'center',
                  fontSize: 34,
                  fontWeight: 600,
                  textShadow: '0 2px 9px #08132b',
                  opacity: Math.min(1, (frames - local) / 5),
                  overflowWrap: 'anywhere',
                }}
              >
                {caption}
              </div>
            </AbsoluteFill>
          </Sequence>
        )
      })}
      <AbsoluteFill style={{ background: '#10131e', opacity: Math.max(0, 1 - (total - frame) / 12) }} />
    </AbsoluteFill>
  )
}
