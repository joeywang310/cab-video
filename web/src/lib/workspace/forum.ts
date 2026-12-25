import { computeTimeline, FPS, blockSchema, resolveBlockVoice, forumTopicSchema, type ForumTopic, type VideoProject } from './schema.ts'

export const dailyUrl = 'https://linux.do/top?period=daily'

export function topicUrl(input: string) {
  const match = input.trim().match(/^https:\/\/linux\.do\/t\/(?:[^/?#]+\/)?(\d+)(?:\/\d+)?\/?(?:[?#].*)?$/)
  // Discourse also accepts /t/123/4 (topic and floor).
  const numeric = input.trim().match(/^https:\/\/linux\.do\/t\/(\d+)(?:\/\d+)?\/?(?:[?#].*)?$/)
  const id = numeric?.[1] || match?.[1]
  if (!id) throw new Error('请填写 https://linux.do/t/ 开头的帖子链接')
  return 'https://linux.do/t/' + id
}

export function blankTopic(): ForumTopic {
  return forumTopicSchema.parse({ shots: [{ floor: 1 }, {}, {}] })
}

export function topReplies<T extends { floor: number; likes: number; text: string }>(rows: T[]) {
  return rows
    .filter((r) => r.floor > 1 && r.text.trim())
    .sort((a, b) => b.likes - a.likes || a.floor - b.floor)
    .slice(0, 2)
}

export const forumTargetSeconds = 150

export function forumDurationHint(seconds: number) {
  if (seconds >= 120 && seconds <= 180) return ''
  const amount = Math.ceil((Math.abs(seconds - forumTargetSeconds) * 4.6) / 10) * 10
  return seconds < 120
    ? '内容偏短，建议多讲一个具体例子或增加热帖，补充约 ' + amount + ' 字后重新配音。'
    : '内容偏长，建议精简约 ' + amount + ' 字，优先删除重复的背景介绍后重新配音。'
}

export function validateForumVoices(project: VideoProject) {
  if (project.workflow !== 'linux-daily') return
  if (
    !project.voiceConfig.primaryVoice.startsWith('qwen:') ||
    project.blocks.some((block) => !/^qwen:[\w-]+$/.test(resolveBlockVoice(project, block)))
  ) {
    throw new Error('每日热帖请使用 CAB Voice 本地人物音色。请在配音台选择可用人物后重新合成。')
  }
}

// Keep complete sentences. The source remains intact in forumTopics for editing.
function fitExcerpts(topics: ForumTopic[], fixedLength: number, tempo: number) {
  const items = topics.flatMap((t) =>
    t.shots.map((shot, index) => ({
      text: shot.text.trim(),
      weight: index === 0 ? 1.5 : 1,
    })),
  )
  let budget = Math.round((forumTargetSeconds - (items.length + 2) * 0.4) * 4.6 * tempo) - fixedLength
  let pending = [...items]
  while (pending.length) {
    const units = pending.reduce((total, item) => total + item.weight, 0)
    const remaining = pending.filter((item) => item.text.length > (budget * item.weight) / units)
    if (pending.length === remaining.length) break
    for (const item of pending) if (!remaining.includes(item)) budget -= item.text.length
    pending = remaining
  }
  const units = pending.reduce((total, item) => total + item.weight, 0)
  for (const item of pending) {
    const limit = Math.round((budget * item.weight) / units)
    const ends = [...item.text.matchAll(/[。！？；]/g)].map((m) => m.index + 1)
    const end = ends.filter((n) => n >= limit * 0.65 && n <= limit * 1.1).at(-1)
    if (end) item.text = item.text.slice(0, end)
  }
  return items.map((item) => item.text)
}

export function composeForum(project: VideoProject): VideoProject {
  const topics = project.forumTopics ?? []
  if (!topics.length) throw new Error('请先添加帖子')
  const links = topics.map((t) => topicUrl(t.url))
  if (new Set(links).size !== links.length) throw new Error('同一帖子只能入选一次')
  const titles = topics.map((t) => t.title.trim())
  const intro = '今天社区里有哪些讨论值得一看？一起看看这' + topics.length + '条热帖。'
  const outro = '哪条回复最有启发？原帖链接在简介里，欢迎一起讨论。'
  const prefixes = topics.flatMap((topic, i) =>
    topic.shots.map((_, j) =>
      j
        ? j === 1
          ? '有网友说，'
          : '另一条回复提到，'
        : '第' + (i + 1) + '帖，' + titles[i].replace(/[。！？]$/, '') + '。',
    ),
  )
  const tempo = project.voiceConfig?.defaultTempo ?? 1.04
  const excerpts = fitExcerpts(topics, intro.length + outro.length + prefixes.join('').length, tempo)
  const blocks = [
    blockSchema.parse({
      id: 'forum_open',
      type: 'hook',
      headline: '今日热帖',
      kicker: '今日速览',
      text: intro,
      minDurationSec: 4,
    }),
  ]
  topics.forEach((topic, i) => {
    if (!titles[i]) throw new Error('请填写第' + (i + 1) + '帖标题')
    topic.shots.forEach((shot, j) => {
      const label = j ? '热评 ' + j : '主楼'
      if (!shot.text.trim() || !project.assets.some((a) => a.kind === 'image' && a.id === shot.assetId))
        throw new Error('第' + (i + 1) + '帖的' + label + '需要截图和摘录')
      const index = blocks.length - 1
      blocks.push(
        blockSchema.parse({
          id: 'forum_' + i + '_' + j,
          type: 'spotlight',
          headline: titles[i],
          kicker: label,
          emphasis: '0' + (i + 1),
          note: [links[i].slice(8), shot.floor && '#' + shot.floor, shot.likes !== undefined && shot.likes + ' 赞']
            .filter(Boolean)
            .join('   ·   '),
          assetId: shot.assetId,
          forumVisuals: shot.forumVisuals,
          mediaFit: 'contain',
          minDurationSec: 4,
          text: (prefixes[index] + excerpts[index]).slice(0, 240),
          tempo,
        }),
      )
    })
  })
  blocks.push(
    blockSchema.parse({
      id: 'forum_end',
      type: 'outro',
      headline: '你怎么看？',
      kicker: '话题回顾',
      text: outro,
    }),
  )
  const sources = titles.map((t, i) => t + '\n' + links[i]).join('\n\n')
  return {
    ...project,
    blocks,
    theme: 'linux',
    source: {
      ...project.source,
      url: dailyUrl,
      rawText: topics
        .map((t, i) => titles[i] + '\n' + links[i] + '\n' + t.shots.map((s) => s.text).join('\n'))
        .join('\n\n'),
    },
    packaging: {
      ...project.packaging,
      coverTitle: titles[0].slice(0, 48),
      coverSubtitle: project.seriesName + ' · ' + project.dateLabel,
      coverBadge: '今日热帖',
      hashtags: ['#LinuxDo', '#每日热帖'],
      description: sources,
    },
  }
}

export function forumDescription(project: VideoProject) {
  const { entries } = computeTimeline(project)
  const chapters = entries
    .filter(({ block }) => block.type !== 'spotlight' || block.kicker === '主楼')
    .map(({ startFrame, block }) => {
      const sec = Math.floor(startFrame / FPS)
      const stamp = [Math.floor(sec / 60), sec % 60].map(n => String(n).padStart(2, '0')).join(':')
      return stamp + '  ' + (block.type === 'spotlight' ? block.headline.replace(/\n/g, '') : block.kicker)
    })
  return [
    project.seriesName + ' · ' + project.dateLabel,
    chapters.join('\n'),
    '原帖与讨论\n' + project.packaging.description,
    project.packaging.hashtags.join(' '),
  ].join('\n\n')
}
