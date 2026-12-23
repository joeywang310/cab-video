import 'server-only'
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { projectsRoot } from '@/lib/workspace/store'
import {
  CAPABILITIES,
  DEFAULTABLE,
  type Capability,
  type Connector,
  type DefaultableCapability,
  type DriverId,
  type ResolvedConnector,
} from './types'

type StoredRecord = {
  id: string
  name: string
  driver: DriverId
  capabilities: Capability[]
  baseUrl: string | null
  apiKeyEnc: string | null
  apiKeyLast4: string | null
  models: Partial<Record<Capability, string>>
  config: { website?: string }
  enabled: boolean
  defaultFor: DefaultableCapability[]
  createdAt: string
  updatedAt: string
}

const ALGORITHM = 'aes-256-gcm'

function storePath() {
  return path.join(projectsRoot(), '.connectors.json')
}

function keyPath() {
  return path.join(projectsRoot(), '.connector.key')
}

async function getLocalKey(): Promise<Buffer> {
  await mkdir(projectsRoot(), { recursive: true })
  try {
    const raw = (await readFile(keyPath(), 'utf8')).trim()
    const buf = Buffer.from(raw, 'base64')
    if (buf.byteLength === 32) return buf
  } catch {
    // create new key below
  }
  const key = randomBytes(32)
  await writeFile(keyPath(), key.toString('base64'), { encoding: 'utf8', mode: 0o600 })
  await chmod(keyPath(), 0o600).catch(() => {})
  return key
}

async function encryptLocal(plain: string): Promise<string> {
  const key = await getLocalKey()
  const iv = randomBytes(12)
  const cipher = createCipheriv(ALGORITHM, key, iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url')).join('.')
}

async function decryptLocal(payload: string): Promise<string> {
  const key = await getLocalKey()
  const [iv, tag, data] = payload.split('.').map((s) => Buffer.from(s, 'base64url'))
  const decipher = createDecipheriv(ALGORITHM, key, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
}

function toPublic(rec: StoredRecord): Connector {
  return {
    id: rec.id,
    name: rec.name,
    driver: rec.driver,
    capabilities: rec.capabilities.filter((c): c is Capability => (CAPABILITIES as readonly string[]).includes(c)),
    baseUrl: rec.baseUrl,
    apiKeyLast4: rec.apiKeyLast4,
    models: rec.models ?? {},
    config: rec.config ?? {},
    enabled: rec.enabled,
    defaultFor: (rec.defaultFor ?? []).filter((c): c is DefaultableCapability =>
      (DEFAULTABLE as readonly string[]).includes(c),
    ),
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
  }
}

async function readRecords(): Promise<StoredRecord[]> {
  try {
    const raw = await readFile(storePath(), 'utf8')
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed as StoredRecord[]
  } catch {
    // ignore missing file
  }
  return []
}

async function writeRecords(records: StoredRecord[]) {
  await mkdir(projectsRoot(), { recursive: true })
  await writeFile(storePath(), JSON.stringify(records, null, 2), { encoding: 'utf8', mode: 0o600 })
}

export async function listLocalConnectors(): Promise<Connector[]> {
  const records = await readRecords()
  return records.map(toPublic)
}

export async function getLocalConnector(id: string): Promise<Connector | null> {
  const records = await readRecords()
  const found = records.find((r) => r.id === id)
  return found ? toPublic(found) : null
}

export async function getLocalResolvedConnector(id: string): Promise<ResolvedConnector | null> {
  const records = await readRecords()
  const found = records.find((r) => r.id === id)
  if (!found) return null
  let apiKey: string | null = null
  if (found.apiKeyEnc) {
    try {
      apiKey = await decryptLocal(found.apiKeyEnc)
    } catch {
      apiKey = null
    }
  }
  return { ...toPublic(found), apiKey }
}

export type SaveConnectorInput = {
  id?: string
  name: string
  driver: DriverId
  capabilities: Capability[]
  baseUrl: string | null
  apiKey?: string
  clearApiKey?: boolean
  models: Partial<Record<Capability, string>>
  config: { website?: string }
  enabled: boolean
}

export async function saveLocalConnector(input: SaveConnectorInput): Promise<Connector> {
  const records = await readRecords()
  const now = new Date().toISOString()

  if (input.id) {
    const idx = records.findIndex((r) => r.id === input.id)
    if (idx < 0) throw new Error('连接器不存在')
    const prev = records[idx]
    let apiKeyEnc = prev.apiKeyEnc
    let apiKeyLast4 = prev.apiKeyLast4
    if (input.clearApiKey) {
      apiKeyEnc = null
      apiKeyLast4 = null
    } else if (input.apiKey) {
      apiKeyEnc = await encryptLocal(input.apiKey)
      apiKeyLast4 = input.apiKey.slice(-4)
    }
    // Drop defaultFor entries for capabilities that were unchecked or if disabled
    const keptDefaults = input.enabled
      ? prev.defaultFor.filter((c) => input.capabilities.includes(c))
      : []

    const next: StoredRecord = {
      ...prev,
      name: input.name,
      driver: input.driver,
      capabilities: input.capabilities,
      baseUrl: input.baseUrl,
      apiKeyEnc,
      apiKeyLast4,
      models: input.models,
      config: input.config,
      enabled: input.enabled,
      defaultFor: keptDefaults,
      updatedAt: now,
    }
    records[idx] = next
    await writeRecords(records)
    return toPublic(next)
  }

  const apiKeyEnc = input.apiKey && !input.clearApiKey ? await encryptLocal(input.apiKey) : null
  const apiKeyLast4 = input.apiKey && !input.clearApiKey ? input.apiKey.slice(-4) : null

  // If this is the first enabled connector offering a defaultable capability, auto-mark as default
  const autoDefaults: DefaultableCapability[] = []
  if (input.enabled) {
    for (const cap of DEFAULTABLE) {
      if (input.capabilities.includes(cap) && !records.some((r) => r.enabled && r.defaultFor.includes(cap))) {
        autoDefaults.push(cap)
      }
    }
  }

  const created: StoredRecord = {
    id: randomUUID(),
    name: input.name,
    driver: input.driver,
    capabilities: input.capabilities,
    baseUrl: input.baseUrl,
    apiKeyEnc,
    apiKeyLast4,
    models: input.models,
    config: input.config,
    enabled: input.enabled,
    defaultFor: autoDefaults,
    createdAt: now,
    updatedAt: now,
  }
  records.push(created)
  await writeRecords(records)
  return toPublic(created)
}

export async function deleteLocalConnector(id: string): Promise<void> {
  const records = await readRecords()
  const next = records.filter((r) => r.id !== id)
  await writeRecords(next)
}

export async function setLocalConnectorEnabled(id: string, enabled: boolean): Promise<void> {
  const records = await readRecords()
  const idx = records.findIndex((r) => r.id === id)
  if (idx < 0) throw new Error('连接器不存在')
  records[idx] = {
    ...records[idx],
    enabled,
    defaultFor: enabled ? records[idx].defaultFor : [],
    updatedAt: new Date().toISOString(),
  }
  await writeRecords(records)
}

export async function setLocalDefaultConnector(
  id: string,
  capability: DefaultableCapability,
  on: boolean,
): Promise<void> {
  const records = await readRecords()
  const target = records.find((r) => r.id === id)
  if (!target) throw new Error('连接器不存在')
  if (on) {
    if (!target.enabled) throw new Error('已停用的连接器不能设为默认，先启用它')
    if (!target.capabilities.includes(capability)) throw new Error('这个连接器没有开启这项能力')
  }
  const now = new Date().toISOString()
  for (const rec of records) {
    const has = rec.defaultFor.includes(capability)
    if (rec.id === id) {
      if (on && !has) {
        rec.defaultFor = [...rec.defaultFor, capability]
        rec.updatedAt = now
      } else if (!on && has) {
        rec.defaultFor = rec.defaultFor.filter((c) => c !== capability)
        rec.updatedAt = now
      }
    } else if (on && has) {
      rec.defaultFor = rec.defaultFor.filter((c) => c !== capability)
      rec.updatedAt = now
    }
  }
  await writeRecords(records)
}
