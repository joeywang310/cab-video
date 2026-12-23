'use client'

import { useTransition } from 'react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/confirm'
import { deleteConnector } from './actions'

export function DeleteConnectorButton({
  id,
  name,
  className = 'btn-danger',
}: {
  id: string
  name: string
  className?: string
}) {
  const confirm = useConfirm()
  const [pending, startTransition] = useTransition()

  return (
    <button
      type="button"
      className={className}
      disabled={pending}
      onClick={async () => {
        const ok = await confirm({
          title: `删除连接器「${name}」？`,
          description: '删除后无法在工作台继续选用该连接器。',
          destructive: true,
        })
        if (!ok) return
        startTransition(async () => {
          const res = await deleteConnector(id)
          if (res?.error) toast.error(res.error)
        })
      }}
    >
      {pending ? '删除中…' : '删除'}
    </button>
  )
}
