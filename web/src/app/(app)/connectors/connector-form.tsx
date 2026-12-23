'use client'

import { useActionState, useEffect, useRef, useState, useTransition } from 'react'
import { DRIVER_META } from '@/lib/connectors/meta'
import {
  CAPABILITIES,
  CAPABILITY_LABELS,
  DRIVERS,
  type Capability,
  type CapabilityTestResult,
  type Connector,
  type DriverId,
} from '@/lib/connectors/types'
import { fetchModels, saveConnector, testCapability, type FormState } from './actions'
import { DeleteConnectorButton } from './delete-button'
import { TestButton } from './test-button'

const MODEL_FIELDS: Record<Capability, string> = {
  text: 'modelText',
  image: 'modelImage',
  video: 'modelVideo',
  vision: 'modelVision',
}

const BASE_URL_SUGGESTIONS = [
  'https://api.deepseek.com/v1',
  'https://dashscope.aliyuncs.com/compatible-mode/v1',
  'https://open.bigmodel.cn/api/paas/v4',
  'https://openrouter.ai/api/v1',
  'https://api.openai.com/v1',
]

const TEST_HINTS: Record<Capability, string> = {
  text: '发一句极短对话，确认脚本编剧模型可用',
  vision: '发一张测试小图，确认素材识图模型可用',
  image: '真实生成一张图，会消耗厂商额度',
  video: '视频接口尚未接入',
}

function FieldError({ errors }: { errors?: string[] }) {
  return errors?.length ? <p className="field-error">{errors[0]}</p> : null
}

type TestState = { pending: boolean; result?: CapabilityTestResult }

export function ConnectorForm({ connector }: { connector?: Connector }) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(saveConnector, {})
  const [driver, setDriver] = useState<DriverId>(connector?.driver ?? 'openai_compatible')
  const [capabilities, setCapabilities] = useState<Capability[]>(connector?.capabilities ?? ['text', 'vision'])
  const [baseUrl, setBaseUrl] = useState(connector?.baseUrl ?? '')
  const [apiKey, setApiKey] = useState('')
  const [modelValues, setModelValues] = useState<Record<string, string>>(connector?.models ?? {})
  const [availableModels, setAvailableModels] = useState<string[] | null>(null)
  const [modelsError, setModelsError] = useState('')
  const [filter, setFilter] = useState('')
  const [target, setTarget] = useState<Capability | null>(null)
  const [tests, setTests] = useState<Partial<Record<Capability, TestState>>>({})
  const [, startTransition] = useTransition()
  const autoFetched = useRef(false)

  const meta = DRIVER_META[driver]
  const errors = state.fieldErrors ?? {}
  const supported = (cap: Capability) => meta.supportedCapabilities.includes(cap)
  const draft = { connectorId: connector?.id, driver, baseUrl, apiKey }
  const filtered = availableModels?.filter((m) => m.toLowerCase().includes(filter.trim().toLowerCase())) ?? []

  const refreshModels = () => {
    setModelsError('')
    startTransition(async () => {
      const res = await fetchModels(draft)
      if (res.error) {
        setModelsError(res.error)
        return
      }
      setAvailableModels(res.models ?? [])
    })
  }

  useEffect(() => {
    if (autoFetched.current) return
    if (!DRIVER_META[driver].allowsBaseUrl || (DRIVER_META[driver].requiresBaseUrl && !baseUrl)) return
    if (DRIVER_META[driver].requiresApiKey && !connector?.apiKeyLast4 && !apiKey) return
    autoFetched.current = true
    fetchModels({ connectorId: connector?.id, driver, baseUrl, apiKey }).then((res) => {
      if (res.error) setModelsError(res.error)
      else setAvailableModels(res.models ?? [])
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function changeDriver(next: DriverId) {
    setDriver(next)
    setAvailableModels(null)
    setTests({})
    setCapabilities((caps) => {
      const kept = caps.filter((c) => DRIVER_META[next].supportedCapabilities.includes(c))
      return kept.length ? kept : [DRIVER_META[next].supportedCapabilities[0]]
    })
  }

  function runTest(cap: Capability, mode?: 'generate' | 'edit') {
    setTests((t) => ({ ...t, [cap]: { pending: true } }))
    startTransition(async () => {
      const result = await testCapability({ ...draft, capability: cap, model: modelValues[cap], mode })
      setTests((t) => ({ ...t, [cap]: { pending: false, result } }))
    })
  }

  const isApi = driver !== 'manual'

  const gotHtml = [modelsError, ...Object.values(tests).map((t) => t?.result?.message)].some((m) =>
    /网页|不是 Claude 消息|没有拉到任何模型/.test(m ?? ''),
  )
  const trimmedBase = baseUrl.trim().replace(/\/+$/, '')
  const suggestedBaseUrl =
    !gotHtml || !trimmedBase
      ? null
      : driver === 'openai_compatible' && !/\/v\d+$/.test(trimmedBase)
        ? `${trimmedBase}/v1`
        : driver === 'anthropic' && /\/v1$/.test(trimmedBase)
          ? trimmedBase.replace(/\/v1$/, '')
          : null

  function applySuggestedBaseUrl(url: string) {
    setBaseUrl(url)
    setTests({})
    setModelsError('')
    setAvailableModels(null)
  }

  return (
    <form action={formAction} className="card flex flex-col gap-5 p-4 sm:p-6">
      {connector && <input type="hidden" name="id" value={connector.id} />}

      <div>
        <label className="label" htmlFor="name">
          名称
        </label>
        <input
          id="name"
          name="name"
          className="input"
          defaultValue={connector?.name}
          placeholder="例如：DeepSeek、通义千问、Claude、OpenRouter"
          required
        />
        <FieldError errors={errors.name} />
      </div>

      <div>
        <span className="label">驱动</span>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {DRIVERS.map((id) => (
            <label
              key={id}
              className={`cursor-pointer rounded-md border p-3 transition ${
                driver === id ? 'border-primary bg-violet-50/40' : 'border-neutral-200 hover:border-neutral-300'
              }`}
            >
              <input
                type="radio"
                name="driver"
                value={id}
                checked={driver === id}
                onChange={() => changeDriver(id)}
                className="sr-only"
              />
              <div className="text-sm font-medium">{DRIVER_META[id].label}</div>
              <div className="mt-1 text-xs leading-relaxed text-neutral-500">{DRIVER_META[id].description}</div>
            </label>
          ))}
        </div>
      </div>

      <div>
        <span className="label">能力</span>
        <div className="flex flex-wrap gap-4">
          {CAPABILITIES.map((cap) => (
            <label key={cap} className={`flex items-center gap-1.5 text-sm ${supported(cap) ? '' : 'text-neutral-400'}`}>
              <input
                type="checkbox"
                name="capabilities"
                value={cap}
                disabled={!supported(cap)}
                checked={capabilities.includes(cap)}
                onChange={(e) =>
                  setCapabilities((caps) => (e.target.checked ? [...caps, cap] : caps.filter((c) => c !== cap)))
                }
              />
              {CAPABILITY_LABELS[cap]}
            </label>
          ))}
        </div>
        <FieldError errors={errors.capabilities} />
      </div>

      {meta.allowsBaseUrl && (
        <div>
          <label className="label" htmlFor="baseUrl">
            Base URL{!meta.requiresBaseUrl && <span className="font-normal text-neutral-400">（可选）</span>}
          </label>
          <input
            id="baseUrl"
            name="baseUrl"
            className="input"
            list="base-url-suggestions"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder={driver === 'anthropic' ? '留空使用 https://api.anthropic.com' : 'https://api.deepseek.com/v1'}
          />
          {suggestedBaseUrl && (
            <div className="mt-1.5 flex items-center gap-2 rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">
              <span>这个地址返回的是网页，应该改成</span>
              <code className="font-mono">{suggestedBaseUrl}</code>
              <button
                type="button"
                className="ml-auto rounded bg-amber-800 px-2 py-0.5 text-white hover:bg-amber-700"
                onClick={() => applySuggestedBaseUrl(suggestedBaseUrl)}
              >
                一键改正
              </button>
            </div>
          )}
          <datalist id="base-url-suggestions">
            {driver === 'openai_compatible' && BASE_URL_SUGGESTIONS.map((u) => <option key={u} value={u} />)}
          </datalist>
          <FieldError errors={errors.baseUrl} />
        </div>
      )}

      {meta.requiresApiKey && (
        <div>
          <label className="label" htmlFor="apiKey">
            API Key
          </label>
          <input
            id="apiKey"
            name="apiKey"
            type="password"
            autoComplete="off"
            className="input font-mono"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={
              connector?.apiKeyLast4
                ? `已保存 ****${connector.apiKeyLast4}，留空则不修改`
                : driver === 'anthropic'
                  ? 'sk-ant-...'
                  : 'sk-...'
            }
          />
          <p className="hint">AES-256-GCM 加密存储，页面仅展示末 4 位。未保存也可直接拉模型和测试。</p>
          <FieldError errors={errors.apiKey} />
        </div>
      )}

      {driver === 'manual' && (
        <div>
          <label className="label" htmlFor="website">
            厂商网址（可选）
          </label>
          <input
            id="website"
            name="website"
            className="input"
            defaultValue={connector?.config.website ?? ''}
            placeholder="https://muse.ai"
          />
          <FieldError errors={errors.website} />
        </div>
      )}

      {capabilities.length > 0 && (
        <div className="rounded-md border border-neutral-200">
          <div className="flex items-center justify-between border-b border-neutral-200 bg-neutral-50 px-3 py-2">
            <span className="text-sm font-medium">模型与能力测试</span>
            {isApi && (
              <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={refreshModels}>
                {availableModels ? `刷新模型列表（${availableModels.length}）` : '拉取模型列表'}
              </button>
            )}
          </div>

          {isApi && modelsError && <p className="px-3 pt-2 text-xs text-red-600">{modelsError}</p>}

          {isApi && availableModels && (
            <div className="border-b border-neutral-200 px-3 py-2">
              <div className="mb-1.5 flex flex-wrap items-center gap-2">
                <input
                  className="input max-w-60 py-1 text-xs"
                  placeholder="筛选模型名，例如 deepseek、qwen、vl"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
                <select
                  aria-label="快速选择模型"
                  className="input max-w-64 py-1 font-mono text-xs"
                  value=""
                  onChange={(e) => {
                    const m = e.target.value
                    if (m) setModelValues((v) => ({ ...v, [target ?? capabilities[0]]: m }))
                  }}
                >
                  <option value="">下拉选择模型填入「{CAPABILITY_LABELS[target ?? capabilities[0]]}」…</option>
                  {filtered.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <span className="text-xs text-neutral-500">共 {filtered.length} 个</span>
              </div>
              <details open={filtered.length <= 16}>
                <summary className="cursor-pointer text-xs text-neutral-500 hover:text-neutral-800">
                  {filtered.length <= 16 ? '点击快捷填入模型' : `展开全部模型标签（${filtered.length} 个）`}
                </summary>
                <div className="mt-1.5 flex max-h-36 flex-wrap gap-1 overflow-y-auto pr-1">
                  {filtered.slice(0, 200).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className="rounded border border-neutral-200 px-1.5 py-0.5 font-mono text-xs hover:border-primary hover:bg-violet-50"
                      onClick={() => setModelValues((v) => ({ ...v, [target ?? capabilities[0]]: m }))}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </details>
            </div>
          )}

          <div className="divide-y divide-neutral-100">
            {capabilities.map((cap) => {
              const test = tests[cap]
              return (
                <div key={cap} className="px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="w-10 text-sm text-neutral-600">{CAPABILITY_LABELS[cap]}</span>
                    <input
                      id={MODEL_FIELDS[cap]}
                      name={MODEL_FIELDS[cap]}
                      className="input max-w-72 py-1 font-mono text-xs"
                      list="model-suggestions"
                      placeholder="模型名"
                      value={modelValues[cap] ?? ''}
                      onChange={(e) => setModelValues((v) => ({ ...v, [cap]: e.target.value }))}
                      onFocus={() => setTarget(cap)}
                    />
                    {isApi && (
                      <button
                        type="button"
                        className="btn py-1 text-xs"
                        disabled={test?.pending}
                        title={TEST_HINTS[cap]}
                        onClick={() => runTest(cap)}
                      >
                        {test?.pending ? '测试中…' : '测试'}
                      </button>
                    )}
                    {isApi && cap === 'image' && (
                      <button
                        type="button"
                        className="btn py-1 text-xs"
                        disabled={test?.pending}
                        title="发一张小图做一次改图测试，确认支持参考图生图，会消耗额度"
                        onClick={() => runTest(cap, 'edit')}
                      >
                        测改图
                      </button>
                    )}
                    <span className="text-xs text-neutral-400">{TEST_HINTS[cap]}</span>
                  </div>
                  {test?.result && (
                    <p className={`mt-1 pl-12 text-xs break-all ${test.result.ok ? 'text-green-700' : 'text-red-600'}`}>
                      {test.result.message}
                    </p>
                  )}
                </div>
              )
            })}
          </div>
          <datalist id="model-suggestions">
            {(availableModels ?? []).map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </div>
      )}

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="enabled" defaultChecked={connector?.enabled ?? true} />
        启用
      </label>

      {state.error && <p className="text-sm text-red-600">{state.error}</p>}

      <div className="sticky bottom-0 -mx-4 -mb-4 flex items-start gap-3 border-t border-neutral-200 bg-white/95 px-4 py-4 backdrop-blur sm:-mx-6 sm:-mb-6 sm:px-6">
        <button className="btn-primary" disabled={pending}>
          {pending ? '保存中…' : '保存'}
        </button>
        {connector && <TestButton id={connector.id} onModels={setAvailableModels} />}
        {connector && (
          <div className="ml-auto">
            <DeleteConnectorButton id={connector.id} name={connector.name} />
          </div>
        )}
      </div>
    </form>
  )
}
