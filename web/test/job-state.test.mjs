import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clampJobProgress,
  defaultJobDetail,
  isActiveJobState,
  isExpiredJob,
  isTerminalJobState,
  isValidJobId,
  parseJobChildLine,
  restoredJobState,
} from '../src/lib/shared/job-state.ts'

test('job state classification', () => {
  assert.equal(isActiveJobState('queued'), true)
  assert.equal(isActiveJobState('working'), true)
  for (const state of ['ready', 'failed', 'cancelled']) {
    assert.equal(isActiveJobState(state), false)
    assert.equal(isTerminalJobState(state), true)
  }
  assert.equal(isTerminalJobState('working'), false)
})

test('restoredJobState fails interrupted jobs, keeps terminal ones', () => {
  assert.equal(restoredJobState('queued'), 'failed')
  assert.equal(restoredJobState('working'), 'failed')
  assert.equal(restoredJobState('ready'), 'ready')
  assert.equal(restoredJobState('cancelled'), 'cancelled')
})

test('isExpiredJob never expires active jobs', () => {
  const past = new Date(Date.now() - 1000).toISOString()
  const future = new Date(Date.now() + 60_000).toISOString()
  assert.equal(isExpiredJob('ready', past, Date.now()), true)
  assert.equal(isExpiredJob('ready', future, Date.now()), false)
  assert.equal(isExpiredJob('working', past, Date.now()), false)
  assert.equal(isExpiredJob('queued', past, Date.now()), false)
})

test('clampJobProgress clamps and rounds, null stays null', () => {
  assert.equal(clampJobProgress(null), null)
  assert.equal(clampJobProgress(-5), 0)
  assert.equal(clampJobProgress(150), 100)
  assert.equal(clampJobProgress(42.6), 43)
})

test('isValidJobId guards directory names', () => {
  assert.equal(isValidJobId('job_abc123'), true)
  assert.equal(isValidJobId('exp-2026-12-24'), true)
  assert.equal(isValidJobId('../etc'), false)
  assert.equal(isValidJobId('a/b'), false)
  assert.equal(isValidJobId('x'), false)
  assert.equal(isValidJobId(''), false)
})

test('parseJobChildLine reads the render-script protocol', () => {
  assert.deepEqual(parseJobChildLine('stage bundling'), { type: 'stage', stage: 'bundling' })
  assert.deepEqual(parseJobChildLine('stage video'), { type: 'stage', stage: 'rendering' })
  assert.deepEqual(parseJobChildLine('stage cover'), { type: 'stage', stage: 'cover' })
  assert.deepEqual(parseJobChildLine('progress 42'), { type: 'progress', progress: 42 })
  assert.deepEqual(parseJobChildLine('progress 140'), { type: 'progress', progress: 100 })
  assert.deepEqual(parseJobChildLine('stage unknown'), { type: 'ignore' })
  assert.deepEqual(parseJobChildLine('some remotion log line'), { type: 'ignore' })
})

test('defaultJobDetail returns accurate Chinese status per stage', () => {
  assert.match(defaultJobDetail('cover'), /封面/)
  assert.match(defaultJobDetail('rendering', 74), /74%/)
  assert.match(defaultJobDetail('done'), /完成/)
})
