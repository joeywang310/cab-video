'use client'

import { styles } from '@/lib/catalog'
import { downscale, blobToDataUrl } from '@/lib/image-client'
import { Player, type PlayerRef } from '@remotion/player'
import { ArrowDown, ArrowUp, Clapperboard, Download, Images, Mic, Plus, RotateCcw, Save, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/confirm'
import { MaskedImage } from '@/components/masked-image'
import { Coast } from '@/lib/studio/coast'
import { draft } from '@/lib/draft'
import { demo, fps, projectSchema, timeline, type Project, type Scene, type Sound } from '@/lib/studio/model'
import { Movie } from '@/lib/studio/movie'

const motions = { push: '缓慢推进', pull: '缓慢拉远', pan: '向右平移', still: '固定镜头' }
const STAGE_LABELS: Record<string, string> = {
  queued: '排队中',
  preparing: '准备素材',
  voicing: '合成配音',
  bundling: '打包渲染环境',
  cover: '渲染封面',
  rendering: '渲染视频',
  done: '完成',
}

export function Editor({
  initial,
  speakers,
  images,
  storageKey,
  local,
}: {
  speakers: { id: string; name: string }[]
  initial: Project
  images: Record<string, string>
  storageKey: string
  local: boolean
}) {
  const [project, setProject] = useState(initial)
  const [index, setIndex] = useState(0)
  const [busy, setBusy] = useState('')
  const [sounds, setSounds] = useState<Record<string, Sound>>({})
  const [exportJob, setExportJob] = useState<{ id: string; stage: string; progress: number | null } | null>(null)
  const [downloadUrl, setDownloadUrl] = useState('')
  const player = useRef<PlayerRef>(null)
  const picker = useRef<HTMLDialogElement>(null)
  const confirm = useConfirm()
  const scene = project.scenes[index]
  const props = { project, images, sounds }
  const { shots, total, width, height } = timeline(props)
  const missing = shots.some((s) => s.scene.image.length === 36 && !images[s.scene.image])
  const needsVoice = project.voice !== 'off' && shots.some((s) => s.scene.text.trim() && !s.sound)

  useEffect(() => {
    const current = player.current
    if (!current) return
    function sync({ detail }: { detail: { frame: number } }) {
      const active = shots.findIndex((s) => detail.frame >= s.start && detail.frame < s.start + s.frames)
      if (active >= 0 && active !== index) setIndex(active)
    }
    current.addEventListener('frameupdate', sync)
    return () => current.removeEventListener('frameupdate', sync)
  }, [index, shots])

  // Resume an export job from before a page reload.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const id = sessionStorage.getItem(storageKey + ':export')
      if (id && !cancelled) setExportJob({ id, stage: '', progress: null })
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Async export job polling (studio export used to block the HTTP request).
  useEffect(() => {
    if (!exportJob) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const res = await fetch('/api/studio?id=' + exportJob!.id, { cache: 'no-store' })
        if (!res.ok || res.redirected) throw Error('导出任务不可用，请重新登录或检查本机服务')
        const result = await res.json()
        if (cancelled) return
        if (result.state === 'failed') throw Error(result.error || '导出失败，请检查本地 Chrome、语音与素材连接')
        if (result.state === 'cancelled') {
          sessionStorage.removeItem(storageKey + ':export')
          setExportJob(null)
          toast.info('导出已取消')
          return
        }
        if (result.state === 'ready') {
          sessionStorage.removeItem(storageKey + ':export')
          setExportJob(null)
          setDownloadUrl('/api/studio?id=' + exportJob!.id + '&download=1')
          toast.success('导出完成，请点击下载 MP4')
          return
        }
        setExportJob({ id: exportJob!.id, stage: result.stage || '', progress: result.progress })
        timer = setTimeout(poll, 2000)
      } catch (e) {
        if (!cancelled) {
          sessionStorage.removeItem(storageKey + ':export')
          setExportJob(null)
          toast.error(e instanceof Error ? e.message : '查询导出状态失败')
        }
      }
    }
    timer = setTimeout(poll, 800)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [exportJob, storageKey])

  async function cancelExport() {
    if (!exportJob) return
    await fetch('/api/studio?id=' + exportJob.id, { method: 'DELETE' }).catch(() => {})
    sessionStorage.removeItem(storageKey + ':export')
    setExportJob(null)
    toast.info('已请求取消导出')
  }

  function update(patch: Partial<Project>) {
    player.current?.pause()
    setProject({ ...project, ...patch })
  }
  function edit(patch: Partial<Scene>) {
    const scenes = project.scenes.map((s, i) => (i === index ? { ...s, ...patch } : s))
    update({ scenes })
    if (patch.seconds || (shots[index].sound && patch.text !== undefined)) select(index, { ...project, scenes })
  }
  function select(i: number, next = project, audio = sounds) {
    setIndex(i)
    player.current?.pause()
    const shot = timeline({ project: next, images, sounds: audio }).shots[i]
    requestAnimationFrame(() => player.current?.seekTo(shot.start + 12))
  }
  function change(scenes: Scene[], i: number) {
    update({ scenes })
    select(i, { ...project, scenes })
  }
  function move(delta: number) {
    const scenes = [...project.scenes]
    scenes.splice(index, 1)
    scenes.splice(index + delta, 0, scene)
    change(scenes, index + delta)
  }
  async function save() {
    if (!projectSchema.safeParse(project).success) return toast.error('请填写作品标题')
    try {
      await draft(storageKey, project)
      toast.success('草稿已保存到本浏览器')
    } catch {
      toast.error('浏览器无法保存草稿')
    }
  }
  async function restore(reset = false) {
    try {
      const next = reset
        ? initial
        : projectSchema.safeParse((await draft(storageKey)) ?? JSON.parse(localStorage.getItem(storageKey) ?? 'null')).data
      if (!next) return toast.error('没有可用的本地草稿')
      if (
        !(await confirm({
          title: reset ? '恢复初始分镜？' : '读取本地草稿？',
          description: '当前未保存的编辑会被替换。',
        }))
      )
        return
      setProject(next)
      select(0, next)
    } catch {
      toast.error('读取草稿失败')
    }
  }
  async function run(action: 'speech' | 'export') {
    if (!projectSchema.safeParse(project).success) return toast.error('请填写作品标题')
    player.current?.pause()
    setBusy(action)
    try {
      const res = await fetch('/api/studio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, project }),
      })
      if (res.redirected) throw Error('请重新登录')
      if (!res.ok) throw Error((await res.text()).slice(0, 100))
      if (action === 'speech') {
        const audio = await res.json()
        setSounds(audio)
        setIndex(0)
        player.current?.seekTo(0)
        toast.success('旁白已就绪，点击播放试听')
      } else {
        const { id } = await res.json()
        sessionStorage.setItem(storageKey + ':export', id)
        setDownloadUrl('')
        setExportJob({ id, stage: 'queued', progress: null })
        toast.info('已开始导出，可在右上角查看进度或取消')
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusy('')
    }
  }
  return (
    <div className="max-w-[1450px]">
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <h1 className="mr-auto flex items-center gap-2">
          <Clapperboard className="text-primary" />
          视频工作室
        </h1>
        <button className="btn" disabled={!!busy} onClick={() => restore()}>
          读取草稿
        </button>
        <button className="btn" disabled={!!busy} onClick={save}>
          <Save size={15} />
          保存草稿
        </button>
        <button
          className="btn-primary"
          disabled={!local || !!busy || missing || !!exportJob}
          onClick={() => run('export')}
        >
          <Download size={16} />
          {exportJob
            ? (STAGE_LABELS[exportJob.stage] || '导出中') +
              (exportJob.progress !== null ? ' ' + exportJob.progress + '%' : '…')
            : busy === 'export'
              ? '提交中…'
              : '导出 MP4'}
        </button>
        {exportJob && (
          <button className="btn" onClick={() => void cancelExport()}>
            取消导出
          </button>
        )}
        {downloadUrl && (
          <a href={downloadUrl} className="btn-primary" download={project.title + '.mp4'}>
            <Download size={16} />
            下载 MP4
          </a>
        )}
      </div>
      {!local && <p className="card mb-4 p-3 text-sm">在线支持编辑与画面预览。配音和导出需使用本地 Mac 版。</p>}
      {missing && <p className="mb-4 text-red-600">部分图片已失效，请从图库替换。</p>}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[230px_minmax(0,1fr)_310px]">
        <fieldset disabled={!!busy} className="card min-w-0 p-4 max-xl:order-3 max-xl:col-span-full">
          <div className="mb-3 flex items-center justify-between">
            <strong>分镜 · {shots.length}</strong>
            <button title="恢复初始分镜" onClick={() => restore(true)}>
              <RotateCcw size={16} />
            </button>
          </div>
          <div className="flex gap-2 overflow-auto xl:max-h-[490px] xl:flex-col">
            {shots.map(({ scene: s, frames }, i) => (
              <button
                key={i}
                onClick={() => select(i)}
                className={`flex min-w-40 shrink-0 items-center gap-3 rounded-xl border p-2 text-left text-sm ${i === index ? 'border-primary bg-violet-50 text-primary' : 'border-transparent hover:bg-neutral-50'}`}
              >
                <span className="block h-16 w-12 shrink-0 overflow-hidden rounded-lg bg-neutral-100">
                  {s.image.startsWith('data:') || images[s.image] ? (
                    <MaskedImage src={images[s.image] ?? s.image} className="h-full w-full" />
                  ) : (
                    <Coast image={s.image} />
                  )}
                </span>
                <span className="min-w-0">
                  <b>镜头 {String(i + 1).padStart(2, '0')}</b>
                  <span className="mt-1 block text-xs text-neutral-500">
                    {motions[s.motion]} · {(frames / fps).toFixed(1)}s
                  </span>
                </span>
              </button>
            ))}
          </div>
          <button
            className="btn mt-3 w-full"
            disabled={shots.length >= 12}
            onClick={() => change([...project.scenes, { ...scene, text: '' }], shots.length)}
          >
            <Plus size={16} />
            新增分镜
          </button>
        </fieldset>
        <section className="min-w-0 overflow-hidden rounded-2xl bg-[#18192b] p-4 text-white">
          <div className="flex items-center justify-between px-1 text-xs text-white/70">
            <span>成片预览</span>
            <span>
              {width} × {height}　{fps} FPS
            </span>
          </div>
          <div className="my-4 grid h-[min(55vh,510px)] place-items-center">
            <Player
              ref={player}
              component={Movie}
              inputProps={props}
              durationInFrames={total}
              fps={fps}
              compositionWidth={width}
              compositionHeight={height}
              controls
              initialFrame={12}
              style={{
                width: project.vertical ? 'min(30.9vh, 287px, 100%)' : '100%',
                maxHeight: '100%',
                borderRadius: 8,
                overflow: 'hidden',
              }}
            />
          </div>
          <div className="flex gap-1">
            {shots.map((s, i) => (
              <button
                key={i}
                style={{ flex: s.frames }}
                onClick={() => select(i)}
                className={`rounded py-2 text-xs ${i === index ? 'bg-[#7661f1]' : 'bg-white/10 hover:bg-white/20'}`}
              >
                {i + 1}
              </button>
            ))}
          </div>
          <div className="mt-3 flex justify-between gap-2 text-xs text-white/70">
            <span>{needsVoice ? '待生成旁白 · 导出时自动配音' : project.voice === 'off' ? '无旁白' : '音画预览'}</span>
            <span>
              {needsVoice ? '约 ' : ''}
              {(total / fps).toFixed(1)} 秒
            </span>
          </div>
        </section>
        <fieldset className="card min-w-0 space-y-3 p-4" disabled={!!busy}>
          <input
            aria-label="视频标题"
            className="input font-semibold"
            maxLength={24}
            value={project.title}
            onChange={(e) => update({ title: e.target.value })}
          />
          <div className="flex gap-2">
            <select
              aria-label="模板"
              className="input"
              value={project.template}
              onChange={(e) => update({ template: e.target.value as Project['template'] })}
            >
              {styles
                .filter((s) => s.workflow === 'studio')
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
            <select
              aria-label="画幅"
              className="input"
              value={project.vertical ? 'v' : 'h'}
              onChange={(e) => update({ vertical: e.target.value === 'v' })}
            >
              <option value="v">竖屏 9:16</option>
              <option value="h">横屏 16:9</option>
            </select>
          </div>
          <div className="flex items-center gap-3 border-t pt-3">
            <strong className="mr-auto">镜头 {index + 1}</strong>
            <button title="向前移动" disabled={!index} onClick={() => move(-1)}>
              <ArrowUp size={16} />
            </button>
            <button title="向后移动" disabled={index === shots.length - 1} onClick={() => move(1)}>
              <ArrowDown size={16} />
            </button>
            <button
              title="删除分镜"
              disabled={shots.length === 1}
              onClick={() =>
                change(
                  project.scenes.filter((_, i) => i !== index),
                  Math.max(0, index - 1),
                )
              }
            >
              <Trash2 size={16} />
            </button>
          </div>
          <label className="btn w-full cursor-pointer">
            导入本机照片
            <input
              type="file"
              className="sr-only"
              accept="image/jpeg,image/png,image/webp"
              onChange={async (e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (!file) return
                setBusy('upload')
                try {
                  const image = await blobToDataUrl(await downscale(file, 1600, 0.88))
                  if (image.length > 2200000) throw Error()
                  edit({ image })
                } catch {
                  toast.error('照片过大或格式不支持，请裁剪后重试')
                } finally {
                  setBusy('')
                }
              }}
            />
          </label>
          <button className="btn w-full" onClick={() => picker.current?.showModal()}>
            <Images size={16} />
            选择素材
          </button>
          <div className="grid grid-cols-2 gap-2">
            <label>
              <span className="label">运镜</span>
              <select
                className="input"
                value={scene.motion}
                onChange={(e) => edit({ motion: e.target.value as Scene['motion'] })}
              >
                {Object.entries(motions).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="label">最短时长</span>
              <select
                className="input"
                value={scene.seconds}
                onChange={(e) => edit({ seconds: Number(e.target.value) })}
              >
                {Array.from({ length: 14 }, (_, i) => (
                  <option key={i} value={i + 2}>
                    {i + 2} 秒
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block">
            <span className="label">旁白与字幕 · {scene.text.length}/80</span>
            <textarea
              rows={2}
              className="input resize-none"
              placeholder="输入这一镜的旁白，留空只播放画面"
              value={scene.text}
              maxLength={80}
              onChange={(e) => edit({ text: e.target.value })}
            />
          </label>
          <div className="flex items-center justify-between border-t pt-3">
            <strong>全片声音</strong>
            <label className="flex items-center gap-1 text-sm">
              <input type="checkbox" checked={project.music} onChange={(e) => update({ music: e.target.checked })} />
              背景音乐
            </label>
          </div>
          <div className="flex gap-2">
            <select
              aria-label="音色"
              className="input"
              value={project.voice}
              onChange={(e) => update({ voice: e.target.value as Project['voice'] })}
            >
              {speakers.map((v) => (
                <option key={v.id} value={v.id}>
                  千问 · {v.name}
                </option>
              ))}
              <option value="Tingting">婷婷 · 普通话</option>
              <option value="Meijia">美佳 · 台湾</option>
              <option value="off">关闭旁白</option>
            </select>
            <select
              aria-label="语速"
              className="input"
              disabled={project.voice === 'off'}
              value={project.rate}
              onChange={(e) => update({ rate: Number(e.target.value) })}
            >
              <option value="145">舒缓</option>
              <option value="175">标准</option>
              <option value="210">轻快</option>
            </select>
          </div>
          <button
            className="btn w-full"
            disabled={!local || project.voice === 'off' || !shots.some((s) => s.scene.text.trim())}
            onClick={() => run('speech')}
          >
            <Mic size={16} />
            {busy === 'speech' ? '配音中…' : '生成全片旁白'}
          </button>
        </fieldset>
      </div>
      <dialog ref={picker} className="m-auto max-h-[80vh] w-[760px] max-w-[92vw] rounded-2xl p-5 backdrop:bg-black/50">
        <div className="mb-4 flex justify-between">
          <strong>替换镜头 {index + 1} · 选中后显示画面</strong>
          <button aria-label="关闭" onClick={() => picker.current?.close()}>
            <X />
          </button>
        </div>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {[...demo.scenes.map((s) => s.image), ...Object.keys(images)].map((id) => (
            <button
              key={id}
              aria-label="选择画面"
              className="aspect-[3/4] overflow-hidden rounded-lg hover:ring-2 hover:ring-primary"
              onClick={() => {
                edit({ image: id })
                select(index)
                picker.current?.close()
              }}
            >
              {images[id] ? <MaskedImage src={images[id]} className="h-full w-full" /> : <Coast image={id} />}
            </button>
          ))}
        </div>
      </dialog>
    </div>
  )
}
