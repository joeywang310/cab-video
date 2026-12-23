'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { MaskedImage } from '@/components/masked-image'
import { formatTime } from '@/lib/format'
import { MAX_VIDEO_CLIPS, VIDEO_STATUS_LABEL, type VideoJob, type VideoJobStatus } from '@/lib/video/types'
import { cancelVideoJob, createVideoJob } from '../video-actions'

export type VideoSourceImage = { assetId: string; shotIndex: number; thumbUrl: string }

const BADGE: Record<VideoJobStatus, string> = {
  pending: 'bg-amber-100 text-amber-800',
  claimed: 'bg-blue-100 text-blue-800',
  done: 'bg-green-100 text-green-800',
  failed: 'bg-red-100 text-red-700',
  cancelled: 'bg-neutral-100 text-neutral-500',
}

/** 套图页「生成视频」：挑图 → 写描述 → 进队列，Muse 定时来取，做好后在这里播放和下载 */
export function VideoPanel({
  seriesId,
  images,
  defaultPrompt,
  jobs,
}: {
  seriesId: string
  images: VideoSourceImage[]
  defaultPrompt: string
  jobs: VideoJob[]
}) {
  const router = useRouter()
  const [selected, setSelected] = useState<string[]>([])
  const [prompt, setPrompt] = useState(defaultPrompt)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [stitch, setStitch] = useState(true)
  const [pending, startTransition] = useTransition()
  const active = jobs.some((j) => j.status === 'pending' || j.status === 'claimed')

  // 有任务在排队或处理中时，每 30 秒刷新一次状态
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => router.refresh(), 30_000)
    return () => clearInterval(t)
  }, [active, router])

  function toggle(id: string) {
    setSelected((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id)
      if (prev.length >= MAX_VIDEO_CLIPS) {
        toast.error(`最多选 ${MAX_VIDEO_CLIPS} 张`)
        return prev
      }
      return [...prev, id]
    })
  }

  function submit() {
    startTransition(async () => {
      const res = await createVideoJob({
        seriesId,
        assetIds: selected,
        prompt,
        clipNotes: selected.map((id) => notes[id] ?? ''),
        stitch: selected.length > 1 && stitch,
      })
      if (res.error) toast.error(res.error)
      else {
        toast.success('已提交，等 Muse 来取')
        setSelected([])
        setNotes({})
      }
    })
  }

  function cancel(id: string) {
    startTransition(async () => {
      const res = await cancelVideoJob(id)
      if (res.error) toast.error(res.error)
      else toast.success('已取消')
    })
  }

  return (
    <details className="card mb-6 p-4 text-sm" open>
      <summary className="cursor-pointer font-medium">
        生成视频
        {active && <span className="ml-2 font-normal text-blue-700">有任务在排队 / 处理中</span>}
      </summary>

      <div className="mt-3 flex flex-col gap-4">
        <p className="text-xs leading-relaxed text-neutral-500">
          挑 1–{MAX_VIDEO_CLIPS} 张图，每张做成一段约 10 秒的竖屏视频（时长固定，带自动配的音效 / 音乐，不能指定歌曲）。
          提交后进队列，由 Muse 定时来取，所以可能要等一会儿到一小时；做好后会出现在下面，可以直接播放和下载。
        </p>

        {images.length ? (
          <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2">
            {images.map((img) => {
              const order = selected.indexOf(img.assetId)
              const on = order >= 0
              return (
                <button
                  aria-pressed={on}
                  aria-label={`${on ? '取消选择' : '选择'}分镜 ${img.shotIndex}`}
                  key={img.assetId}
                  type="button"
                  onClick={() => toggle(img.assetId)}
                  className={`relative overflow-hidden rounded border-2 ${on ? 'border-neutral-900' : 'border-transparent opacity-80 hover:opacity-100'}`}
                  title={`第 ${img.shotIndex} 张`}
                >
                  <MaskedImage src={img.thumbUrl} alt={`第 ${img.shotIndex} 张`} className="aspect-[2/3] w-full" />
                  <span className="absolute top-1 left-1 rounded bg-black/60 px-1 text-[10px] text-white">
                    {img.shotIndex}
                  </span>
                  <span className="block py-1 text-xs">{on ? '已选 · 取消' : '选择此图'}</span>
                  {on && (
                    <span className="absolute top-1 right-1 flex size-5 items-center justify-center rounded-full bg-neutral-900 text-[11px] text-white">
                      {order + 1}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        ) : (
          <p className="text-neutral-500">这组套图还没有出好的图，先生成图片再来做视频</p>
        )}

        {selected.length > 0 && (
          <div className="flex flex-col gap-2">
            <p className="label">每段补充说明（可选，按选中顺序）</p>
            {selected.map((id, i) => {
              const img = images.find((x) => x.assetId === id)
              return (
                <div key={id} className="flex items-center gap-2">
                  <span className="w-20 shrink-0 text-xs text-neutral-500">
                    第 {i + 1} 段（图 {img?.shotIndex}）
                  </span>
                  <input
                    className="input"
                    value={notes[id] ?? ''}
                    maxLength={300}
                    placeholder="例如：慢慢转头看镜头，微笑"
                    onChange={(e) => setNotes((n) => ({ ...n, [id]: e.target.value }))}
                  />
                </div>
              )
            })}
          </div>
        )}

        <div>
          <label className="label" htmlFor="videoPrompt">
            视频描述（所有片段共用）
          </label>
          <textarea
            id="videoPrompt"
            className="input min-h-24"
            value={prompt}
            maxLength={2000}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </div>

        <div className="flex items-center gap-4">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={stitch}
              disabled={selected.length < 2}
              onChange={(e) => setStitch(e.target.checked)}
            />
            拼成一条
          </label>
          <button
            type="button"
            className="btn-primary"
            disabled={pending || !selected.length || !prompt.trim()}
            onClick={submit}
          >
            {pending ? '提交中…' : `提交视频任务（${selected.length} 段）`}
          </button>
        </div>

        {jobs.length > 0 && (
          <div className="flex flex-col gap-3 border-t border-neutral-200 pt-3">
            <div className="flex items-center justify-between">
              <p className="font-medium">视频任务</p>
              <button
                type="button"
                className="text-xs text-neutral-500 hover:text-neutral-900"
                onClick={() => router.refresh()}
              >
                刷新状态
              </button>
            </div>
            {jobs.map((job) => (
              <div key={job.id} className="flex flex-col gap-2 rounded border border-neutral-200 p-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className={`rounded px-1.5 py-0.5 ${BADGE[job.status]}`}>{VIDEO_STATUS_LABEL[job.status]}</span>
                  <span className="text-neutral-500">
                    {job.sourceAssetIds.length} 段{job.stitch && job.sourceAssetIds.length > 1 ? ' · 拼成一条' : ''} ·
                    提交于 {formatTime(job.createdAt)}
                    {job.finishedAt && ` · 结束于 ${formatTime(job.finishedAt)}`}
                  </span>
                  {job.status === 'pending' && (
                    <button
                      type="button"
                      className="ml-auto text-red-600 hover:underline"
                      disabled={pending}
                      onClick={() => cancel(job.id)}
                    >
                      取消
                    </button>
                  )}
                </div>
                {job.error && <p className="text-xs text-red-600">{job.error}</p>}
                {job.status === 'done' && job.videoUrl && (
                  <div className="flex items-end gap-3">
                    <video
                      src={job.videoUrl}
                      poster={job.coverUrl ?? undefined}
                      controls
                      playsInline
                      preload="metadata"
                      className="max-h-[480px] w-auto max-w-[270px] rounded bg-black"
                    />
                    {job.videoDownloadUrl && (
                      <a href={job.videoDownloadUrl} className="btn" download>
                        下载视频
                      </a>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </details>
  )
}
