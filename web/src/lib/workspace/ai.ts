import 'server-only'
import { getDriver } from '@/lib/connectors/drivers'
import { connectorsFor, getResolvedConnector, listConnectors } from '@/lib/connectors/repo'
import type { ChatPart, DefaultableCapability } from '@/lib/connectors/types'

export type AiProviderOption = {
  id: string
  name: string
  driver: string
  model: string
  isDefault: boolean
}

export async function listAiProviders(capability: DefaultableCapability = 'text'): Promise<AiProviderOption[]> {
  try {
    const all = await listConnectors()
    return connectorsFor(all, capability).map((c) => ({
      id: c.id,
      name: c.models[capability] ? `${c.name} · ${c.models[capability]}` : c.name,
      driver: c.driver,
      model: c.models[capability] ?? '',
      isDefault: c.defaultFor.includes(capability),
    }))
  } catch {
    return []
  }
}

async function resolveByCapability(capability: DefaultableCapability, connectorId?: string) {
  let targetId = connectorId?.replace(/^connector:/, '').trim()
  if (!targetId) {
    const all = await listConnectors()
    const picked = connectorsFor(all, capability)[0]
    targetId = picked?.id
  }
  if (!targetId) {
    const label = capability === 'vision' ? '识图' : capability === 'image' ? '图片' : '文本'
    throw new Error(`还没有可用的「${label}」AI 连接器，请先前往「AI 连接器」页面新建并启用`)
  }
  const connector = await getResolvedConnector(targetId)
  if (!connector?.enabled || !connector.capabilities.includes(capability)) {
    throw new Error('所选 AI 连接器不可用或未开启对应能力，请在「AI 连接器」页面检查')
  }
  return connector
}

export async function generateAiText(input: {
  providerId?: string
  system: string
  user: string
  maxTokens?: number
}): Promise<string> {
  const connector = await resolveByCapability('text', input.providerId)
  const driver = getDriver(connector.driver)
  if (!driver.generateText) {
    throw new Error(`连接器「${connector.name}」的驱动不支持文本生成`)
  }
  return driver.generateText(connector, {
    messages: [
      { role: 'system', content: input.system },
      { role: 'user', content: input.user },
    ],
    maxTokens: input.maxTokens ?? 3600,
  })
}

/**
 * Multimodal director call: sends BOTH text context AND actual project images to the vision-capable
 * model so it can visually judge framing, readability, and camera/annotation choices from pixels.
 * Falls back cleanly to the text model if no images are attached or no vision connector is configured.
 */
export async function generateAiMultimodal(input: {
  visionProviderId?: string
  textProviderId?: string
  system: string
  userText: string
  images?: Array<{ label: string; dataUrl: string }>
  maxTokens?: number
}): Promise<{ text: string; usedMultimodal: boolean; modelUsed: string }> {
  const images = (input.images ?? []).filter((img) => img.dataUrl.startsWith('data:image/'))
  if (images.length > 0) {
    try {
      const connector = await resolveByCapability('vision', input.visionProviderId)
      const driver = getDriver(connector.driver)
      const visionModel = connector.models.vision
      if (driver.generateText && visionModel) {
        const parts: ChatPart[] = []
        for (const img of images) {
          parts.push({ type: 'text', text: `[附带图片素材] ${img.label}` })
          parts.push({ type: 'image', dataUrl: img.dataUrl })
        }
        parts.push({ type: 'text', text: input.userText })

        const text = await driver.generateText(connector, {
          model: visionModel,
          messages: [
            { role: 'system', content: input.system },
            { role: 'user', content: parts },
          ],
          maxTokens: input.maxTokens ?? 8192,
        })
        return { text, usedMultimodal: true, modelUsed: visionModel }
      }
    } catch {
      // If vision connector is unavailable, fall through to text model below
    }
  }

  const connector = await resolveByCapability('text', input.textProviderId)
  const driver = getDriver(connector.driver)
  if (!driver.generateText) {
    throw new Error(`连接器「${connector.name}」的驱动不支持文本生成`)
  }
  const text = await driver.generateText(connector, {
    messages: [
      { role: 'system', content: input.system },
      { role: 'user', content: input.userText },
    ],
    maxTokens: input.maxTokens ?? 8192,
  })
  return { text, usedMultimodal: false, modelUsed: connector.models.text ?? connector.name }
}

export async function describeImageWithAi(input: {
  providerId?: string
  imageDataUrl: string
  system?: string
  instruction?: string
}): Promise<string> {
  const connector = await resolveByCapability('vision', input.providerId)
  const driver = getDriver(connector.driver)
  if (!driver.describeImage) {
    throw new Error(`连接器「${connector.name}」的驱动不支持识图`)
  }
  return driver.describeImage(connector, {
    image: input.imageDataUrl,
    system:
      input.system ||
      '你是短视频素材标注助手。用简洁的一句话中文概括截图里的核心画面、关键数字、工具界面或重点内容（不超过50字），方便 AI 编剧自动给分镜配图。',
    instruction: input.instruction || '请用一句话描述这张截图的核心信息和关键数字。',
  })
}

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
