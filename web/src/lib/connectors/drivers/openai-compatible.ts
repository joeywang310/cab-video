import 'server-only'
import { DRIVER_META } from '../meta'
import { TEST_EDIT_IMAGE, TEST_EDIT_INSTRUCTION } from '../test-edit-image'
import { TEST_IMAGE_DATA_URL, TEST_IMAGE_QUESTION, sawTestImage } from '../test-image'
import type { ChatMessage, ConnectorDriver, EditInput, GeneratedImage, ResolvedConnector } from '../types'

const TIMEOUT_MS = 20_000
// 出图通常要 10–60 秒，识图 5–30 秒
const IMAGE_TIMEOUT_MS = 180_000
// 带参考图的改图更慢，实测单张 140 秒左右
const EDIT_TIMEOUT_MS = 240_000
const VISION_TIMEOUT_MS = 90_000
// 正式的文本生成（例如规划套图分镜）：思考模型实测要 90 秒以上
const TEXT_TIMEOUT_MS = 180_000
const MAX_IMAGE_BYTES = 20 * 1024 * 1024

async function request(
  connector: ResolvedConnector,
  path: string,
  init?: RequestInit,
  timeoutMs = TIMEOUT_MS,
) {
  return fetch(`${connector.baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(connector.apiKey ? { Authorization: `Bearer ${connector.apiKey}` } : {}),
      ...init?.headers,
    },
    signal: AbortSignal.timeout(timeoutMs),
    cache: 'no-store',
  })
}

async function errorText(res: Response) {
  const body = await res.text().catch(() => '')
  const looksHtml = /^\s*<!doctype|^\s*<html/i.test(body)

  // 网关层的超时页（Cloudflare 502/504/524 等）：请求还没到模型就被掐了
  if (looksHtml && res.status >= 500) {
    return (
      `HTTP ${res.status}：上游网关超时，请求还没返回就被中转平台切断了。` +
      `多半是这一张出图耗时超过平台的网关上限（Cloudflare 约 100 秒），` +
      `换一个出图更快的模型、降低尺寸，或直接找厂商接口而不是中转`
    )
  }

  const raw = `HTTP ${res.status}${body ? `：${body.slice(0, 200)}` : ''}`
  // 中转/分发平台的常见报错：key 所在分组没有给这个模型开渠道
  if (/No available channel|model_not_found/i.test(body)) {
    return `${raw}。这个中转平台没有给该模型开通渠道，换一个模型名，或找平台确认你的 key 能用的模型`
  }
  // 上游模型的内容审核：提示词里出现了它认为露骨的身体或性相关描述
  if (/content polic|guardrail|nudity|sexual|erotic|violat/i.test(body)) {
    return `${raw}。上游模型的内容审核拒绝了这条提示词，通常是对身材、身体部位、内衣泳装或亲密动作的描述触发的。` +
      `删掉这些词再试，人物页的「外貌描述」也检查一下`
  }
  return raw
}

/**
 * 读 JSON 响应。地址写错时网关常返回前端网页（200 + HTML），
 * 直接 res.json() 只会报 "Unexpected token '<'"，这里换成能看懂的提示。
 */
async function readJson(res: Response) {
  const text = await res.text()
  try {
    return JSON.parse(text)
  } catch {
    const looksHtml = /^\s*</.test(text)
    throw new Error(
      looksHtml
        ? `接口返回的是网页而不是 JSON（${new URL(res.url).pathname}），Base URL 可能不对，通常要以 /v1 结尾`
        : `接口返回的不是 JSON：${text.slice(0, 120)}`,
    )
  }
}

const SAMPLING_PARAMS = ['temperature', 'top_p', 'top_k', 'presence_penalty', 'frequency_penalty']

/** 把内部消息格式转成 OpenAI 的 image_url 协议 */
function toOpenAIMessages(messages: ChatMessage[]) {
  return messages.map((m) => ({
    role: m.role,
    content:
      typeof m.content === 'string'
        ? m.content
        : m.content.map((p) =>
            p.type === 'text' ? { type: 'text', text: p.text } : { type: 'image_url', image_url: { url: p.dataUrl } },
          ),
  }))
}

async function chat(
  connector: ResolvedConnector,
  body: Record<string, unknown>,
  timeoutMs = TIMEOUT_MS,
): Promise<string> {
  const send = (b: Record<string, unknown>) =>
    request(connector, '/chat/completions', { method: 'POST', body: JSON.stringify(b) }, timeoutMs)

  let res = await send(body)
  if (res.status === 400) {
    const message = await errorText(res)
    // 新一代模型（Claude、GPT-5 等）不接受采样参数，去掉后重试一次
    const sampling = SAMPLING_PARAMS.filter((k) => k in body)
    if (sampling.length && sampling.some((k) => message.includes(k))) {
      res = await send(Object.fromEntries(Object.entries(body).filter(([k]) => !sampling.includes(k))))
      if (!res.ok) throw new Error(await errorText(res))
    } else {
      throw new Error(message)
    }
  } else if (!res.ok) {
    throw new Error(await errorText(res))
  }
  const data = await readJson(res)
  const choice = data?.choices?.[0]
  const content: string = choice?.message?.content ?? ''
  // 思考模型（DeepSeek V4、Qwen3 等）先输出 reasoning_content，额度用完时正文是空的
  if (!content.trim() && choice?.finish_reason === 'length') {
    throw new Error('输出达到 max_tokens 上限，模型还在思考就被截断了')
  }
  return content
}

// 测试也要给足额度：思考模型会先花几百 token 思考再回答
const TEST_MAX_TOKENS = 2048

function sniffMimeType(bytes: Uint8Array): string | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') {
    return 'image/webp'
  }
  return null
}

function toImage(bytes: Uint8Array): GeneratedImage {
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error('返回的图片超过 20MB')
  const mimeType = sniffMimeType(bytes)
  if (!mimeType) throw new Error('返回的内容不是 PNG、JPEG 或 WebP 图片')
  return { data: bytes, mimeType }
}

/** 下载厂商返回的临时图片地址。只允许 https，防止被引导去访问内网 */
async function download(url: string): Promise<Uint8Array> {
  if (!url.startsWith('https://')) throw new Error('图片地址不是 https')
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000), cache: 'no-store' })
  if (!res.ok) throw new Error(`下载图片失败：HTTP ${res.status}`)
  const length = Number(res.headers.get('content-length') ?? 0)
  if (length > MAX_IMAGE_BYTES) throw new Error('返回的图片超过 20MB')
  return new Uint8Array(await res.arrayBuffer())
}

/** 解析出图响应：有的厂商返回 b64_json，有的返回临时 url */
async function imagesFromResponse(res: Response): Promise<GeneratedImage[]> {
  const data = await readJson(res)
  const items: { b64_json?: string; url?: string }[] = data?.data ?? []
  if (!items.length) throw new Error('接口没有返回图片')

  return Promise.all(
    items.map(async (item) => {
      if (item.b64_json) return toImage(new Uint8Array(Buffer.from(item.b64_json, 'base64')))
      if (item.url) return toImage(await download(item.url))
      throw new Error('返回结果里没有 b64_json 或 url')
    }),
  )
}

const EXTENSION: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

/**
 * 参考图生图。必须用 multipart 表单：多数平台不接受 JSON 里传 base64。
 * 多张参考图用重复的 image 字段（写成 image[] 有的平台会 500）。
 */
async function editImage(connector: ResolvedConnector, input: EditInput): Promise<GeneratedImage[]> {
  const model = input.model ?? connector.models.image
  if (!model) throw new Error(`连接器「${connector.name}」未配置图片模型`)
  if (!input.images.length) throw new Error('参考图生图至少需要一张参考图')

  const form = new FormData()
  form.append('model', model)
  form.append('prompt', input.prompt)
  if (input.size) form.append('size', input.size)
  if (input.n) form.append('n', String(input.n))
  input.images.forEach((img, i) => {
    const ext = EXTENSION[img.mimeType] ?? 'png'
    form.append('image', new Blob([new Uint8Array(img.data)], { type: img.mimeType }), `image-${i + 1}.${ext}`)
  })

  const res = await fetch(`${connector.baseUrl}/images/edits`, {
    method: 'POST',
    // 不要手动设置 Content-Type，fetch 会自动带上 multipart 的 boundary
    headers: connector.apiKey ? { Authorization: `Bearer ${connector.apiKey}` } : {},
    body: form,
    signal: AbortSignal.timeout(input.timeoutMs ?? EDIT_TIMEOUT_MS),
    cache: 'no-store',
  })
  if (res.status === 404) {
    throw new Error(`该平台没有 /images/edits 改图接口，换一个支持图生图的厂商（${await errorText(res)}）`)
  }
  if (!res.ok) {
    const detail = await errorText(res)
    // 平台认识这个接口、但当前模型不接：多半是只支持文生图的模型
    if (/暂不支持该接口|not supported for this (model|endpoint)|unsupported/i.test(detail)) {
      throw new Error(
        `模型「${model}」不支持带参考图改图（${detail}）。人物功能要换一个图生图模型，例如 Qwen-Image-Edit，可以在连接器里点「测改图」确认`,
      )
    }
    throw new Error(detail)
  }
  return imagesFromResponse(res)
}

/** GET /models，部分厂商没有这个接口 */
async function listModels(connector: ResolvedConnector): Promise<string[]> {
  const res = await request(connector, '/models')
  if (!res.ok) throw new Error(await errorText(res))
  const data = await readJson(res)
  const list: { id?: string }[] = data?.data ?? data?.models ?? []
  return [...new Set(list.map((m) => m.id).filter((x): x is string => Boolean(x)))].sort()
}

export const openaiCompatibleDriver: ConnectorDriver = {
  ...DRIVER_META.openai_compatible,

  listModels,

  async test(connector) {
    try {
      try {
        const models = await listModels(connector)
        if (!models.length) {
          return { ok: false, message: '/models 返回了空列表，这个 key 可能没有开通任何模型渠道，找平台确认' }
        }
        return { ok: true, message: `连接成功，可用模型 ${models.length} 个`, models }
      } catch (e) {
        // 部分厂商没有 /models，退而发一个极小的对话请求
        const status = (e as Error).message
        if (/HTTP 40[13]/.test(status)) return { ok: false, message: `API Key 无效或无权限（${status}）` }
        const model = connector.models.text
        if (!model) return { ok: false, message: `${status}。该厂商可能不支持 /models，请先填写文本模型再测试` }
        await chat(connector, { model, messages: [{ role: 'user', content: 'ping' }], max_tokens: TEST_MAX_TOKENS })
        return { ok: true, message: `连接成功（模型 ${model} 可用）` }
      }
    } catch (e) {
      return { ok: false, message: `连接失败：${e instanceof Error ? e.message : String(e)}` }
    }
  },

  async testCapability(connector, { capability, model, mode }) {
    const used = model?.trim() || connector.models[capability]
    if (!used) return { ok: false, message: '先填写要测试的模型' }

    try {
      if (capability === 'video') {
        return { ok: false, message: '视频生成还没接入驱动，各家接口差异太大' }
      }

      if (capability === 'text') {
        const reply = await chat(connector, {
          model: used,
          messages: [{ role: 'user', content: '只回复两个字母：OK' }],
          max_tokens: TEST_MAX_TOKENS,
        })
        const trimmed = reply.trim()
        return trimmed
          ? { ok: true, message: `文本可用，回复：${trimmed.slice(0, 40)}`, reply: trimmed }
          : { ok: false, message: '接口返回了空内容' }
      }

      if (capability === 'vision') {
        const reply = await chat(
          connector,
          {
            model: used,
            max_tokens: TEST_MAX_TOKENS,
            messages: [
              { role: 'user', content: [
                { type: 'image_url', image_url: { url: TEST_IMAGE_DATA_URL } },
                { type: 'text', text: TEST_IMAGE_QUESTION },
              ] },
            ],
          },
          VISION_TIMEOUT_MS,
        )
        const trimmed = reply.trim()
        if (!trimmed) return { ok: false, message: '接口返回了空内容' }
        return sawTestImage(trimmed)
          ? { ok: true, message: `识图可用，回复：${trimmed.slice(0, 40)}`, reply: trimmed }
          : { ok: false, message: `有回复但没识别出图片，可能不是视觉模型：${trimmed.slice(0, 60)}`, reply: trimmed }
      }

      // image：真实生成一张，会消耗额度
      if (capability === 'image' && mode === 'edit') {
        const images = await editImage(connector, {
          prompt: TEST_EDIT_INSTRUCTION,
          model: used,
          images: [{ data: TEST_EDIT_IMAGE.data(), mimeType: TEST_EDIT_IMAGE.mimeType }],
        })
        const img = images[0]
        return {
          ok: true,
          message: `带参考图改图可用，返回 ${images.length} 张 ${img.mimeType}，${(img.data.byteLength / 1024).toFixed(0)}KB`,
        }
      }

      const images = await this.generateImage!(connector, {
        prompt: 'a red apple on a white table, product photo',
        model: used,
        n: 1,
      })
      const img = images[0]
      return {
        ok: true,
        message: `出图可用，返回 ${images.length} 张 ${img.mimeType}，${(img.data.byteLength / 1024).toFixed(0)}KB`,
      }
    } catch (e) {
      return { ok: false, message: `测试失败：${e instanceof Error ? e.message : String(e)}` }
    }
  },

      // 部分厂商没有 /models，退而发一个极小的对话请求
  async generateText(connector, input) {
    const model = input.model ?? connector.models.text
    if (!model) throw new Error(`连接器「${connector.name}」未配置文本模型`)
    return chat(
      connector,
      {
        model,
        messages: toOpenAIMessages(input.messages),
        ...(input.temperature !== undefined && { temperature: input.temperature }),
        max_tokens: input.maxTokens,
      },
      TEXT_TIMEOUT_MS,
    )
  },

  async generateImage(connector, input) {
    const model = input.model ?? connector.models.image
    if (!model) throw new Error(`连接器「${connector.name}」未配置图片模型`)

    const res = await request(
      connector,
      '/images/generations',
      {
        method: 'POST',
        body: JSON.stringify({
          model,
          prompt: input.prompt,
          n: input.n ?? 1,
          ...(input.size && { size: input.size }),
        }),
      },
      input.timeoutMs ?? IMAGE_TIMEOUT_MS,
    )
    if (res.status === 404) {
      throw new Error(`该平台不支持 /images/generations 出图接口，请取消勾选「图片」或换一个能出图的厂商（${await errorText(res)}）`)
    }
    if (!res.ok) throw new Error(await errorText(res))

    return imagesFromResponse(res)
  },

  editImage,

  async describeImage(connector, input) {
    const model = input.model ?? connector.models.vision
    if (!model) throw new Error(`连接器「${connector.name}」未配置识图模型`)
    return chat(
      connector,
      {
        model,
        messages: [
          { role: 'system', content: input.system },
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: input.image } },
              { type: 'text', text: input.instruction },
            ],
          },
        ],
      },
      VISION_TIMEOUT_MS,
    )
  },
}
