'use client'

import { Eye, EyeOff } from 'lucide-react'
import { useCallback, useState, useSyncExternalStore, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * 图片遮挡：系统里的图按 NSFW 处理，缩略图默认模糊，点一下在原地显示原图。
 * 预览层（点开看大图）和用户自己刚选的本地图不遮挡，因为打开它本身就是明确的操作。
 *
 * 全局开关只存在内存里：刷新页面会恢复遮挡，避免下次打开时无意中看到。
 */

let revealAll = false
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot() {
  return revealAll
}

function getServerSnapshot() {
  return false
}

export function setRevealAll(next: boolean) {
  revealAll = next
  for (const listener of listeners) listener()
}

export function useRevealAll() {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}

/** 侧边栏里的「显示全部原图 / 恢复遮挡」 */
export function MaskToggle() {
  const all = useRevealAll()
  return (
    <button
      type="button"
      onClick={() => setRevealAll(!all)}
      aria-pressed={all}
      title={all ? '重新模糊所有缩略图' : '一次性显示所有缩略图，刷新页面后恢复遮挡'}
    >
      {all ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
      {all ? '恢复遮挡' : '显示全部原图'}
    </button>
  )
}

/**
 * 带遮挡的图片。尺寸由 className 控制（作用在外层，撑满父容器）。
 * 放在 <Link> 或 <button> 里也能用：点遮罩只显示原图，不会触发外层的跳转。
 */
export function MaskedImage({
  src,
  alt = '',
  className,
  imgClassName,
  lazy = true,
  children,
}: {
  src: string
  alt?: string
  /** 外层容器：控制尺寸和圆角 */
  className?: string
  /** 图片本身：默认撑满容器、裁剪铺满 */
  imgClassName?: string
  lazy?: boolean
  /** 遮罩以上的附加内容，例如张数角标 */
  children?: ReactNode
}) {
  const all = useRevealAll()
  const [revealed, setRevealed] = useState(false)
  const show = all || revealed

  const reveal = useCallback((e: React.MouseEvent | React.KeyboardEvent) => {
    // 外层可能是 Link 或 button，遮罩只负责显示原图
    e.preventDefault()
    e.stopPropagation()
    setRevealed(true)
  }, [])

  return (
    <span className={cn('relative block overflow-hidden', className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={alt}
        loading={lazy ? 'lazy' : undefined}
        // 模糊后边缘会透明，放大一点铺满，避免露出底色
        className={cn(
          'h-full w-full object-cover transition-[filter,transform] duration-200',
          !show && 'scale-110 blur-2xl',
          imgClassName,
        )}
      />
      {!show && (
        <span
          role="button"
          tabIndex={0}
          aria-label="显示原图"
          onClick={reveal}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') reveal(e)
          }}
          className="mask-cover absolute inset-0 grid cursor-pointer place-items-center"
        >
          <EyeOff aria-hidden size={17} />
        </span>
      )}
      {show && children}
    </span>
  )
}
