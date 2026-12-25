/**
 * Directory of every workflow the workbench actually offers.
 *
 * The workspace pipeline (ai-hack / ai-news / ai-dialogue) is the main line:
 * its entry is the home page (`/`), where a project is created and then
 * edited at `/projects/[id]`. Its detailed blueprint (AI script prompt,
 * allowed blocks, themes) lives in `workspace/blueprints.ts` WORKFLOWS —
 * names/descriptions here must stay in sync with it (a unit test checks).
 * news / studio / muse are the auxiliary pipelines with their own routes.
 *
 * `styles` are visual variants *within* the auxiliary workflows; workspace
 * workflows have themes instead of styles, so they have no style entries.
 */
export const families = { remotion: 'Remotion', muse: 'Muse' } as const

export type Pipeline = 'workspace' | 'news' | 'studio' | 'muse'

export const workflows = {
  'ai-hack': {
    name: 'AI 骚操作实战',
    family: 'remotion',
    pipeline: 'workspace',
    route: '/',
    description: '专为 AI 工具玩法、Agent 自动化、提示词黑科技设计。支持录屏倍速、终端打字机、截图聚光灯和情绪配音。',
  },
  'ai-news': {
    name: 'AI 热点快报',
    family: 'remotion',
    pipeline: 'workspace',
    route: '/',
    description: '升级版 AI 资讯演播室。针对每天 1~3 条硬核 AI 动态，支持聚光灯局部标注、动态柱状图与横竖屏双出。',
  },
  'ai-dialogue': {
    name: 'AI 双人吐槽对谈',
    family: 'remotion',
    pipeline: 'workspace',
    route: '/',
    description: '充分发挥 CAB Voice 多角色音色与情感优势。一人抛硬核玩法，一人替观众灵魂拷问，穿插截图与代码实锤。',
  },
  'linux-daily': {
    name: 'linux.do每日热帖', family: 'remotion', pipeline: 'workspace', route: '/',
    description: '从 LINUX DO 日榜或指定链接采集主楼和热评截图，核对摘录后自动编排每日视频。',
  },
  news: {
    name: '资讯播报',
    family: 'remotion',
    pipeline: 'news',
    route: '/news',
    description: '整理新闻、标记截图，按段编排解说。',
  },
  studio: {
    name: '图文成片',
    family: 'remotion',
    pipeline: 'studio',
    route: '/studio',
    description: '用照片和分镜讲故事，调整运镜与配乐。',
  },
  muse: {
    name: '套图转视频',
    family: 'muse',
    pipeline: 'muse',
    route: '/muse',
    description: '选择 CAB 套图，交给 Muse 生成视频片段。',
  },
} as const

export type WorkflowKey = keyof typeof workflows

/** Workspace workflow ids, in home-page order. Matches `WorkflowId` in workspace/schema. */
export const workspaceWorkflowIds = ['ai-hack', 'ai-news', 'ai-dialogue', 'linux-daily'] as const

export const styles = [
  { id: 'brief', workflow: 'news', name: '橘子早报', detail: '暖色演播室 · 橘猫主持 · 重点标注' },
  { id: 'signal', workflow: 'news', name: '数据夜报', detail: '深色科技 · 全屏图表 · 大字重点' },
  { id: 'story', workflow: 'studio', name: '电影叙事', detail: '衬线标题 · 缓慢推镜 · 柔和叠化' },
  { id: 'album', workflow: 'studio', name: '写真画册', detail: '白边相纸 · 摄影题注 · 快速切换' },
  { id: 'clips', workflow: 'muse', name: '分镜微动', detail: '单镜头生成 · 多段拼接 · CAB 数据源' },
] as const
