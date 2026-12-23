import type { Capability, DriverId } from './types'

/** 驱动的静态描述，前后端共用 */
export type DriverMeta = {
  id: DriverId
  label: string
  description: string
  supportedCapabilities: readonly Capability[]
  requiresBaseUrl: boolean
  /** 可选填 Base URL，例如走代理 */
  allowsBaseUrl: boolean
  requiresApiKey: boolean
}

export const DRIVER_META: Record<DriverId, DriverMeta> = {
  manual: {
    id: 'manual',
    label: '手动（无 API）',
    description:
      '适用于没有开放 API 的厂商，例如 Muse。系统负责整理提示词，你在厂商网站生成后把产物上传回来。',
    supportedCapabilities: ['image', 'video', 'text'],
    requiresBaseUrl: false,
    allowsBaseUrl: false,
    requiresApiKey: false,
  },
  openai_compatible: {
    id: 'openai_compatible',
    label: 'OpenAI 兼容接口',
    description:
      '适用于兼容 OpenAI 协议的厂商，例如 DeepSeek、通义千问、智谱、OpenAI。Base URL 一般以 /v1 结尾。图片走 /images/generations，带参考图的改图走 /images/edits，识图需要视觉模型（如 qwen-vl、glm-4v、gpt-4o）。',
    supportedCapabilities: ['text', 'image', 'vision'],
    requiresBaseUrl: true,
    allowsBaseUrl: true,
    requiresApiKey: true,
  },
  anthropic: {
    id: 'anthropic',
    label: 'Claude（Anthropic）',
    description:
      '官方 Claude API，支持文本和识图，不能生成图片。Base URL 留空走官方地址，用代理时填代理地址（不带 /v1）。',
    supportedCapabilities: ['text', 'vision'],
    requiresBaseUrl: false,
    allowsBaseUrl: true,
    requiresApiKey: true,
  },
}
