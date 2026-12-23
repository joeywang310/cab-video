/**
 * Built-in AI domain pronunciation dictionary for Chinese TTS (Qwen3-TTS / macOS say).
 * Converts acronyms, model names, versions, and units into spoken Chinese forms
 * while preserving the clean technical spelling in on-screen subtitles (`text`).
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
  { pattern: 'Qwen', replace: '千问' },
  { pattern: 'Llama', replace: '拉玛' },
  { pattern: 'Type-C', replace: '泰普 C' },
  { pattern: 'Next.js', replace: '耐克斯特 J S' },
  { pattern: 'Node.js', replace: '诺德 J S' },
  { pattern: 'Python', replace: '派森' },
  { pattern: 'Docker', replace: '多克' },
  { pattern: 'Prompt', replace: '提示词' },
  { pattern: 'Agent', replace: '智能体' },
  { pattern: 'Workflow', replace: '工作流' },
  { pattern: 'Token', replace: '托肯' },
  { pattern: 'tokens', replace: '托肯' },
  { pattern: 'MCP', replace: 'M C P' },
  { pattern: 'LLM', replace: '大模型' },
  { pattern: 'TTS', replace: '语音合成' },
  { pattern: 'API', replace: 'A P I' },
  { pattern: 'CLI', replace: '命令行' },
  { pattern: 'JSON', replace: '杰森' },
  { pattern: 'PDF', replace: 'P D F' },
  { pattern: '3D', replace: '三 D' },
  { pattern: '4K', replace: '四 K' },
  { pattern: 'AI', replace: 'A I' },
  { pattern: 'UI', replace: 'U I' },
]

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
  return out
}
