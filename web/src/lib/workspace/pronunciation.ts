/**
 * Built-in AI domain pronunciation dictionary & spokenText fidelity guard
 * for Chinese TTS (Qwen3-TTS / macOS say).
 *
 * Converts acronyms, model names, versions, numbers, and units into spoken
 * Chinese forms while preserving clean technical spelling in on-screen
 * subtitles (`text`). Pure module (no server-only imports) so it can be
 * unit-tested directly.
 */

export type PronunciationRule = {
  pattern: string
  replace: string
  note?: string
}

export const DEFAULT_PRONUNCIATION_RULES: PronunciationRule[] = [
  { pattern: 'ChatGPT', replace: '恰特 G P T' },
  { pattern: 'OpenAI', replace: '欧喷 A I' },
  { pattern: 'DeepSeek', replace: '深度求索' },
  { pattern: 'Claude', replace: '克劳德' },
  { pattern: 'Gemini', replace: '杰米奈' },
  { pattern: 'Anthropic', replace: '安斯罗皮克' },
  { pattern: 'Remotion', replace: '瑞莫申' },
  { pattern: 'Cursor', replace: '科瑟' },
  { pattern: 'GitHub', replace: '给特哈布' },
  { pattern: 'Qwen3-TTS', replace: '千问三语音合成' },
  { pattern: 'Qwen3', replace: '千问三' },
  { pattern: 'Qwen', replace: '千问' },
  { pattern: 'Llama', replace: '拉玛' },
  { pattern: 'USB-C', replace: 'U S B C' },
  { pattern: 'Type-C', replace: '泰普 C' },
  { pattern: 'JSON-RPC', replace: '杰森 R P C' },
  { pattern: 'Next.js', replace: '耐克斯特 J S' },
  { pattern: 'Node.js', replace: '诺德 J S' },
  { pattern: 'Python', replace: '派森' },
  { pattern: 'Docker', replace: '多克' },
  { pattern: 'OAuth', replace: 'O Auth' },
  { pattern: 'stdio', replace: 'S T D I O' },
  { pattern: 'Server', replace: '服务端' },
  { pattern: 'Prompt', replace: '提示词' },
  { pattern: 'Agent', replace: '智能体' },
  { pattern: 'Workflow', replace: '工作流' },
  { pattern: 'Token', replace: '托肯' },
  { pattern: 'tokens', replace: '托肯' },
  { pattern: 'HTTPS', replace: 'H T T P S' },
  { pattern: 'HTTP', replace: 'H T T P' },
  { pattern: 'MCP', replace: 'M C P' },
  { pattern: 'LLM', replace: '大模型' },
  { pattern: 'TTS', replace: '语音合成' },
  { pattern: 'API', replace: 'A P I' },
  { pattern: 'CLI', replace: '命令行' },
  { pattern: 'IDE', replace: 'I D E' },
  { pattern: 'SDK', replace: 'S D K' },
  { pattern: 'RAG', replace: 'R A G' },
  { pattern: 'GPU', replace: 'G P U' },
  { pattern: 'CPU', replace: 'C P U' },
  { pattern: 'SQL', replace: 'S Q L' },
  { pattern: 'SSH', replace: 'S S H' },
  { pattern: 'URL', replace: 'U R L' },
  { pattern: 'SRT', replace: 'S R T' },
  { pattern: 'WAV', replace: 'W A V' },
  { pattern: 'USB', replace: 'U S B' },
  { pattern: 'RPC', replace: 'R P C' },
  { pattern: 'JSON', replace: '杰森' },
  { pattern: 'PDF', replace: 'P D F' },
  { pattern: 'MP4', replace: 'M P 四' },
  { pattern: '3D', replace: '三 D' },
  { pattern: '4K', replace: '四 K' },
  { pattern: 'PR', replace: 'P R' },
  { pattern: 'AI', replace: 'A I' },
  { pattern: 'UI', replace: 'U I' },
]

const DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']

function intBelow10000ToZh(n: number): string {
  if (n === 0) return '零'
  const units = ['', '十', '百', '千']
  const str = String(n)
  let out = ''
  let pendingZero = false
  for (let i = 0; i < str.length; i++) {
    const d = Number(str[i])
    const pos = str.length - 1 - i
    if (d === 0) {
      if (out) pendingZero = true
      continue
    }
    if (pendingZero) {
      out += '零'
      pendingZero = false
    }
    if (d === 1 && pos === 1 && !out) {
      out += '十'
    } else {
      out += DIGITS[d] + units[pos]
    }
  }
  return out
}

/** Expand non-negative integers / decimals (up to 99,999,999) into spoken Chinese. */
export function numberToChineseSpoken(raw: string): string {
  const cleaned = raw.replaceAll(',', '').trim()
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return raw
  const [intPart, decPart] = cleaned.split('.')
  const n = Number(intPart)
  if (!Number.isSafeInteger(n) || n > 99_999_999) return raw

  let intZh: string
  if (n === 0) {
    intZh = '零'
  } else if (n < 10000) {
    intZh = intBelow10000ToZh(n)
  } else {
    const wan = Math.floor(n / 10000)
    const rem = n % 10000
    if (rem === 0) {
      intZh = `${intBelow10000ToZh(wan)}万`
    } else {
      const needZero = rem < 1000
      intZh = `${intBelow10000ToZh(wan)}万${needZero ? '零' : ''}${intBelow10000ToZh(rem)}`
    }
  }

  if (!decPart) return intZh
  const decZh = Array.from(decPart)
    .map((ch) => DIGITS[Number(ch)] ?? ch)
    .join('')
  return `${intZh}点${decZh}`
}

/**
 * Expand standalone Arabic numbers, decimals and percentages into spoken Chinese,
 * leaving alphanumeric identifiers like `Qwen3` or `v4.1` untouched.
 */
export function expandNumbersForZhTts(text: string): string {
  // Percentages first: 50% -> 百分之五十
  let out = text.replace(
    /(?<![A-Za-z0-9._-])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)%(?![A-Za-z0-9])/g,
    (_, num: string) => `百分之${numberToChineseSpoken(num)}`,
  )
  // Standalone numbers / decimals: 1,113块 -> 一千一百一十三块, 1.882 -> 一点八八二
  out = out.replace(
    /(?<![A-Za-z0-9._-])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(?![A-Za-z0-9._-])/g,
    (_, num: string) => numberToChineseSpoken(num),
  )
  return out
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function applyPronunciation(text: string, customRules: PronunciationRule[] = []): string {
  let out = text.trim()
  if (!out) return ''
  const rules = [...customRules, ...DEFAULT_PRONUNCIATION_RULES]
  for (const rule of rules) {
    if (!rule.pattern.trim()) continue
    const isAsciiWord = /^[A-Za-z0-9._-]+$/.test(rule.pattern)
    const re = new RegExp(
      isAsciiWord ? `(?<![A-Za-z0-9])${escapeRegex(rule.pattern)}(?![A-Za-z0-9])` : escapeRegex(rule.pattern),
      'gi',
    )
    out = out.replace(re, rule.replace)
  }
  return expandNumbersForZhTts(out)
}

const CLAUSE_BREAK_RE = /[，。！？；：、,.!?;:]/g
const CJK_RE = /[\u3400-\u9fff]/g
const ZH_NUM_RE = /[零一二两三四五六七八九十百千万亿点百分之]/g

function nonNumeralCjk(text: string): string {
  return (text.match(CJK_RE) ?? []).join('').replace(ZH_NUM_RE, '')
}

function clauseCount(text: string): number {
  return text
    .split(CLAUSE_BREAK_RE)
    .map((s) => s.trim())
    .filter(Boolean).length
}

/**
 * Verify that an AI-produced `spokenText` only expands numbers / English terms
 * from `text` without inserting extra words, rewriting prose, or breaking clause
 * structure (which causes audible-vs-subtitle drift and skews caption timing).
 */
export function isSpokenTextFaithful(text: string, spokenText: string): boolean {
  const cleanText = text.trim()
  const cleanSpoken = spokenText.trim()
  if (!cleanText || !cleanSpoken) return false
  if (cleanText === cleanSpoken) return true

  // Clause boundaries must align so spokenCaptionWeights can map every clause 1-to-1.
  if (clauseCount(cleanText) !== clauseCount(cleanSpoken)) return false

  // Count ASCII / English tokens in `text` that may legitimately be translated into Chinese words.
  const asciiTokens = cleanText.match(/[A-Za-z][A-Za-z0-9._-]*/g) ?? []
  const allowedExtraCjk = Math.max(2, asciiTokens.length * 4)

  const srcCjk = nonNumeralCjk(cleanText)
  const dstCjk = nonNumeralCjk(cleanSpoken)

  // Check subsequence overlap: almost all original Chinese characters must remain in order.
  let matched = 0
  let pos = 0
  for (const ch of srcCjk) {
    const found = dstCjk.indexOf(ch, pos)
    if (found >= 0) {
      matched++
      pos = found + 1
    }
  }
  const missing = srcCjk.length - matched
  const added = dstCjk.length - matched

  if (srcCjk.length > 0 && missing > Math.max(2, Math.floor(srcCjk.length * 0.1))) return false
  if (added > allowedExtraCjk) return false

  return true
}

/**
 * Keep faithful AI `spokenText` (running deterministic dictionary/number pass on
 * any leftover raw tokens), or fall back cleanly to `applyPronunciation(text)`
 * whenever the model drifted by adding/removing words or altering clauses.
 */
export function reconcileSpokenText(
  text: string,
  candidate?: string | null,
  autoPronunciation = true,
): string {
  const cleanText = text.trim()
  if (!cleanText) return ''
  const trimmedCandidate = candidate?.trim() ?? ''
  if (trimmedCandidate && isSpokenTextFaithful(cleanText, trimmedCandidate)) {
    return autoPronunciation ? applyPronunciation(trimmedCandidate) : trimmedCandidate
  }
  return autoPronunciation ? applyPronunciation(cleanText) : cleanText
}
