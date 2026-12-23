import 'server-only'
import { editorAccess, offline } from '@/lib/access'
import { requireOwner } from '@/lib/auth'
import { decryptSecret, encryptSecret } from '@/lib/crypto'
import { getDriver } from './drivers'
import {
  deleteLocalConnector,
  getLocalConnector,
  getLocalResolvedConnector,
  listLocalConnectors,
  saveLocalConnector,
  setLocalConnectorEnabled,
  setLocalDefaultConnector,
  type SaveConnectorInput,
} from './local-store'
import { CAPABILITIES, DEFAULTABLE } from './types'
import type { Capability, Connector, DefaultableCapability, ResolvedConnector } from './types'

const PUBLIC_COLUMNS =
  'id, name, driver, capabilities, base_url, api_key_last4, models, config, enabled, default_for, created_at, updated_at'

type Row = {
  id: string
  name: string
  driver: Connector['driver']
  capabilities: Connector['capabilities']
  base_url: string | null
  api_key_last4: string | null
  models: Connector['models']
  config: Connector['config']
  enabled: boolean
  default_for: string[] | null
  created_at: string
  updated_at: string
}

function toConnector(row: Row): Connector {
  return {
    id: row.id,
    name: row.name,
    driver: row.driver,
    // 早期版本存过已废弃的能力名，读的时候丢掉
    capabilities: row.capabilities.filter((c): c is Connector['capabilities'][number] =>
      (CAPABILITIES as readonly string[]).includes(c),
    ),
    baseUrl: row.base_url,
    apiKeyLast4: row.api_key_last4,
    models: row.models ?? {},
    config: row.config ?? {},
    enabled: row.enabled,
    defaultFor: (row.default_for ?? []).filter((c): c is DefaultableCapability =>
      (DEFAULTABLE as readonly string[]).includes(c),
    ),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export async function listConnectors(): Promise<Connector[]> {
  if (offline) {
    await editorAccess()
    return listLocalConnectors()
  }
  const { supabase } = await requireOwner()
  const { data, error } = await supabase
    .from('ai_connectors')
    .select(PUBLIC_COLUMNS)
    .order('created_at', { ascending: true })
  if (error) throw error
  return (data as Row[]).map(toConnector)
}

export async function getConnector(id: string): Promise<Connector | null> {
  if (offline) {
    await editorAccess()
    return getLocalConnector(id)
  }
  const { supabase } = await requireOwner()
  const { data, error } = await supabase
    .from('ai_connectors')
    .select(PUBLIC_COLUMNS)
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  return data ? toConnector(data as Row) : null
}

/** 带解密后的 API Key，只能在服务端调用驱动时使用，不要传给客户端 */
export async function getResolvedConnector(id: string): Promise<ResolvedConnector | null> {
  if (offline) {
    await editorAccess()
    return getLocalResolvedConnector(id)
  }
  const { supabase } = await requireOwner()
  const { data, error } = await supabase
    .from('ai_connectors')
    .select(`${PUBLIC_COLUMNS}, api_key_enc`)
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  if (!data) return null
  const { api_key_enc, ...row } = data as Row & { api_key_enc: string | null }
  return { ...toConnector(row), apiKey: api_key_enc ? decryptSecret(api_key_enc) : null }
}

export async function upsertConnectorRecord(input: SaveConnectorInput): Promise<void> {
  if (offline) {
    await editorAccess()
    await saveLocalConnector(input)
    return
  }
  const { supabase } = await requireOwner()
  const row: Record<string, unknown> = {
    name: input.name,
    driver: input.driver,
    capabilities: input.capabilities,
    base_url: input.baseUrl,
    models: input.models,
    config: input.config,
    enabled: input.enabled,
  }
  if (input.clearApiKey) {
    row.api_key_enc = null
    row.api_key_last4 = null
  } else if (input.apiKey) {
    row.api_key_enc = encryptSecret(input.apiKey)
    row.api_key_last4 = input.apiKey.slice(-4)
  }
  const { error } = input.id
    ? await supabase.from('ai_connectors').update(row).eq('id', input.id)
    : await supabase.from('ai_connectors').insert(row)
  if (error) throw new Error(`保存失败：${error.message}`)
}

export async function deleteConnectorRecord(id: string): Promise<void> {
  if (offline) {
    await editorAccess()
    await deleteLocalConnector(id)
    return
  }
  const { supabase } = await requireOwner()
  const { error } = await supabase.from('ai_connectors').delete().eq('id', id)
  if (error) throw new Error(`删除失败：${error.message}`)
}

export async function setConnectorEnabledRecord(id: string, enabled: boolean): Promise<void> {
  if (offline) {
    await editorAccess()
    await setLocalConnectorEnabled(id, enabled)
    return
  }
  const { supabase } = await requireOwner()
  const { error } = await supabase.from('ai_connectors').update({ enabled }).eq('id', id)
  if (error) throw new Error(`更新失败：${error.message}`)
}

export async function setDefaultConnectorRecord(
  id: string,
  capability: DefaultableCapability,
  on: boolean,
): Promise<void> {
  if (offline) {
    await editorAccess()
    await setLocalDefaultConnector(id, capability, on)
    return
  }
  const { supabase } = await requireOwner()
  if (on) {
    const { data, error } = await supabase
      .from('ai_connectors')
      .select('enabled, capabilities')
      .eq('id', id)
      .single()
    if (error) throw new Error(`读取连接器失败：${error.message}`)
    if (!data.enabled) throw new Error('已停用的连接器不能设为默认，先启用它')
    if (!(data.capabilities as string[]).includes(capability)) throw new Error('这个连接器没有开启这项能力')
  }
  const { error } = await supabase.rpc('set_default_connector', { p_id: id, p_capability: capability, p_on: on })
  if (error) {
    if (/set_default_connector|function .* does not exist|PGRST202/i.test(error.message)) {
      throw new Error('数据库还没执行迁移 0014_connector_defaults.sql')
    }
    throw new Error(`设置默认失败：${error.message}`)
  }
}

/** 每项能力需要驱动实现的方法：手动连接器没有 API，不能用来识图、写文案 */
const NEEDS: Record<DefaultableCapability, 'generateImage' | 'describeImage' | 'generateText' | null> = {
  image: null,
  vision: 'describeImage',
  text: 'generateText',
}

/**
 * 页面下拉框用的连接器列表：只留启用的、开了这项能力的，默认的排第一个。
 * 下拉框都用 useState(list[0]?.id) 预选，排好序就自动选中默认。
 */
export function connectorsFor(
  connectors: Connector[],
  capability: DefaultableCapability,
  options: { requireApi?: boolean } = {},
): Connector[] {
  const method = options.requireApi && capability === 'image' ? 'generateImage' : NEEDS[capability]
  return connectors
    .filter((c) => c.enabled && c.capabilities.includes(capability as Capability))
    .filter((c) => !method || Boolean(getDriver(c.driver)[method]))
    .sort((a, b) => Number(b.defaultFor.includes(capability)) - Number(a.defaultFor.includes(capability)))
}
