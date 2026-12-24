import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildVoiceSignature,
  composeVoiceRevision,
  shortHash,
  speechLineKey,
  speechSignature,
  SPEECH_PROC_VERSION,
  VOICE_STUDIO_REVISION_PLACEHOLDER,
} from '../src/lib/shared/signature.ts'
import {
  encodeWav16,
  joinSpeechTexts,
  parseWav,
  planSpeechGroups,
  processSpeechWav,
  selectSpeechGroups,
  speechWeight,
  splitSpeechAudio,
  voiceStudioRevision,
} from '../src/lib/studio/speech.ts'
import { captionWeight } from '../src/lib/shared/captions.ts'

const input = {
  voice: 'qwen:peach',
  spokenText: '你好，世界。',
  mood: 'natural',
  strength: 0,
  tempo: 1.04,
  seed: 42,
}

test('buildVoiceSignature is deterministic and sensitive to every input', () => {
  const sig = buildVoiceSignature(input)
  assert.equal(sig, buildVoiceSignature({ ...input }))
  assert.equal(sig.length, 16)
  assert.notEqual(sig, buildVoiceSignature({ ...input, spokenText: '你好，世界！' }))
  assert.notEqual(sig, buildVoiceSignature({ ...input, voice: 'qwen:dacey' }))
  assert.notEqual(sig, buildVoiceSignature({ ...input, tempo: 1.1 }))
  assert.notEqual(sig, buildVoiceSignature({ ...input, seed: 7 }))
  assert.notEqual(sig, buildVoiceSignature({ ...input, mood: 'spark', strength: 0.75 }))
  // Whitespace-only text edits do not churn the cache.
  assert.equal(sig, buildVoiceSignature({ ...input, spokenText: '  你好，世界。 ' }))
})

test('voice revision participates in the signature', () => {
  const before = buildVoiceSignature(input, 'vs-2.0.0/model-a/profile-1')
  const retrained = buildVoiceSignature(input, 'vs-2.0.0/model-a/profile-2')
  const newModel = buildVoiceSignature(input, 'vs-2.0.0/model-b/profile-1')
  assert.notEqual(before, retrained)
  assert.notEqual(before, newModel)
  assert.equal(before, buildVoiceSignature(input, 'vs-2.0.0/model-a/profile-1'))
  assert.equal(SPEECH_PROC_VERSION, 'proc2')
  assert.ok(VOICE_STUDIO_REVISION_PLACEHOLDER.length > 0)
})

test('composeVoiceRevision is stable and marks missing parts', () => {
  assert.equal(
    composeVoiceRevision({ packageVersion: '2.0.0', modelId: 'Qwen3-TTS-Base', profileHash: 'abc123' }),
    'vs-2.0.0/Qwen3-TTS-Base/abc123',
  )
  assert.equal(composeVoiceRevision({}), 'vs-unknown/model-unknown/profile-unknown')
  assert.equal(
    composeVoiceRevision({ packageVersion: '2.0.0' }),
    composeVoiceRevision({ packageVersion: '2.0.0', modelId: null, profileHash: '' }),
  )
  assert.equal(shortHash('peach'), shortHash('peach'))
  assert.notEqual(shortHash('peach'), shortHash('dacey'))
})

test('voiceStudioRevision reads the embedded copy and stays stable', () => {
  const a = voiceStudioRevision('qwen:peach')
  assert.equal(a, voiceStudioRevision('qwen:peach'))
  assert.match(a, /^vs-/)
  // Unknown character still gets package/model identity, profile marked.
  assert.match(voiceStudioRevision('qwen:no-such-character'), /profile-unknown$/)
  assert.equal(voiceStudioRevision('Tingting'), 'mac-say')
  assert.equal(voiceStudioRevision('qwen:bad/id'), VOICE_STUDIO_REVISION_PLACEHOLDER)
})

test('speechSignature and speechLineKey', () => {
  assert.equal(speechSignature(['a', 1]), speechSignature(['a', 1]))
  assert.equal(speechSignature(['a'], 40).length, 40)
  assert.equal(speechLineKey('qwen:peach', 188, ' 你好 '), speechLineKey('qwen:peach', 188, '你好'))
  assert.notEqual(speechLineKey('qwen:peach', 188, '你好'), speechLineKey('qwen:peach', 180, '你好'))
})

test('speechWeight mirrors captionWeight', () => {
  for (const text of ['你好，世界。', 'hello world', '共1,113块积木', '']) {
    assert.equal(speechWeight(text), captionWeight(text))
  }
})

test('planSpeechGroups merges short lines into compatible neighbours', () => {
  const item = (weight, key = 'same', adjacentToNext = true) => ({
    weight,
    chars: weight,
    key,
    adjacentToNext,
  })
  // Short first line merges forward.
  assert.deepEqual(planSpeechGroups([item(4), item(30)]), [[0, 1]])
  // Long lines stay alone.
  assert.deepEqual(planSpeechGroups([item(30), item(30)]), [[0], [1]])
  // Incompatible key or non-adjacency breaks merging.
  assert.deepEqual(planSpeechGroups([item(4, 'a'), item(30, 'b')]), [[0], [1]])
  assert.deepEqual(planSpeechGroups([item(4, 'same', false), item(30)]), [[0], [1]])
  // Trailing short singleton merges backward.
  assert.deepEqual(planSpeechGroups([item(30), item(3)]), [[0, 1]])
  assert.deepEqual(planSpeechGroups([]), [])
})

test('selectSpeechGroups keeps full-project group boundaries for single-block re-synthesis', () => {
  const groups = [[0, 1], [2], [3, 4]]
  assert.deepEqual(selectSpeechGroups(groups, null), groups)
  assert.deepEqual(selectSpeechGroups(groups, new Set([0])), [[0, 1]])
  assert.deepEqual(selectSpeechGroups(groups, new Set([4])), [[3, 4]])
  assert.deepEqual(selectSpeechGroups(groups, new Set([1, 2])), [[0, 1], [2]])
  assert.deepEqual(selectSpeechGroups(groups, new Set()), [])
})

test('joinSpeechTexts adds a clause pause where punctuation is missing', () => {
  assert.equal(joinSpeechTexts(['你好', '世界']), '你好，世界')
  assert.equal(joinSpeechTexts(['你好。', '世界']), '你好。世界')
  assert.equal(joinSpeechTexts(['', ' 世界 ']), '世界')
})

function toneWav(seconds, { sampleRate = 24000, amplitude = 0.2, silenceHead = 0 } = {}) {
  const frames = Math.round(seconds * sampleRate)
  const samples = new Float32Array(frames)
  for (let i = Math.round(silenceHead * sampleRate); i < frames; i++) {
    samples[i] = amplitude * Math.sin((2 * Math.PI * 220 * i) / sampleRate)
  }
  return encodeWav16({ sampleRate, channels: 1, samples })
}

test('processSpeechWav trims head silence and aligns loudness', () => {
  const processed = processSpeechWav(toneWav(1.5, { silenceHead: 0.5, amplitude: 0.02 }))
  assert.ok(processed.durationSec < 1.2, `duration ${processed.durationSec}`)
  assert.ok(processed.durationSec > 0.8)
  const parsed = parseWav(processed.wav)
  let peak = 0
  for (const s of parsed.samples) peak = Math.max(peak, Math.abs(s))
  assert.ok(peak > 0.05, `peak ${peak} should be gained up toward the target`)
  assert.ok(peak <= 0.9)
})

test('splitSpeechAudio slices merged audio by weight', () => {
  const { audio } = processSpeechWav(toneWav(2))
  const slices = splitSpeechAudio(audio, [1, 3])
  assert.equal(slices.length, 2)
  assert.ok(slices[1].durationSec > slices[0].durationSec)
  assert.ok(Math.abs(slices[0].durationSec + slices[1].durationSec - 2) < 0.05)
  for (const slice of slices) assert.ok(slice.wav.length > 44)
})
