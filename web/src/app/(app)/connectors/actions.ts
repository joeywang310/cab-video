'use server'

import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { editorAccess } from '@/lib/access'
import { getDriver } from '@/lib/connectors/drivers'
import {
  deleteConnectorRecord,
  getResolvedConnector,
  setConnectorEnabledRecord,
  setDefaultConnectorRecord,
  upsertConnectorRecord,
} from '@/lib/connectors/repo'
import {
  CAPABILITIES,
  DEFAULTABLE,
  DRIVERS,
  type Capability,
  type CapabilityTestResult,
  type DefaultableCapability,
  type DriverId,
  type ResolvedConnector,
  type TestResult,
} from '@/lib/connectors/types'

export type FormState = { error?: string; fieldErrors?: Record<string, string[]> }

const optionalText = z
  .string()
  .trim()
  .transform((v) => v || undefined)
  .optional()

const httpUrl = z
  .url({ protocol: /^https?$/, error: '必须是 http(s) 地址' })
  .transform((v) => v.replace(/\/+$/, ''))

const schema = z
  .object({
    id: z.uuid().optional(),
    name: z.string().trim().min(1, '请填写名称').max(64),
    driver: z.enum(DRIVERS),
    capabilities: z.array(z.enum(CAPABILITIES)).min(1, '至少选择一种能力'),
    baseUrl: z.union([z.literal('').transform(() => undefined), httpUrl]).optional(),
    apiKey: optionalText,
    website: z.union([z.literal('').transform(() => undefined), httpUrl]).optional(),
    modelText: optionalText,
    modelImage: optionalText,
    modelVideo: optionalText,
    modelVision: optionalText,
    enabled: z.boolean(),
  })
  .superRefine((v, ctx) => {
    const driver = getDriver(v.driver)
    if (driver.requiresBaseUrl && !v.baseUrl) {
      ctx.addIssue({ code: 'custom', path: ['baseUrl'], message: '请填写 Base URL' })
    }
    if (driver.requiresApiKey && !v.apiKey && !v.id) {
      ctx.addIssue({ code: 'custom', path: ['apiKey'], message: '请填写 API Key' })
    }
    const unsupported = v.capabilities.filter((c) => !driver.supportedCapabilities.includes(c))
    if (unsupported.length) {
      ctx.addIssue({ code: 'custom', path: ['capabilities'], message: `该驱动不支持：${unsupported.join('、')}` })
    }
  })

export async function saveConnector(_prev: FormState, formData: FormData): Promise<FormState> {
  await editorAccess()

  const parsed = schema.safeParse({
    id: formData.get('id') || undefined,
    name: formData.get('name'),
    driver: formData.get('driver'),
    capabilities: formData.getAll('capabilities'),
    baseUrl: formData.get('baseUrl') ?? '',
    apiKey: formData.get('apiKey') ?? '',
    website: formData.get('website') ?? '',
    modelText: formData.get('modelText') ?? '',
    modelImage: formData.get('modelImage') ?? '',
    modelVideo: formData.get('modelVideo') ?? '',
    modelVision: formData.get('modelVision') ?? '',
    enabled: formData.get('enabled') === 'on',
  })
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  const v = parsed.data
  const driver = getDriver(v.driver)
  const models = Object.fromEntries(
    (
      [
        ['text', v.modelText],
        ['image', v.modelImage],
        ['video', v.modelVideo],
        ['vision', v.modelVision],
      ] as const
    ).filter(([cap, model]) => model && v.capabilities.includes(cap)),
  )

  try {
    await upsertConnectorRecord({
      id: v.id,
      name: v.name,
      driver: v.driver,
      capabilities: v.capabilities,
      baseUrl: driver.allowsBaseUrl ? (v.baseUrl ?? null) : null,
      apiKey: driver.requiresApiKey ? v.apiKey : undefined,
      clearApiKey: !driver.requiresApiKey,
      models,
      config: v.driver === 'manual' && v.website ? { website: v.website } : {},
      enabled: v.enabled,
    })
  } catch (e) {
    return { error: e instanceof Error ? e.message : '保存失败' }
  }

  redirect('/connectors')
}

export async function deleteConnector(id: string): Promise<{ error?: string }> {
  await editorAccess()
  const parsed = z.uuid().safeParse(id)
  if (!parsed.success) return { error: '连接器 ID 无效' }

  try {
    await deleteConnectorRecord(parsed.data)
  } catch (e) {
    return { error: e instanceof Error ? e.message : '删除失败' }
  }
  redirect('/connectors')
}

export async function setConnectorEnabled(id: string, enabled: boolean) {
  await editorAccess()
  await setConnectorEnabledRecord(z.uuid().parse(id), enabled)
  refresh()
}

export async function setDefaultConnector(id: string, capability: DefaultableCapability, on: boolean) {
  await editorAccess()
  await setDefaultConnectorRecord(z.uuid().parse(id), z.enum(DEFAULTABLE).parse(capability), on)
  refresh()
}

export async function testConnector(id: string): Promise<TestResult> {
  await editorAccess()
  const connector = await getResolvedConnector(z.uuid().parse(id))
  if (!connector) return { ok: false, message: '连接器不存在' }
  return getDriver(connector.driver).test(connector)
}

/* ---------- 模型列表与单项能力测试 ---------- */

const draftSchema = z.object({
  connectorId: z.uuid().optional(),
  driver: z.enum(DRIVERS),
  baseUrl: z.union([z.literal('').transform(() => undefined), httpUrl]).optional(),
  apiKey: z.string().trim().max(500).optional(),
})

type Draft = z.input<typeof draftSchema>

async function resolveForTest(draft: Draft): Promise<{ connector: ResolvedConnector; driver: DriverId }> {
  const parsed = draftSchema.parse(draft)
  const stored = parsed.connectorId ? await getResolvedConnector(parsed.connectorId) : null
  const driver = stored?.driver ?? parsed.driver

  return {
    driver,
    connector: {
      id: stored?.id ?? 'draft',
      name: stored?.name ?? '新连接器',
      driver,
      capabilities: stored?.capabilities ?? [],
      baseUrl: parsed.baseUrl ?? stored?.baseUrl ?? null,
      apiKeyLast4: stored?.apiKeyLast4 ?? null,
      models: stored?.models ?? {},
      config: stored?.config ?? {},
      enabled: true,
      defaultFor: stored?.defaultFor ?? [],
      createdAt: stored?.createdAt ?? '',
      updatedAt: stored?.updatedAt ?? '',
      apiKey: parsed.apiKey || stored?.apiKey || null,
    },
  }
}

export async function fetchModels(draft: Draft): Promise<{ models?: string[]; error?: string }> {
  await editorAccess()
  try {
    const { connector, driver } = await resolveForTest(draft)
    const impl = getDriver(driver)
    if (impl.requiresBaseUrl && !connector.baseUrl) return { error: '先填写 Base URL' }
    if (!impl.listModels) return { error: '该驱动不支持拉取模型列表' }
    if (impl.requiresApiKey && !connector.apiKey) return { error: '先填写 API Key' }
    return { models: await impl.listModels(connector) }
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}

const capabilitySchema = draftSchema.extend({
  capability: z.enum(CAPABILITIES),
  model: z.string().trim().max(100).optional(),
  mode: z.enum(['generate', 'edit']).optional(),
})

export async function testCapability(input: z.input<typeof capabilitySchema>): Promise<CapabilityTestResult> {
  await editorAccess()
  const parsed = capabilitySchema.safeParse(input)
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0].message }

  try {
    const { connector, driver } = await resolveForTest(parsed.data)
    const impl = getDriver(driver)
    if (!impl.testCapability) return { ok: false, message: '该驱动不支持能力测试' }
    if (impl.requiresApiKey && !connector.apiKey) return { ok: false, message: '先填写 API Key' }
    if (impl.requiresBaseUrl && !connector.baseUrl) return { ok: false, message: '先填写 Base URL' }
    return await impl.testCapability(connector, {
      capability: parsed.data.capability as Capability,
      model: parsed.data.model,
      mode: parsed.data.mode,
    })
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) }
  }
}
