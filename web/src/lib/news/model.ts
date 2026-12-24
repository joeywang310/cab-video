import { z } from 'zod'
// Explicit `.ts` extensions: loaded directly by Node render scripts/tests
// under --experimental-strip-types (no extensionless resolution there).
import { buildSequentialTimeline } from '../shared/timeline.ts'
import { speechLineKey } from '../shared/signature.ts'

export const fps = 24
export const lineSchema = z.object({
  text: z.string().trim().max(100),
  emphasis: z.string().max(18),
  note: z.string().max(36),
  mood: z.enum(['calm', 'happy', 'wow', 'think']),
  image: z.number().int().min(0).max(3),
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  pointer: z.boolean(),
})
export const itemSchema = z.object({
  title: z.string().max(36),
  source: z.string().max(50),
  url: z.string().max(1000),
  material: z.string().max(9000),
  images: z
    .array(
      z
        .string()
        .max(2600000)
        .regex(/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/),
    )
    .max(4),
  /**
   * Natural pixel size per image, parallel to `images`. Filled in by the
   * render script when data URLs are staged to files (preview parses the
   * data URL directly); needed to map arrow pointers through the
   * `objectFit: contain` letterbox.
   */
  imageSizes: z
    .array(z.object({ width: z.number().positive(), height: z.number().positive() }).nullable())
    .max(4)
    .optional(),
  lines: z.array(lineSchema).min(1).max(16),
})
export const showSchema = z.object({
  style: z.enum(['brief', 'signal']).default('brief'),
  name: z.string().max(18),
  date: z.string().max(16),
  intro: z.string().max(100),
  outro: z.string().max(100),
  music: z.boolean(),
  voice: z.union([z.enum(['Tingting', 'Meijia', 'off']), z.string().regex(/^qwen:[\w-]{1,96}$/)]),
  rate: z.number().int().min(130).max(240),
  items: z.array(itemSchema).min(1).max(15),
})
export type Show = z.infer<typeof showSchema>
export type Item = Show['items'][number]
export type Line = Item['lines'][number]
export type Speech = Record<string, { src: string; duration: number }>
export type Props = { show: Show; speech: Speech }
export const blankLine: Line = {
  text: '',
  emphasis: '',
  note: '',
  mood: 'calm',
  image: 0,
  x: 48,
  y: 40,
  pointer: false,
}
export const blankItem: Item = { title: '', source: '', url: '', material: '', images: [], lines: [blankLine] }
export function keyFor(show: Show, text: string) {
  return speechLineKey(show.voice, show.rate, text)
}
/** Silent tail after a narration line, seconds (scaled down for short lines). */
export const LINE_TAIL_SEC = 0.32
/** Silent tail after title/intro/outro parts, seconds (scaled down for short text). */
export const TITLE_TAIL_SEC = 0.55

export type SequenceOptions = {
  lineTailSec?: number
  titleTailSec?: number
}

/** Padding scales with content length so short parts don't drag dead air. */
function scaledTail(baseSec: number, text: string): number {
  const lengthFactor = 0.55 + 0.45 * Math.min(1, text.trim().length / 36)
  return baseSec * lengthFactor
}

export function sequence(show: Show, speech: Speech = {}, options: SequenceOptions = {}) {
  const lineTailSec = options.lineTailSec ?? LINE_TAIL_SEC
  const titleTailSec = options.titleTailSec ?? TITLE_TAIL_SEC
  function part(item: number, line: number, text: string) {
    const sound = show.voice === 'off' ? undefined : speech[keyFor(show, text)]
    const tailSec = scaledTail(line === -1 ? titleTailSec : lineTailSec, text)
    const frames = Math.ceil(
      fps * ((sound?.duration ?? Math.max(1.7, (text.trim().length * 44) / show.rate)) + tailSec),
    )
    return { item, line, text, frames, sound }
  }
  const measured = [
    ...(show.intro.trim() ? [part(-1, -1, show.intro)] : []),
    ...show.items.flatMap((item, i) => [
      part(i, -1, item.title),
      ...item.lines.map((line, j) => part(i, j, line.text)),
    ]),
    ...(show.outro.trim() ? [part(show.items.length, -1, show.outro)] : []),
  ]
  // Duration formula above is news-specific; accumulation is shared.
  const laid = buildSequentialTimeline(measured, (p) => p.frames)
  const parts = laid.entries.map((entry) => ({ ...entry.item, start: entry.startFrame }))
  return { parts, total: laid.totalFrames }
}
export function check(show: Show) {
  if (!show.name.trim()) return '请填写节目名称'
  for (const [i, item] of show.items.entries()) {
    if (!item.title.trim() || item.lines.some((l) => !l.text.trim()))
      return '请补齐第 ' + (i + 1) + ' 条新闻的标题和口播'
    if (item.images.length && item.lines.some((l) => !item.images[l.image]))
      return '请重新选择第 ' + (i + 1) + ' 条新闻的配图'
  }
  return ''
}
export const demo: Show = {
  style: 'brief',
  name: '灵感早报',
  date: '2026.12.21',
  music: true,
  voice: 'Tingting',
  rate: 188,
  intro: '欢迎收听灵感早报。今天看两个有趣的人工智能实验。',
  outro: '这两项实验，你想试试哪一个？我们下期见。',
  items: [
    {
      title: '用积木拼一只鸭，先写一本书',
      source: '@victormustar · X',
      url: 'https://x.com/victormustar/status/2103110908444631120',
      material: '作者称，模型设计了一只由 1113 块积木组成的鸭子，输出 141 页、237 步拼装手册。',
      images: [],
      lines: [
        {
          ...blankLine,
          text: '在这条分享里，作者让模型设计一只真的能拼出来的积木鸭。',
          emphasis: '从图纸到零件',
          note: '设计目标是可以实际拼装',
          mood: 'think',
        },
        {
          ...blankLine,
          text: '按作者给出的清单，整只鸭子需要一千一百一十三块积木。',
          emphasis: '1,113 块',
          note: '作者公布的零件总数',
          mood: 'wow',
        },
        {
          ...blankLine,
          text: '模型还把拼装过程拆成两百三十七步，排成了一百四十一页的手册。',
          emphasis: '141 页',
          note: '把拼装拆成 237 个步骤',
          mood: 'happy',
        },
      ],
    },
    {
      title: '五个模型，谁造的桥更能扛？',
      source: '@rpnickson · X',
      url: 'https://x.com/rpnickson/status/2104234974350111108',
      material:
        '五个模型参加 3D 打印桥梁承重挑战，耗材上限 500 克。作者称，冠军用料 441 克，估计承重 130 磅，约 59 公斤。',
      images: [],
      lines: [
        {
          ...blankLine,
          text: '另一组实验里，五个模型分别设计桥梁，再用三维打印机做出来。',
          emphasis: '5 个模型',
          note: '同一道桥梁设计题',
        },
        {
          ...blankLine,
          text: '每座桥最多用五百克材料。冠军方案只用了四百四十一克。',
          emphasis: '441 克',
          note: '比上限少了 59 克',
          mood: 'think',
        },
        {
          ...blankLine,
          text: '据主办方估算，这座桥扛住了约五十九公斤。',
          emphasis: '约 59 公斤',
          note: '主办方估算约 130 磅',
          mood: 'wow',
        },
      ],
    },
  ],
}
