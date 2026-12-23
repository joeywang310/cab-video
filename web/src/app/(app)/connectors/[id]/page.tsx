import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'
import { ArrowLeft } from 'lucide-react'
import { getConnector } from '@/lib/connectors/repo'
import { ConnectorForm } from '../connector-form'

export const maxDuration = 300

export default function EditConnectorPage(props: { params: Promise<{ id: string }> }) {
  return (
    <div className="max-w-3xl">
      <div className="mb-4">
        <Link href="/connectors" className="inline-flex items-center gap-1.5 text-xs text-neutral-500 hover:text-primary">
          <ArrowLeft size={14} />
          返回 AI 连接器列表
        </Link>
      </div>
      <h1 className="mb-6 text-xl font-semibold">编辑 AI 连接器</h1>
      <Suspense fallback={<p className="text-sm text-neutral-500">加载中…</p>}>
        <EditForm params={props.params} />
      </Suspense>
    </div>
  )
}

async function EditForm({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const connector = /^[0-9a-f-]{36}$/i.test(id) ? await getConnector(id) : null
  if (!connector) notFound()
  return <ConnectorForm connector={connector} />
}
