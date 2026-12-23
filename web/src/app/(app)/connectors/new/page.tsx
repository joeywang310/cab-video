import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { ConnectorForm } from '../connector-form'

export const maxDuration = 300

export default function NewConnectorPage() {
  return (
    <div className="max-w-3xl">
      <div className="mb-4">
        <Link href="/connectors" className="inline-flex items-center gap-1.5 text-xs text-neutral-500 hover:text-primary">
          <ArrowLeft size={14} />
          返回 AI 连接器列表
        </Link>
      </div>
      <h1 className="mb-6 text-xl font-semibold">新建 AI 连接器</h1>
      <ConnectorForm />
    </div>
  )
}
