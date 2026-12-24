import { z } from 'zod'
// Explicit `.ts` extensions: loaded directly by Node render scripts/tests
// under --experimental-strip-types (no extensionless resolution there).
import { buildSequentialTimeline } from '../shared/timeline.ts'
import { speechLineKey } from '../shared/signature.ts'

export const fps = 24
export const sceneSchema = z.object({
  image: z.union([
    z
      .string()
      .max(2200000)
      .regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/),
    z.uuid(),
    z.enum(['dawn', 'day', 'night']),
  ]),
  text: z.string().trim().max(80),
  motion: z.enum(['push', 'pull', 'pan', 'still']),
  seconds: z.number().min(2).max(15),
})
export const projectSchema = z.object({
  title: z.string().trim().min(1).max(24),
  template: z.enum(['story', 'album']),
  voice: z.union([z.enum(['Tingting', 'Meijia', 'off']), z.string().regex(/^qwen:[\w-]{1,96}$/)]),
  rate: z.number().int().min(130).max(240),
  music: z.boolean(),
  vertical: z.boolean(),
  scenes: z.array(sceneSchema).min(1).max(12),
})
export type Scene = z.infer<typeof sceneSchema>
export type Project = z.infer<typeof projectSchema>
export type Sound = { src: string; duration: number }
export type MovieProps = { project: Project; images: Record<string, string>; sounds: Record<string, Sound> }
export const soundKey = (p: Project, s: Pick<Scene, 'text'>) => speechLineKey(p.voice, p.rate, s.text)
/** Silent tail kept after narration ends, seconds. Scene duration is max(user seconds, audio + tail). */
export const AUDIO_TAIL_SEC = 0.32

export type TimelineOptions = {
  audioTailSec?: number
}

export function timeline({ project, sounds }: MovieProps, options: TimelineOptions = {}) {
  const audioTailSec = options.audioTailSec ?? AUDIO_TAIL_SEC
  const measured = project.scenes.map((scene) => {
    const sound = sounds[soundKey(project, scene)]
    const frames = Math.ceil(Math.max(scene.seconds, sound ? sound.duration + audioTailSec : 0) * fps)
    return { scene, sound, frames }
  })
  // Duration formula above is studio-specific; accumulation is shared.
  const laid = buildSequentialTimeline(measured, (s) => s.frames)
  const shots = laid.entries.map((entry) => ({ ...entry.item, start: entry.startFrame }))
  return {
    shots,
    total: laid.totalFrames,
    width: project.vertical ? 720 : 1280,
    height: project.vertical ? 1280 : 720,
  }
}
export const demo: Project = {
  title: '海风来信',
  template: 'story',
  voice: 'Tingting',
  rate: 175,
  music: true,
  vertical: true,
  scenes: [
    { image: 'dawn', text: '清晨，海风替我寄来一封信。', motion: 'push', seconds: 4 },
    { image: 'day', text: '我沿着海岸，追上那片白帆。', motion: 'pan', seconds: 4 },
    { image: 'night', text: '直到月亮升起，灯塔亮了起来。', motion: 'pull', seconds: 4 },
  ],
}
