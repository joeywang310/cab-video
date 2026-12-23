'use client'

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { cn } from '@/lib/utils'

export type ConfirmOptions = {
  title: string
  /** 补充说明，可以多行；数组里每项一段 */
  description?: string | string[]
  confirmText?: string
  cancelText?: string
  /** 删除这类不可逆操作，按钮标红 */
  destructive?: boolean
}

type Confirm = (options: ConfirmOptions) => Promise<boolean>

const ConfirmContext = createContext<Confirm | null>(null)

/**
 * 替代浏览器的 confirm()：样式统一、不阻塞页面。
 * 用法：const confirm = useConfirm(); if (!(await confirm({ title: '删除？' }))) return
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [options, setOptions] = useState<ConfirmOptions | null>(null)
  const resolver = useRef<((ok: boolean) => void) | null>(null)

  const confirm = useCallback<Confirm>((opts) => {
    // 上一个还没答就又弹了一个：按取消处理
    resolver.current?.(false)
    setOptions(opts)
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve
    })
  }, [])

  function settle(ok: boolean) {
    resolver.current?.(ok)
    resolver.current = null
    setOptions(null)
  }

  const lines = options?.description
    ? (Array.isArray(options.description) ? options.description : [options.description]).filter(Boolean)
    : []

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <AlertDialog open={options !== null} onOpenChange={(open) => !open && settle(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{options?.title}</AlertDialogTitle>
            {lines.length > 0 && (
              <AlertDialogDescription asChild>
                <div className="flex flex-col gap-1.5">
                  {lines.map((line) => (
                    <p key={line}>{line}</p>
                  ))}
                </div>
              </AlertDialogDescription>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => settle(false)}>{options?.cancelText ?? '取消'}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => settle(true)}
              className={cn(options?.destructive && 'bg-destructive text-white hover:bg-destructive/90')}
            >
              {options?.confirmText ?? (options?.destructive ? '删除' : '确定')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ConfirmContext.Provider>
  )
}

export function useConfirm() {
  const confirm = useContext(ConfirmContext)
  if (!confirm) throw new Error('useConfirm 必须在 ConfirmProvider 里使用')
  return confirm
}
