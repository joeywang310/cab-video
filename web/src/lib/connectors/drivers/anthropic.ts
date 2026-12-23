import 'server-only'
import Anthropic from '@anthropic-ai/sdk'
import { DRIVER_META } from '../meta'
import { TEST_IMAGE_BASE64, TEST_IMAGE_QUESTION, sawTestImage } from '../test-image'
import type { ChatMessage, ConnectorDriver, ResolvedConnector } from '../types'

type ImageMediaType = Anthropic.Base64ImageSource['media_type']

function client(connector: ResolvedConnector, timeoutMs = 60_000) {
  if (!connector.apiKey) throw new Error('未填写 API Key')
  // 显式写死官方地址并清空 authToken：SDK 默认会读 ANTHROPIC_BASE_URL / ANTHROPIC_AUTH_TOKEN
  // 环境变量，服务器上碰巧设了的话，请求会被悄悄发到别处或用错凭据
  return new Anthropic({
    apiKey: connector.apiKey,
    authToken: null,
    baseURL: connector.baseUrl ?? 'https://api.anthropic.com',
    timeout: timeoutMs,
    maxRetries: 1,
  })
}

const HTML_HINT =
  '接口返回的不是 Claude 消息，Base URL 可能不对。Claude 驱动填到 /v1 之前那一级，例如 https://example.com/api'

/** SDK 的错误类型转成给人看的提示 */
function explain(e: unknown): string {
  // 超时和连接错误是 APIError 的子类，要先判断
  if (e instanceof Anthropic.APIConnectionTimeoutError) return '请求超时'
  if (e instanceof Anthropic.APIConnectionError) return '连不上 Anthropic，检查网络或 Base URL'
  if (e instanceof SyntaxError || (e instanceof Error && /Unexpected token '<'/.test(e.message))) {
    return HTML_HINT
  }
  if (!(e instanceof Anthropic.APIError)) return e instanceof Error ? e.message : String(e)

  const detail = e.apiMessage ?? e.message
  if (e instanceof Anthropic.AuthenticationError) return 'API Key 无效'
  if (e instanceof Anthropic.PermissionDeniedError) return `没有权限：${detail}`
  if (e instanceof Anthropic.NotFoundError) return `模型不存在或该 Key 无权使用：${detail}`
  if (e instanceof Anthropic.RateLimitError) return '请求太频繁或额度不足，稍后再试'
  if (e instanceof Anthropic.BadRequestError) return `请求参数有误：${detail}`
  return `HTTP ${e.status}：${detail}`
}

/** 取出回复里的文字；被拒绝或被截断时给出明确原因 */
function textOf(message: Anthropic.Message): string {
  // 地址写错时网关返回 200 + 网页，SDK 不报错但拿到的不是消息对象
  if (!Array.isArray(message?.content)) throw new Error(HTML_HINT)
  if (message.stop_reason === 'refusal') {
    throw new Error(`Claude 拒绝了这个请求${message.stop_details?.explanation ? `：${message.stop_details.explanation}` : ''}`)
  }
  const text = message.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .trim()
  if (!text && message.stop_reason === 'max_tokens') throw new Error('输出达到长度上限还没给出结果')
  return text
}

function parseDataUrl(dataUrl: string): { mediaType: ImageMediaType; data: string } {
  const m = dataUrl.match(/^data:(image\/(?:jpeg|png|gif|webp));base64,(.+)$/)
  if (!m) throw new Error('图片格式不对')
  return { mediaType: m[1] as ImageMediaType, data: m[2] }
}

/** 内部消息格式转成 Claude 的 content block；图片用 base64 源 */
function toAnthropicContent(m: ChatMessage): Anthropic.MessageParam['content'] {
  if (typeof m.content === 'string') return m.content
  return m.content.map((p): Anthropic.TextBlockParam | Anthropic.ImageBlockParam => {
    if (p.type === 'text') return { type: 'text', text: p.text }
    const { mediaType, data } = parseDataUrl(p.dataUrl)
    return { type: 'image', source: { type: 'base64', media_type: mediaType, data } }
  })
}

async function listModels(connector: ResolvedConnector): Promise<string[]> {
  const ids: string[] = []
  for await (const model of client(connector).models.list()) if (model?.id) ids.push(model.id)
  if (!ids.length) throw new Error(`没有拉到任何模型。${HTML_HINT}`)
  return ids
}

export const anthropicDriver: ConnectorDriver = {
  ...DRIVER_META.anthropic,

  listModels,

  async test(connector) {
    try {
      const models = await listModels(connector)
      return { ok: true, message: `连接成功，可用模型 ${models.length} 个`, models }
    } catch (e) {
      return { ok: false, message: `连接失败：${explain(e)}` }
    }
  },

  async testCapability(connector, { capability, model }) {
    const used = model?.trim() || connector.models[capability]
    if (!used) return { ok: false, message: '先填写要测试的模型' }
    if (capability === 'image' || capability === 'video') {
      return { ok: false, message: 'Claude 不能生成图片或视频，请取消勾选这项能力' }
    }

    try {
      const content: Anthropic.ContentBlockParam[] =
        capability === 'vision'
          ? [
              { type: 'image', source: { type: 'base64', media_type: 'image/png', data: TEST_IMAGE_BASE64 } },
              { type: 'text', text: TEST_IMAGE_QUESTION },
            ]
          : [{ type: 'text', text: '只回复两个字母：OK' }]

      // 新模型默认开启思考，给足 max_tokens 免得思考完就被截断
      const reply = textOf(
        await client(connector).messages.create({
          model: used,
          max_tokens: 2048,
          messages: [{ role: 'user', content }],
        }),
      )
      if (!reply) return { ok: false, message: '接口返回了空内容' }

      if (capability === 'vision' && !sawTestImage(reply)) {
        return { ok: false, message: `有回复但没识别出图片：${reply.slice(0, 60)}`, reply }
      }
      const label = capability === 'vision' ? '识图' : '文本'
      return { ok: true, message: `${label}可用，回复：${reply.slice(0, 40)}`, reply }
    } catch (e) {
      return { ok: false, message: `测试失败：${explain(e)}` }
    }
  },

  async generateText(connector, input) {
    const model = input.model ?? connector.models.text
    if (!model) throw new Error(`连接器「${connector.name}」未配置文本模型`)

    // Claude 的 system 是单独参数；新模型不接受 temperature，这里不传
    const system = input.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
    const messages: Anthropic.MessageParam[] = input.messages
      .filter((m) => m.role !== 'system')
      .map((m): Anthropic.MessageParam => ({
        role: m.role as 'user' | 'assistant',
        content: toAnthropicContent(m),
      }))

    try {
      return textOf(
        await client(connector, 120_000).messages.create({
          model,
          max_tokens: input.maxTokens ?? 16000,
          ...(system && { system }),
          messages,
        }),
      )
    } catch (e) {
      throw new Error(explain(e))
    }
  },

  async describeImage(connector, input) {
    const model = input.model ?? connector.models.vision
    if (!model) throw new Error(`连接器「${connector.name}」未配置识图模型`)
    const { mediaType, data } = parseDataUrl(input.image)

    try {
      return textOf(
        await client(connector, 120_000).messages.create({
          model,
          max_tokens: 16000,
          system: input.system,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'image', source: { type: 'base64', media_type: mediaType, data } },
                { type: 'text', text: input.instruction },
              ],
            },
          ],
        }),
      )
    } catch (e) {
      throw new Error(explain(e))
    }
  },
}
