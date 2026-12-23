export const families = { remotion: 'Remotion', muse: 'Muse' }
export const workflows = {
  news: { name: '资讯播报', family: 'remotion', route: '/news', description: '整理新闻、标记截图，按段编排解说。' },
  studio: {
    name: '图文成片',
    family: 'remotion',
    route: '/studio',
    description: '用照片和分镜讲故事，调整运镜与配乐。',
  },
  muse: { name: '套图转视频', family: 'muse', route: '/muse', description: '选择 CAB 套图，交给 Muse 生成视频片段。' },
} as const
export const styles = [
  { id: 'brief', workflow: 'news', name: '橘子早报', detail: '暖色演播室 · 橘猫主持 · 重点标注' },
  { id: 'signal', workflow: 'news', name: '数据夜报', detail: '深色科技 · 全屏图表 · 大字重点' },
  { id: 'story', workflow: 'studio', name: '电影叙事', detail: '衬线标题 · 缓慢推镜 · 柔和叠化' },
  { id: 'album', workflow: 'studio', name: '写真画册', detail: '白边相纸 · 摄影题注 · 快速切换' },
  { id: 'clips', workflow: 'muse', name: '分镜微动', detail: '单镜头生成 · 多段拼接 · CAB 数据源' },
] as const
