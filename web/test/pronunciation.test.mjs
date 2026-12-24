import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyPronunciation,
  isSpokenTextFaithful,
  numberToChineseSpoken,
  reconcileSpokenText,
} from '../src/lib/workspace/pronunciation.ts'

test('numberToChineseSpoken expands integers, thousands and decimals', () => {
  assert.equal(numberToChineseSpoken('0'), '零')
  assert.equal(numberToChineseSpoken('6'), '六')
  assert.equal(numberToChineseSpoken('15'), '十五')
  assert.equal(numberToChineseSpoken('50'), '五十')
  assert.equal(numberToChineseSpoken('1,113'), '一千一百一十三')
  assert.equal(numberToChineseSpoken('2048'), '二千零四十八')
  assert.equal(numberToChineseSpoken('1.882'), '一点八八二')
  assert.equal(numberToChineseSpoken('10050'), '一万零五十')
})

test('applyPronunciation normalizes tech acronyms and standalone numbers without mangling model ids', () => {
  assert.equal(
    applyPronunciation('AI时代的USB-C：MCP协议6行代码接入，降到1.882，支持3D、Qwen3和v4.1。'),
    'A I时代的U S B C：M C P协议六行代码接入，降到一点八八二，支持三 D、千问三和v4.1。',
  )
  assert.equal(applyPronunciation('效率提升50%'), '效率提升百分之五十')
})

test('isSpokenTextFaithful accepts faithful expansions and rejects drifted prose', () => {
  // Faithful expansion: only English acronyms and numbers changed
  assert.equal(
    isSpokenTextFaithful(
      '还在给AI写私有插件？停下！被称作AI时代USB-C的MCP协议，彻底终结了胶水代码噩梦。',
      '还在给A I写私有插件？停下！被称作A I时代U S B C的M C P协议，彻底终结了胶水代码噩梦。',
    ),
    true,
  )
  // Drifted prose (extra words + extra comma clauses inserted by LLM)
  assert.equal(
    isSpokenTextFaithful(
      '底层分三层：应用层审批权限，管道层本地直连，最核心的 Server 层则把能力分成了工具、资源和模板。',
      '它的底层分三层：应用层审批权限，管道层做本地毫秒级直连，最核心的服务层，则把能力分成了工具、资源和模板三大原语。',
    ),
    false,
  )
  assert.equal(
    isSpokenTextFaithful(
      '不要一口气挂几十个工具，会吃光上下文让模型变智障。',
      '最后提醒，不要一口气挂几十个工具，工具描述文件会吃光上下文，甚至让模型变智障。',
    ),
    false,
  )
})

test('reconcileSpokenText keeps faithful AI spokenText and falls back deterministically on drift', () => {
  const faithful = reconcileSpokenText(
    '6行代码接入MCP。',
    '六行代码接入M C P。',
    true,
  )
  assert.equal(faithful, '六行代码接入M C P。')

  const drifted = reconcileSpokenText(
    '不要一口气挂几十个工具，会吃光上下文。',
    '最后提醒，不要一口气挂几十个工具，工具描述文件会吃光上下文。',
    true,
  )
  assert.equal(drifted, '不要一口气挂几十个工具，会吃光上下文。')
})
