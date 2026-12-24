import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildCaptionSegments,
  captionWeight,
  splitCaptionChunks,
  splitCaptionLine,
  spokenCaptionWeights,
  weightedCaptionIndex,
  weightedCaptionSpans,
} from '../src/lib/shared/captions.ts'

test('captionWeight counts spoken characters only', () => {
  assert.equal(captionWeight('你好，世界。'), 4)
  assert.equal(captionWeight('hello world'), 10)
  assert.equal(captionWeight('，。'), 1) // never zero
  assert.equal(captionWeight(''), 1)
})

test('weightedCaptionSpans splits by character weight, not evenly', () => {
  const spans = weightedCaptionSpans(['短', '这是一个长得多的句子'])
  assert.equal(spans[0].startFrac, 0)
  assert.ok(spans[0].endFrac < 0.2)
  assert.equal(spans[1].startFrac, spans[0].endFrac)
  assert.equal(spans[1].endFrac, 1)
  assert.deepEqual(weightedCaptionSpans([]), [])
})

test('weightedCaptionIndex follows weighted progress', () => {
  const chunks = ['一二三四五六七八九十', '短']
  assert.equal(weightedCaptionIndex(chunks, 0), 0)
  assert.equal(weightedCaptionIndex(chunks, 0.85), 0) // long chunk still active
  assert.equal(weightedCaptionIndex(chunks, 0.95), 1)
  assert.equal(weightedCaptionIndex(chunks, 1), 1)
  assert.equal(weightedCaptionIndex([], 0.5), 0)
})

test('spokenCaptionWeights uses expanded spoken text when clauses line up', () => {
  const weights = spokenCaptionWeights(['共1113块积木，', '拼成手册'], '共一千一百一十三块积木，拼成手册')
  assert.deepEqual(weights, [11, 4])
  // No spoken text / mismatched structure falls back to display weights.
  assert.deepEqual(spokenCaptionWeights(['你好', '世界']), [2, 2])
  assert.deepEqual(spokenCaptionWeights(['你好'], ''), [2])
})

test('splitCaptionLine breaks after clause punctuation within the width', () => {
  assert.deepEqual(
    splitCaptionLine('这是一句比较长的口播文本，需要在合适的位置断开显示，不然字幕会超出画面宽度范围哦。', 28, '，。？！；'),
    ['这是一句比较长的口播文本，需要在合适的位置断开显示，', '不然字幕会超出画面宽度范围哦。'],
  )
  assert.deepEqual(splitCaptionLine('短句。', 17, '，。！？'), ['短句。'])
  assert.deepEqual(splitCaptionLine('   ', 17, '，。！？'), [])
  for (const chunk of splitCaptionLine('没有标点的很长很长很长很长很长很长很长很长文本继续继续继续', 17, '，。！？')) {
    assert.ok(chunk.length <= 17)
  }
})

test('splitCaptionChunks keeps numbers and decimals intact', () => {
  assert.deepEqual(
    splitCaptionChunks('今天我们来聊一个非常有意思的话题，就是人工智能到底能不能取代程序员写代码这件事。'),
    ['今天我们来聊一个非常有意思的话题，', '就是人工智能到底能不能取代程序员写代码这件事。'],
  )
  const chunks = splitCaptionChunks('参数量达到了0.6B，准确率提升了百分之十二点五，效果非常明显。')
  assert.ok(chunks.some((c) => c.includes('0.6B')))
  assert.equal(chunks.join(''), '参数量达到了0.6B，准确率提升了百分之十二点五，效果非常明显。')
  assert.deepEqual(splitCaptionChunks(''), [])
  assert.deepEqual(splitCaptionChunks('短句'), ['短句'])
})

test('buildCaptionSegments covers the full duration in order', () => {
  const segments = buildCaptionSegments('第一句话说完了。第二句话接着说，内容更长一些。', 4, null)
  assert.ok(segments.length >= 2)
  assert.equal(segments[0].startMs, 0)
  assert.equal(segments[segments.length - 1].endMs, 4000)
  for (let i = 1; i < segments.length; i++) {
    assert.ok(segments[i].startMs >= segments[i - 1].startMs)
    assert.ok(segments[i].endMs > segments[i].startMs)
  }
  assert.deepEqual(buildCaptionSegments('', 4, null), [])
  assert.deepEqual(buildCaptionSegments('只有一句', 2, null), [
    { text: '只有一句', startMs: 0, endMs: 2000 },
  ])
})

test('buildCaptionSegments snaps boundaries to acoustic valleys', () => {
  // 4s of loud audio with a silent valley at 2.0s; two equal chunks should
  // split near the valley rather than at the proportional midpoint offset.
  const envDb = new Float32Array(400).fill(-20)
  for (let i = 195; i < 205; i++) envDb[i] = -60
  const segments = buildCaptionSegments('第一部分内容说完了，第二部分内容接着说。', 4, {
    envDb,
    durationMs: 4000,
  })
  assert.equal(segments.length, 2)
  assert.ok(Math.abs(segments[0].endMs - 2000) <= 100, `boundary at ${segments[0].endMs}`)
})
