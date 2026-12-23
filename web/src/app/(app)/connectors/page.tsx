import Link from 'next/link'
import { Suspense } from 'react'
import { PageHead } from '@/components/page-head'
import { offline } from '@/lib/access'
import { DRIVER_META } from '@/lib/connectors/meta'
import { listConnectors } from '@/lib/connectors/repo'
import { CAPABILITY_LABELS, DEFAULTABLE } from '@/lib/connectors/types'
import { DefaultButtons } from './default-buttons'
import { DeleteConnectorButton } from './delete-button'
import { EnabledToggle } from './enabled-toggle'
import { TestButton } from './test-button'

export default function ConnectorsPage() {
  return (
    <div className="max-w-5xl">
      <PageHead
        title="AI 连接器"
        description={
          offline
            ? '管理本地加密保存的文本、识图和图片模型，支持拉取模型列表、单项能力测试和指定默认连接器。'
            : '管理图片、识图和文本模型，分别指定默认连接器。'
        }
        href="/connectors/new"
        action="新建连接器"
      />
      <Suspense fallback={<p className="text-sm text-neutral-500">加载中…</p>}>
        <ConnectorList />
      </Suspense>
    </div>
  )
}

async function ConnectorList() {
  const connectors = await listConnectors()

  if (connectors.length === 0) {
    return (
      <div className="card p-10 text-center text-sm text-neutral-500">
        还没有 AI 连接器。点击右上角「新建连接器」，支持 OpenAI 兼容接口（DeepSeek / 通义千问 / 智谱 / OpenRouter）、Claude（Anthropic）或手动驱动。
      </div>
    )
  }

  const summary = DEFAULTABLE.map((cap) => ({
    cap,
    connector: connectors.find((c) => c.enabled && c.defaultFor.includes(cap)),
  }))

  return (
    <>
      <div className="mb-4 flex flex-wrap gap-2 text-xs">
        {summary.map(({ cap, connector }) => (
          <span
            key={cap}
            className={`rounded-md border px-2.5 py-1 wrap-anywhere ${
              connector ? 'border-neutral-300 bg-white text-neutral-700' : 'border-dashed border-neutral-300 text-neutral-400'
            }`}
          >
            默认{CAPABILITY_LABELS[cap]}：
            {connector ? (
              <>
                {connector.name}
                {connector.models[cap] && <span className="text-neutral-400"> · {connector.models[cap]}</span>}
              </>
            ) : (
              '未设置，用列表里第一个'
            )}
          </span>
        ))}
      </div>
      <div className="card divide-y divide-neutral-200">
        {connectors.map((c) => (
          <div key={c.id} className="flex flex-wrap items-start gap-x-6 gap-y-3 p-4">
            <div className="w-full min-w-0 wrap-anywhere lg:w-auto lg:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Link href={`/connectors/${c.id}`} className="font-medium hover:underline">
                  {c.name}
                </Link>
                <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs text-neutral-600">
                  {DRIVER_META[c.driver].label}
                </span>
                {c.capabilities.map((cap) => (
                  <span key={cap} className="rounded border border-neutral-200 px-1.5 py-0.5 text-xs text-neutral-600">
                    {CAPABILITY_LABELS[cap]}
                    {c.models[cap] ? ` · ${c.models[cap]}` : ''}
                  </span>
                ))}
              </div>
              <div className="mt-1 truncate text-xs text-neutral-500">
                {c.baseUrl ?? c.config.website ?? (c.driver === 'anthropic' ? 'api.anthropic.com' : '—')}
                {c.apiKeyLast4 && <span className="ml-3 font-mono">****{c.apiKeyLast4}</span>}
              </div>
              <DefaultButtons connector={c} />
            </div>
            <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto">
              <TestButton id={c.id} />
              <EnabledToggle id={c.id} enabled={c.enabled} />
              <Link href={`/connectors/${c.id}`} className="btn">
                编辑
              </Link>
              <DeleteConnectorButton id={c.id} name={c.name} />
            </div>
          </div>
        ))}
      </div>
    </>
  )
}
