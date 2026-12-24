import assert from 'node:assert/strict'
import test from 'node:test'
import { extractJsonObject, looksTruncatedJson } from '../src/lib/shared/ai-json.ts'

test('extractJsonObject parses plain and fenced JSON', () => {
  assert.deepEqual(extractJsonObject('{"a":1}'), { a: 1 })
  assert.deepEqual(extractJsonObject('```json\n{"a":[1,2]}\n```'), { a: [1, 2] })
  assert.deepEqual(extractJsonObject('好的，这是结果：{"a":"b"} 以上。'), { a: 'b' })
})

test('extractJsonObject respects braces inside strings', () => {
  assert.deepEqual(extractJsonObject('{"text":"包含 } 和 { 的文本","n":2} 后续'), {
    text: '包含 } 和 { 的文本',
    n: 2,
  })
  assert.deepEqual(extractJsonObject('{"text":"引号 \\" 转义"}'), { text: '引号 " 转义' })
})

test('extractJsonObject repairs trailing commas and control characters', () => {
  assert.deepEqual(extractJsonObject('{"a":1,"b":[1,2,],}'), { a: 1, b: [1, 2] })
  assert.deepEqual(extractJsonObject('{"a":"第一行\n第二行"}'), { a: '第一行\n第二行' })
})

test('extractJsonObject reports truncation and missing JSON', () => {
  assert.throws(() => extractJsonObject('{"a":[1,2'), /不完整|截断/)
  assert.throws(() => extractJsonObject('没有 JSON'), /未找到/)
})

test('looksTruncatedJson detects unbalanced output only', () => {
  assert.equal(looksTruncatedJson('{"a":1}'), false)
  assert.equal(looksTruncatedJson('{"a":[1,2'), true)
  assert.equal(looksTruncatedJson('{"a":"未闭合'), true)
  assert.equal(looksTruncatedJson('纯文本'), false)
  assert.equal(looksTruncatedJson('```json\n{"a":1}\n```'), false)
})
