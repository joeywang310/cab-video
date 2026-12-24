/**
 * Pure extraction/repair of JSON objects from AI model output.
 *
 * Moved out of `workspace/ai.ts` (which is server-only and connector-bound)
 * so the repair logic is unit-testable and reusable by any pipeline that
 * asks a model for structured output. `workspace/ai.ts` re-exports these
 * for its existing callers.
 *
 * Pure functions, no imports.
 */

/**
 * Extract the first balanced JSON object from model output, repairing the
 * common cheap-to-fix defects locally before giving up: markdown fences,
 * prose around the JSON, trailing commas, and raw control characters inside
 * strings. Throws a truncation-specific error when braces never balance —
 * that almost always means maxTokens cut the model off mid-JSON, which the
 * caller surfaces (and feeds to the one-shot model repair round) as such.
 */
export function extractJsonObject(raw: string): unknown {
  const cleaned = raw
    .replace(/```(?:json)?/gi, '')
    .replace(/\\(\[|\])/g, '$1')
    .trim()
  const start = cleaned.indexOf('{')
  if (start < 0) {
    throw new Error('模型输出中未找到有效 JSON')
  }
  // Scan for the matching close brace, respecting strings and escapes.
  let depth = 0
  let inString = false
  let escaped = false
  let end = -1
  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{' || ch === '[') depth++
    else if (ch === '}' || ch === ']') {
      depth--
      if (depth === 0) {
        end = i
        break
      }
    }
  }
  if (end < 0) {
    throw new Error(
      '模型输出的 JSON 不完整（括号未闭合），疑似达到 maxTokens 上限被截断。请重试，或减少素材长度/分镜数量后重新生成',
    )
  }
  const slice = cleaned.slice(start, end + 1)
  try {
    return JSON.parse(slice)
  } catch {
    // Local repair pass: trailing commas + literal control chars in strings.
    const repaired = escapeControlCharsInStrings(slice.replace(/,\s*([}\]])/g, '$1'))
    return JSON.parse(repaired)
  }
}

function escapeControlCharsInStrings(json: string): string {
  let out = ''
  let inString = false
  let escaped = false
  for (const ch of json) {
    if (inString) {
      if (escaped) {
        escaped = false
        out += ch
      } else if (ch === '\\') {
        escaped = true
        out += ch
      } else if (ch === '"') {
        inString = false
        out += ch
      } else if (ch === '\n') out += '\\n'
      else if (ch === '\r') out += '\\r'
      else if (ch === '\t') out += '\\t'
      else if (ch < ' ') out += '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')
      else out += ch
    } else {
      if (ch === '"') inString = true
      out += ch
    }
  }
  return out
}

/** True when the output looks cut off mid-JSON (unbalanced braces / dangling string). */
export function looksTruncatedJson(raw: string): boolean {
  const cleaned = raw.replace(/```(?:json)?/gi, '').trim()
  const start = cleaned.indexOf('{')
  if (start < 0) return false
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{' || ch === '[') depth++
    else if (ch === '}' || ch === ']') depth--
  }
  return depth > 0 || inString
}
