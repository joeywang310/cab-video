'use client'

import { useState, useTransition } from 'react'
import type { TestResult } from '@/lib/connectors/types'
import { testConnector } from './actions'

export function TestButton({
  id,
  onModels,
}: {
  id: string
  onModels?: (models: string[]) => void
}) {
  const [result, setResult] = useState<TestResult | null>(null)
  const [pending, startTransition] = useTransition()

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        className="btn"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const r = await testConnector(id)
            setResult(r)
            if (r.models?.length) onModels?.(r.models)
          })
        }
      >
        {pending ? '测试中…' : '测试连接'}
      </button>
      {result && <p className={`text-xs ${result.ok ? 'text-green-700' : 'text-red-600'}`}>{result.message}</p>}
    </div>
  )
}
