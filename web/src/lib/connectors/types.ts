import type { DriverMeta } from './meta'

export const CAPABILITIES = ['image', 'video', 'text', 'vision'] as const
export type Capability = (typeof CAPABILITIES)[number]

export const CAPABILITY_LABELS: Record<Capability, string> = {
  image: '图片',
  video: '视频',
  text: '文本',
  vision: '识图',
}

/** 可以设默认连接器的能力：页面上选连接器的下拉框按它预选 */
export const DEFAULTABLE = ['image', 'vision', 'text'] as const
export type DefaultableCapability = (typeof DEFAULTABLE)[number]

export const DRIVERS = ['manual', 'openai_compatible', 'anthropic'] as const
export type DriverId = (typeof DRIVERS)[number]

/** 返回给页面的连接器，不含任何密钥 */
export type Connector = {
  id: string
  name: string
  driver: DriverId
  capabilities: Capability[]
  baseUrl: string | null
  apiKeyLast4: string | null
  models: Partial<Record<Capability, string>>
  config: { website?: string }
  enabled: boolean
  /** 在这些能力上是默认连接器 */
  defaultFor: DefaultableCapability[]
  createdAt: string
  updatedAt: string
}

/** 仅服务端使用：带解密后的 API Key */
export type ResolvedConnector = Connector & { apiKey: string | null }

export type TestResult = { ok: boolean; message: string; models?: string[] }

export type CapabilityTestInput = {
  capability: Capability
  /** 表单里填的模型，未保存也能测 */
  model?: string
  /** 图片能力的测试方式：默认文生图，edit 表示带参考图改图 */
  mode?: 'generate' | 'edit'
}

export type CapabilityTestResult = TestResult & {
  /** 模型返回的原文，例如识图测试的回答 */
  reply?: string
}

/** 消息内容的一段：文字，或者内嵌的图片（data URL） */
export type ChatPart =
  | { type: 'text'; text: string }
  | { type: 'image'; dataUrl: string }

/**
 * 一条消息。content 可以是纯文字，也可以是多段（文字 + 图片），
 * 支持图片的驱动会在发送前按各自的协议转换。
 */
export type ChatMessage = {
  role: 'system' | 'user' | 'assistant'
  content: string | ChatPart[]
}

/** 取消息里的纯文字，用于不支持图片的场景或拼 system */
export function messageText(content: ChatMessage['content']): string {
  return typeof content === 'string' ? content : content.map((p) => (p.type === 'text' ? p.text : '')).join('\n')
}

/** 消息里的图片（data URL） */
export function messageImages(content: ChatMessage['content']): string[] {
  return typeof content === 'string' ? [] : content.filter((p) => p.type === 'image').map((p) => p.dataUrl)
}

export type TextInput = {
  messages: ChatMessage[]
  model?: string
  temperature?: number
  maxTokens?: number
}

export type ImageInput = {
  prompt: string
  model?: string
  /** 例如 1024x1024、1024x1536，不同厂商支持的尺寸不同 */
  size?: string
  n?: number
  /** 覆盖驱动默认的请求超时，例如套图允许等更久 */
  timeoutMs?: number
}

export type VisionInput = {
  /** data:image/jpeg;base64,... */
  image: string
  system: string
  instruction: string
  model?: string
}

/**
 * 参考图生图：把已有图片和提示词一起发给模型，用它改图（用来保持人物长相）。
 * 不是单独的能力，用同一个图片模型走厂商的改图接口。
 */
export type EditInput = {
  prompt: string
  /** 已有图片，至少一张 */
  images: GeneratedImage[]
  model?: string
  size?: string
  n?: number
  /** 覆盖驱动默认的请求超时 */
  timeoutMs?: number
}

/** 驱动返回原始字节，由调用方存入 R2 */
export type GeneratedImage = { data: Uint8Array; mimeType: string }

/**
 * 每个驱动声明自己的能力和配置要求。
 * 生成类方法是可选的：manual 驱动不实现，生成任务由人工上传产物完成。
 */
export interface ConnectorDriver extends DriverMeta {
  test(connector: ResolvedConnector): Promise<TestResult>
  /** 厂商的可用模型列表 */
  listModels?(connector: ResolvedConnector): Promise<string[]>
  /** 针对单项能力做真实调用测试 */
  testCapability?(connector: ResolvedConnector, input: CapabilityTestInput): Promise<CapabilityTestResult>
  generateText?(connector: ResolvedConnector, input: TextInput): Promise<string>
  generateImage?(connector: ResolvedConnector, input: ImageInput): Promise<GeneratedImage[]>
  editImage?(connector: ResolvedConnector, input: EditInput): Promise<GeneratedImage[]>
  describeImage?(connector: ResolvedConnector, input: VisionInput): Promise<string>
}
