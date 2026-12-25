import test from 'node:test'
import assert from 'node:assert/strict'
import { topicUrl, topReplies, blankTopic, composeForum } from '../src/lib/workspace/forum.ts'
import { projectSchema } from '../src/lib/workspace/schema.ts'
test('canonical links never leave linux.do', () => {
  for (const suffix of ['topic/123/4?x=1', '123/4', '-/123', '123#abc'])
    assert.equal(topicUrl('https://linux.do/t/' + suffix), 'https://linux.do/t/123')
  for (const link of ['https://linux.do.evil/t/123', 'https://linux.do/top', 'file:///tmp'])
    assert.throws(() => topicUrl(link))
})
test('choose visible replies by likes then floor', () => {
  const rows = [40, 6, 10, 10, 20].map((likes, i) => ({ likes, floor: i + 1, text: i === 4 ? '' : 'reply' }))
  assert.deepEqual(
    topReplies(rows).map((x) => x.floor),
    [3, 4],
  )
})
test('daily template requires actual screenshots and distinct topics', () => {
  const topic = blankTopic()
  topic.url = 'https://linux.do/t/321'
  topic.title = '主题'
  const p = { forumTopics: [topic], assets: [], seriesName: 'linux.do每日热帖', dateLabel: '2026.12.25' }
  assert.throws(() => composeForum(p), /截图/)
  topic.shots.forEach((s, i) => {
    s.text = '文字'
    s.assetId = 'img' + i
    p.assets.push({ id: s.assetId, kind: 'image' })
  })
  const show = composeForum(p)
  assert.deepEqual(
    show.blocks.map((b) => b.kicker),
    ['今日速览', '主楼', '热评 1', '热评 2', '话题回顾'],
  )
  assert.ok(show.packaging.description.includes(topic.url))
  assert.ok(projectSchema.shape.blocks.safeParse(show.blocks).success)
  assert.throws(() => composeForum({ ...p, forumTopics: [topic, topic] }), /一次/)
})

import { forumDurationHint, validateForumVoices } from '../src/lib/workspace/forum.ts'
import { computeTimeline } from '../src/lib/workspace/schema.ts'
test('only CAB Voice narrators can be used in the daily workflow', () => {
  const p = { workflow: 'linux-daily', voiceConfig: { primaryVoice: 'qwen:yuzu' }, blocks: [{ voice: '' }] }
  assert.doesNotThrow(() => validateForumVoices(p))
  for (const id of ['mac:Tingting', 'off', 'qwen:'])
    assert.throws(() => validateForumVoices({ ...p, blocks: [{ voice: id }] }), /CAB Voice/)
  assert.doesNotThrow(() =>
    validateForumVoices({ ...p, workflow: 'ai-news', blocks: [{ voice: 'mac:Tingting' }] }),
  )
})
test('duration target uses inclusive boundaries and gives actionable advice', () => {
  for (const sec of [120, 150, 180]) assert.equal(forumDurationHint(sec), '')
  assert.match(forumDurationHint(119.96), /补充/)
  assert.match(forumDurationHint(180.03), /精简/)
})
test('long excerpts yield a 2–3 minute script while preserving the full sources', () => {
  const assets = []
  const topics = Array.from({ length: 3 }, (_, i) => {
    const t = blankTopic()
    t.title = '第' + i + '个开发问题'
    t.url = 'https://linux.do/t/' + (123 + i)
    t.shots.forEach((s, j) => {
      s.assetId = 'img' + i + j
      assets.push({ id: s.assetId, kind: 'image' })
      s.text = '具体讨论这个问题。'.repeat(16)
    })
    return t
  })
  const p = composeForum({
    forumTopics: topics,
    assets,
    voiceConfig: { primaryVoice: 'qwen:yuzu', defaultTempo: 1.04 },
    seriesName: 'linux.do每日热帖',
    dateLabel: '2026.12.25',
  })
  assert.equal(forumDurationHint(computeTimeline(p).totalSec), '')
  assert.ok(p.blocks[1].text.endsWith('。'))
  assert.equal(topics[0].shots[0].text.length, 144)
})

import { forumCue, forumImageFrame } from '../src/lib/workspace/forum-visual.ts'
test('insert timing follows speech fractions, honors custom ordering and keeps opening context', () => {
  const first = { assetId: '1', label: '图鉴' }
  const second = { assetId: '2', label: '表格' }
  assert.equal(forumCue([], 0.5), null)
  assert.equal(forumCue([first, second], 0.1), null)
  assert.equal(forumCue([first, second], 0.3).image, first)
  assert.equal(forumCue([first, second], 0.99).image, second)
  assert.equal(
    forumCue(
      [
        { ...first, at: 0.8 },
        { ...second, at: 0.3 },
      ],
      0.81,
    ).image.assetId,
    '1',
  )
})
test('tall screenshots retain readable width and clamp zoom to real edges', () => {
  const tall = forumImageFrame(1920, 8878, 1320, 740, { zoom: 1 })
  assert.equal(tall.w, 1320)
  assert.equal(tall.top, 0)
  const close = forumImageFrame(1920, 8878, 1320, 740, { x: 1, y: 1, zoom: 2 })
  assert.equal(close.top, close.h - 740)
  assert.equal(close.left, close.w - 1320)
})

import { shortlist, selectForumTopics } from '../src/lib/workspace/forum-selection.ts'
test('daily selection skips giveaways, keeps distinct topics, promotes discussions over rank', async () => {
  const pool = [
    '周五抽个 Premium 名额',
    '今天吃什么',
    '有人用过这个吗',
    'Rust 桌面工具开源',
    '反复踩坑，训练数据到底哪里错了',
    '开源抽奖',
  ].map((title, i) => ({ title, url: 'https://linux.do/t/' + (i + 1), tags: '' }))
  const rows = shortlist([...pool, pool[3], { title: '今天很热闹', url: 'x', tags: '福利羊毛' }])
  assert.equal(rows.length, 4)
  const candidates = rows.map((c) => ({
    ...c,
    hasImage: false,
    body: '',
    replies: c.title.startsWith('有人') ? ['不同意你的测试结论'] : ['感谢分享'],
  }))
  const local = await selectForumTopics(candidates, async () => {
    throw new Error('offline')
  })
  assert.equal(local.length, 3)
  assert.ok(local.every((c) => c.reason.includes('本地初筛')))
  assert.ok(local.some((c) => c.url === pool[3].url))
  assert.ok(local.some((c) => c.url === pool[2].url))
  assert.ok(!local.some((c) => c.url === pool[1].url))
})
test('judge can return fewer topics, may not inject links, repeat candidates, or force filler', async () => {
  const candidates = [
    {
      title: '训练复查',
      body: '验证集错误',
      url: 'https://linux.do/t/1',
      tags: '技术',
      replies: ['应该交叉检查'],
      hasImage: true,
    },
  ]
  const pick = { id: 1, kind: '硬核技术', reason: '用验证集复现问题' }
  const result = await selectForumTopics(candidates, async (input) => {
    const payload = JSON.parse(input)
    assert.equal(payload[0].replies[0], '应该交叉检查')
    assert.equal(payload[0].url, undefined)
    return { picks: [pick, pick, { ...pick, id: 99 }] }
  })
  assert.deepEqual(result, [{ url: candidates[0].url, reason: 'AI · 硬核技术 · 用验证集复现问题' }])
  assert.deepEqual(await selectForumTopics(candidates, async () => ({ picks: [] })), [])
})
