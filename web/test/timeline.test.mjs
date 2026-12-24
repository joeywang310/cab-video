import assert from 'node:assert/strict'
import test from 'node:test'
import { buildSequentialTimeline } from '../src/lib/shared/timeline.ts'
import { computeTimeline, estimateSpeechSec, FPS } from '../src/lib/workspace/schema.ts'
import { sequence, demo as newsDemo, fps as newsFps } from '../src/lib/news/model.ts'
import { timeline, demo as studioDemo, soundKey } from '../src/lib/studio/model.ts'

test('buildSequentialTimeline lays entries end to end', () => {
  const { entries, totalFrames } = buildSequentialTimeline(['a', 'bb', 'ccc'], (s) => s.length * 10)
  assert.deepEqual(
    entries.map((e) => [e.item, e.index, e.startFrame, e.durationFrames]),
    [
      ['a', 0, 0, 10],
      ['bb', 1, 10, 20],
      ['ccc', 2, 30, 30],
    ],
  )
  assert.equal(totalFrames, 60)
  assert.deepEqual(buildSequentialTimeline([], () => 1), { entries: [], totalFrames: 0 })
})

const block = (overrides = {}) => ({
  id: 'blk_1',
  type: 'hook',
  text: '你好世界这是一个测试',
  spokenText: '',
  voice: '',
  mood: 'natural',
  strength: 0,
  tempo: 1.04,
  pauseMs: 240,
  seed: 42,
  minDurationSec: 2.4,
  ...overrides,
})
const project = (blocks, aspect = '16:9') => ({
  aspect,
  voiceConfig: { primaryVoice: 'qwen:peach', secondaryVoice: '', defaultTempo: 1.04 },
  blocks,
})
const voiced = (durationSec) => ({ audio: { file: 'a.wav', durationSec, captions: [] } })

test('computeTimeline: narration length drives scene duration', () => {
  // 3s audio + 0.24s pause + 4-frame offset = 3.373s -> 102 frames @30fps
  const tl = computeTimeline(project([block(voiced(3))]))
  assert.equal(tl.entries[0].durationFrames, 102)
  assert.equal(tl.entries[0].startFrame, 0)
  assert.equal(tl.entries[0].hasAudio, true)
  assert.equal(tl.totalFrames, 102)
  assert.equal(tl.totalSec, 102 / FPS)
  assert.deepEqual([tl.width, tl.height], [1920, 1080])
})

test('computeTimeline: dwell blocks keep full minimum, hooks scale down', () => {
  const dwell = computeTimeline(project([block({ type: 'stat-grid', ...voiced(1) })]))
  assert.equal(dwell.entries[0].durationFrames, 72) // 2.4s minimum in full
  const hook = computeTimeline(project([block(voiced(1))]))
  assert.equal(hook.entries[0].durationFrames, 41) // scaled minimum 1.35s, no dead tail
})

test('computeTimeline: entries accumulate and empty project floors at 30 frames', () => {
  const tl = computeTimeline(project([block(voiced(3)), block({ id: 'blk_2', ...voiced(3) })], '9:16'))
  assert.equal(tl.entries[1].startFrame, tl.entries[0].durationFrames)
  assert.equal(tl.totalFrames, tl.entries[0].durationFrames + tl.entries[1].durationFrames)
  assert.deepEqual([tl.width, tl.height], [1080, 1920])
  assert.equal(computeTimeline(project([])).totalFrames, 30)
})

test('computeTimeline: unvoiced blocks estimate from spoken text', () => {
  const tl = computeTimeline(project([block()]))
  assert.equal(tl.entries[0].hasAudio, false)
  assert.ok(tl.entries[0].durationFrames >= 24)
  assert.equal(estimateSpeechSec(''), 2.2)
  assert.ok(estimateSpeechSec('一二三四五六七八九十') > estimateSpeechSec('一二三'))
})

test('news sequence: parts accumulate with scaled tails', () => {
  const { parts, total } = sequence(newsDemo, {})
  assert.equal(parts.length, 10) // intro + 2x(title+3 lines) + outro
  assert.equal(total, 1366)
  let cursor = 0
  for (const part of parts) {
    assert.equal(part.start, cursor)
    assert.ok(part.frames > 0)
    cursor += part.frames
  }
  assert.equal(cursor, total)
  assert.equal(newsFps, 24)
})

test('news sequence: synthesized duration replaces the estimate', () => {
  const speech = {}
  const key = JSON.stringify([newsDemo.voice, newsDemo.rate, newsDemo.intro.trim()])
  speech[key] = { src: '/0.wav', duration: 10 }
  const { parts } = sequence(newsDemo, speech)
  assert.ok(parts[0].frames > 10 * newsFps)
  assert.equal(parts[0].sound.duration, 10)
})

test('studio timeline: user seconds vs audio+tail, whichever is longer', () => {
  const silent = timeline({ project: studioDemo, images: {}, sounds: {} })
  assert.deepEqual(
    silent.shots.map((s) => [s.start, s.frames]),
    [
      [0, 96],
      [96, 96],
      [192, 96],
    ],
  )
  assert.equal(silent.total, 288)
  assert.deepEqual([silent.width, silent.height], [720, 1280])

  const sounds = { [soundKey(studioDemo, studioDemo.scenes[0])]: { src: '/0.wav', duration: 6 } }
  const voicedTl = timeline({ project: studioDemo, images: {}, sounds })
  assert.equal(voicedTl.shots[0].frames, Math.ceil((6 + 0.32) * 24))
  assert.equal(voicedTl.shots[1].start, voicedTl.shots[0].frames)
})
