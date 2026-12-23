'use client'

import { useOptimistic, useTransition } from 'react'
import { toast } from 'sonner'
import { CAPABILITY_LABELS, DEFAULTABLE, type Connector, type DefaultableCapability } from '@/lib/connectors/types'
import { cn } from '@/lib/utils'
import { setDefaultConnector } from './actions'

export function DefaultButtons({ connector }: { connector: Connector }) {
  const [optimistic, setOptimistic] = useOptimistic(connector.defaultFor)
  const [pending, startTransition] = useTransition()
  const caps = DEFAULTABLE.filter((c) => connector.capabilities.includes(c))
  if (!caps.length) return null

  function toggle(cap: DefaultableCapability) {
    const on = !optimistic.includes(cap)
    startTransition(async () => {
      setOptimistic(on ? [...optimistic, cap] : optimistic.filter((c) => c !== cap))
      try {
        await setDefaultConnector(connector.id, cap, on)
        toast.success(
          on
            ? `「${connector.name}」设为默认${CAPABILITY_LABELS[cap]}连接器`
            : `已取消默认${CAPABILITY_LABELS[cap]}`,
        )
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e))
      }
    })
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      <span className="text-xs text-neutral-400">默认用于</span>
      {caps.map((cap) => {
        const active = optimistic.includes(cap)
        return (
          <button
            key={cap}
            type="button"
            disabled={pending || (!connector.enabled && !active)}
            title={
              !connector.enabled && !active
                ? '已停用的连接器不能设为默认'
                : active
                  ? `点击取消默认${CAPABILITY_LABELS[cap]}`
                  : `设为默认${CAPABILITY_LABELS[cap]}连接器，其他连接器的这项默认会被取消`
            }
            onClick={() => toggle(cap)}
            className={cn(
              'rounded-full border px-2 py-0.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40',
              active
                ? 'border-primary bg-primary text-white'
                : 'border-neutral-300 text-neutral-600 hover:border-neutral-500',
            )}
          >
            {active ? '★ ' : ''}
            {CAPABILITY_LABELS[cap]}
            {connector.models[cap] ? ` · ${connector.models[cap]}` : ''}
          </button>
        )
      })}
    </div>
  )
}
