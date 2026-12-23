'use client'

import { useOptimistic, useTransition } from 'react'
import { toast } from 'sonner'
import { setConnectorEnabled } from './actions'

export function EnabledToggle({ id, enabled }: { id: string; enabled: boolean }) {
  const [optimistic, setOptimistic] = useOptimistic(enabled)
  const [, startTransition] = useTransition()

  return (
    <button
      type="button"
      role="switch"
      aria-label="启用连接器"
      aria-checked={optimistic}
      onClick={() =>
        startTransition(async () => {
          const next = !optimistic
          setOptimistic(next)
          try {
            await setConnectorEnabled(id, next)
          } catch (e) {
            toast.error(e instanceof Error ? e.message : '切换失败')
          }
        })
      }
      className={`relative h-5 w-9 rounded-full transition-colors ${optimistic ? 'bg-primary' : 'bg-neutral-300'}`}
    >
      <span
        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${optimistic ? 'left-4.5' : 'left-0.5'}`}
      />
    </button>
  )
}
