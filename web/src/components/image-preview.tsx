'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

export type PreviewImage = {
  url: string
  thumbUrl?: string
  /** 下载地址，带 Content-Disposition；没有就不显示下载按钮 */
  downloadUrl?: string
  caption?: string
}

type OpenPreview = (images: PreviewImage[], index?: number) => void

const PreviewContext = createContext<OpenPreview | null>(null)

/**
 * 全局图片预览。放在布局里，任何地方用 usePreview() 打开。
 * 原生 <dialog>：Esc 关闭、焦点锁定由浏览器处理。
 */
export function ImagePreviewProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ images: PreviewImage[]; index: number } | null>(null)
  const open = useCallback<OpenPreview>((images, index = 0) => {
    if (images.length) setState({ images, index: Math.min(Math.max(index, 0), images.length - 1) })
  }, [])

  return (
    <PreviewContext.Provider value={open}>
      {children}
      {state && (
        <Viewer
          images={state.images}
          index={state.index}
          onIndex={(index) => setState((s) => (s ? { ...s, index } : s))}
          onClose={() => setState(null)}
        />
      )}
    </PreviewContext.Provider>
  )
}

export function usePreview() {
  const open = useContext(PreviewContext)
  if (!open) throw new Error('usePreview 必须在 ImagePreviewProvider 里使用')
  return open
}

/** 点击打开预览的缩略图按钮，给服务端组件用 */
export function PreviewTrigger({
  images,
  index = 0,
  className,
  children,
}: {
  images: PreviewImage[]
  index?: number
  className?: string
  children: ReactNode
}) {
  const open = usePreview()
  return (
    <button type="button" className={className} onClick={() => open(images, index)}>
      {children}
    </button>
  )
}

function Viewer({
  images,
  index,
  onIndex,
  onClose,
}: {
  images: PreviewImage[]
  index: number
  onIndex: (i: number) => void
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [loaded, setLoaded] = useState(false)
  // 拖动中关掉过渡动画，否则图片会跟不上鼠标
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null)

  const image = images[index]
  const multi = images.length > 1

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  function go(i: number) {
    if (i < 0 || i >= images.length) return
    setZoom(1)
    setOffset({ x: 0, y: 0 })
    setLoaded(false)
    onIndex(i)
  }

  function setZoomClamped(z: number) {
    const next = Math.min(Math.max(z, 1), 5)
    setZoom(next)
    if (next === 1) setOffset({ x: 0, y: 0 })
  }

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') go(index - 1)
        if (e.key === 'ArrowRight') go(index + 1)
        if (e.key === '+' || e.key === '=') setZoomClamped(zoom + 0.5)
        if (e.key === '-') setZoomClamped(zoom - 0.5)
        if (e.key === '0') setZoomClamped(1)
      }}
      // 点空白处关闭：点击落在 dialog 本身就是点了背景
      onClick={(e) => e.target === e.currentTarget && zoom === 1 && dialogRef.current?.close()}
      className="m-0 h-dvh max-h-none w-dvw max-w-none overflow-hidden bg-black/90 p-0 text-white backdrop:bg-black/60"
    >
      <div
        className="absolute inset-0 flex items-center justify-center"
        onClick={(e) => e.target === e.currentTarget && zoom === 1 && dialogRef.current?.close()}
        onWheel={(e) => setZoomClamped(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15))}
        onPointerDown={(e) => {
          if (zoom === 1) return
          drag.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y }
          setDragging(true)
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (!drag.current) return
          setOffset({ x: drag.current.ox + e.clientX - drag.current.x, y: drag.current.oy + e.clientY - drag.current.y })
        }}
        onPointerUp={() => {
          drag.current = null
          setDragging(false)
        }}
      >
        {!loaded && <span className="absolute text-sm text-white/60">加载中…</span>}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          key={image.url}
          src={image.url}
          alt={image.caption ?? ''}
          draggable={false}
          onLoad={() => setLoaded(true)}
          onDoubleClick={() => setZoomClamped(zoom === 1 ? 2 : 1)}
          className={`max-h-[calc(100dvh-8rem)] max-w-[calc(100dvw-1rem)] md:max-h-[calc(100dvh-7rem)] md:max-w-[calc(100dvw-8rem)] object-contain select-none ${
            zoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'
          } ${loaded ? 'opacity-100' : 'opacity-0'}`}
          style={{
            transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})`,
            transition: dragging ? 'none' : 'transform 120ms ease-out',
          }}
        />
      </div>

      {multi && index > 0 && <NavButton side="left" onClick={() => go(index - 1)} />}
      {multi && index < images.length - 1 && <NavButton side="right" onClick={() => go(index + 1)} />}

      <div className="absolute inset-x-0 top-0 flex items-center gap-3 bg-gradient-to-b from-black/70 to-transparent px-3 py-2 text-sm md:px-5 md:py-3">
        {multi && <span className="text-white/70">{index + 1} / {images.length}</span>}
        {image.caption && <span className="min-w-0 flex-1 truncate text-white/90">{image.caption}</span>}
        <div className="ml-auto flex items-center gap-1">
          <ToolButton label="缩小" onClick={() => setZoomClamped(zoom - 0.5)} disabled={zoom <= 1}>−</ToolButton>
          <button
            type="button"
            className="w-12 rounded px-1 py-1 text-center text-xs text-white/80 hover:bg-white/10"
            title="还原（0）"
            onClick={() => setZoomClamped(1)}
          >
            {Math.round(zoom * 100)}%
          </button>
          <ToolButton label="放大" onClick={() => setZoomClamped(zoom + 0.5)} disabled={zoom >= 5}>＋</ToolButton>
          {image.downloadUrl && (
            <a href={image.downloadUrl} className="ml-2 rounded px-2.5 py-1 text-xs hover:bg-white/10">
              下载
            </a>
          )}
          <ToolButton label="关闭（Esc）" onClick={() => dialogRef.current?.close()}>✕</ToolButton>
        </div>
      </div>

      {multi && (
        <div className="absolute inset-x-0 bottom-0 flex justify-center gap-2 overflow-x-auto bg-gradient-to-t from-black/70 to-transparent px-4 pt-6 pb-4">
          {images.map((img, i) => (
            <button
              key={img.url}
              type="button"
              onClick={() => go(i)}
              className={`h-14 w-11 shrink-0 overflow-hidden rounded ring-2 ${
                i === index ? 'ring-white' : 'opacity-60 ring-transparent hover:opacity-100'
              }`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={img.thumbUrl ?? img.url} alt="" loading="lazy" className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </dialog>
  )
}

function ToolButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-8 w-8 items-center justify-center rounded text-base hover:bg-white/10 disabled:opacity-30"
    >
      {children}
    </button>
  )
}

function NavButton({ side, onClick }: { side: 'left' | 'right'; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={side === 'left' ? '上一张（←）' : '下一张（→）'}
      onClick={onClick}
      className={`absolute top-1/2 flex h-10 w-10 -translate-y-1/2 md:h-12 md:w-12 items-center justify-center rounded-full bg-white/10 text-2xl hover:bg-white/20 ${
        side === 'left' ? 'left-2 md:left-5' : 'right-2 md:right-5'
      }`}
    >
      {side === 'left' ? '‹' : '›'}
    </button>
  )
}
