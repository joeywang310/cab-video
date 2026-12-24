'use client'
import { styles } from '@/lib/catalog'

import { Player, type PlayerRef } from '@remotion/player'
import { useRef, useState, useEffect } from 'react'
import {
  Play,
  Pause,
  Maximize,
  ArrowUp,
  ArrowDown,
  Trash2,
  Plus,
  Mic,
  Download,
  Save,
  Newspaper,
  Sparkles,
  ImagePlus,
  RotateCcw,
} from 'lucide-react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/confirm'
import { downscale, blobToDataUrl } from '@/lib/image-client'
import { Bulletin } from '@/lib/news/movie'
import {
  blankItem,
  blankLine,
  check,
  sequence,
  keyFor,
  fps,
  showSchema,
  type Show,
  type Item,
  type Line,
  type Speech,
} from '@/lib/news/model'
import { writeNews } from './actions'
import { draft } from '@/lib/draft'
import { containRect, imageSizeFromDataUrl, mapBoxPointToImage, mapImagePointToBox } from '@/lib/shared/letterbox'

type Props = {
  speakers: { id: string; name: string }[]
  initial: Show
  writers: { id: string; name: string }[]
  storageKey: string
  local: boolean
}
const STAGE_LABELS: Record<string, string> = {
  queued: '排队中',
  preparing: '准备素材',
  voicing: '合成配音',
  bundling: '打包渲染环境',
  cover: '渲染封面',
  rendering: '渲染视频',
  done: '完成',
}
const stamp = (frames: number) =>
  Math.floor(frames / fps / 60) + ':' + String(Math.floor(frames / fps) % 60).padStart(2, '0')
async function request(body: unknown) {
  const json = JSON.stringify(body)
  if (json.length > 29000000) throw Error('图片总量超过 29 MB，请减少截图')
  const response = await fetch('/api/news', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: json,
  })
  if (response.redirected) throw Error('请重新登录')
  if (!response.ok) throw Error((await response.text()).slice(0, 120))
  return response.json()
}
function move<T>(items: T[], at: number, to: number) {
  const next = items.slice()
  next.splice(to, 0, ...next.splice(at, 1))
  return next
}
function Playback({ player, total }: { player: React.RefObject<PlayerRef | null>; total: number }) {
  const [playing, setPlaying] = useState(false)
  const [frame, setFrame] = useState(0)
  useEffect(() => {
    const current = player.current
    if (!current) return
    const sync = () => {
      setFrame(current.getCurrentFrame())
      setPlaying(current.isPlaying())
    }
    const events = ['frameupdate', 'play', 'pause', 'ended'] as const
    events.forEach((name) => current.addEventListener(name, sync))
    const raf = requestAnimationFrame(sync)
    return () => {
      cancelAnimationFrame(raf)
      events.forEach((name) => current.removeEventListener(name, sync))
    }
  }, [player, total])
  return (
    <div className="mt-2 flex items-center gap-3 px-1 text-xs tabular-nums text-white">
      <button aria-label={playing ? '暂停' : '播放'} onClick={(e) => player.current?.toggle(e)}>
        {playing ? <Pause size={18} /> : <Play size={18} />}
      </button>
      <input
        className="min-w-0 flex-1"
        type="range"
        min={0}
        max={total - 1}
        value={frame}
        aria-label="播放进度"
        onChange={(e) => player.current?.seekTo(+e.target.value)}
      />
      <span>
        {stamp(frame)} / {stamp(total)}
      </span>
      <button aria-label="全屏" onClick={() => player.current?.requestFullscreen()}>
        <Maximize size={16} />
      </button>
    </div>
  )
}
export function Desk({ speakers, initial, writers, storageKey, local }: Props) {
  const [show, setShow] = useState(initial)
  const [index, setIndex] = useState(0)
  const [row, setRow] = useState(0)
  const [writer, setWriter] = useState(writers[0]?.id ?? '')
  const [busy, setBusy] = useState('')
  const [busySec, setBusySec] = useState(0)
  const [sounds, setSounds] = useState<Speech>({})
  const [job, setJob] = useState('')
  const [progress, setProgress] = useState<number | null>(null)
  const [stage, setStage] = useState('')
  const [download, setDownload] = useState('')
  const player = useRef<PlayerRef>(null)
  const confirm = useConfirm()
  const item = show.items[index],
    line = item.lines[row]
  const { parts, total } = sequence(show, sounds)
  const missing = show.voice !== 'off' && parts.some((p) => !p.sound)
  const audioLabel = show.voice === 'off' ? '无旁白' : missing ? '待配音' : '配音已就绪'
  const jobKey = storageKey + ':export'
  useEffect(() => {
    if (!busy) return
    const started = Date.now()
    const id = setInterval(() => setBusySec(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => {
      clearInterval(id)
      setBusySec(0)
    }
  }, [busy])
  useEffect(() => {
    let cancel = false
    if (download && !job) return
    const id = job || sessionStorage.getItem(jobKey)
    if (!id) return
    async function poll() {
      try {
        const res = await fetch('/api/news?id=' + id, { cache: 'no-store' })
        if (!res.ok || res.redirected) throw Error('导出任务不可用，请重新登录或检查本机服务')
        const result = await res.json()
        if (cancel) return
        if (result.state === 'failed') throw Error(result.error || '渲染失败，请检查 Mac 中文语音、Chrome 和磁盘空间')
        if (result.state === 'cancelled') {
          sessionStorage.removeItem(jobKey)
          setJob('')
          toast.info('导出已取消')
          return
        }
        if (result.state === 'ready') {
          setDownload('/api/news?id=' + id + '&download=1')
          setJob('')
          toast.success('导出完成，请点击下载 MP4')
        } else {
          setProgress(result.progress)
          setStage(result.stage || '')
          setJob(id!)
          timer = setTimeout(poll, 2000)
        }
      } catch (e) {
        if (!cancel) {
          sessionStorage.removeItem(jobKey)
          setJob('')
          toast.error(e instanceof Error ? e.message : '查询失败')
        }
      }
    }
    let timer: ReturnType<typeof setTimeout>
    void poll()
    return () => {
      cancel = true
      clearTimeout(timer)
    }
  }, [job, jobKey, download])

  function jump(i: number, j: number, next = show, audio = sounds) {
    const target = sequence(next, audio).parts.find((p) => p.item === i && p.line === j)
    player.current?.pause()
    if (target) requestAnimationFrame(() => player.current?.seekTo(target.start + Math.min(13, target.frames - 1)))
  }
  function edit(next: Show, i = index, j = row, seek = j) {
    setShow(next)
    setIndex(i)
    setRow(j)
    jump(i, seek, next)
  }
  function patch(changes: Partial<Item>, j = row, seek = j) {
    const items = show.items.map((v, i) => (i === index ? { ...v, ...changes } : v))
    edit({ ...show, items }, index, j, seek)
  }
  function change(changes: Partial<Line>) {
    patch({ lines: item.lines.map((v, i) => (i === row ? { ...v, ...changes } : v)) })
  }
  function settings(changes: Partial<Show>) {
    const next = { ...show, ...changes }
    setShow(next)
    jump(
      changes.intro !== undefined && next.intro
        ? -1
        : changes.outro !== undefined && next.outro
          ? next.items.length
          : index,
      changes.intro || changes.outro ? -1 : row,
      next,
    )
  }
  async function work(label: string, fn: () => Promise<void>) {
    setBusy(label)
    player.current?.pause()
    try {
      await fn()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '操作失败，请重试')
    } finally {
      setBusy('')
    }
  }
  async function load(reset = false) {
    const next = reset
      ? {
          ...initial,
          date: new Date().toLocaleDateString('sv-SE').replaceAll('-', '.'),
          items: [blankItem],
          intro: '欢迎收看今天的灵感早报。',
          outro: '感谢收看，我们下期见。',
        }
      : showSchema.safeParse(await draft(storageKey)).data
    if (!next) throw Error('当前浏览器没有保存过草稿')
    if (!(await confirm({ title: reset ? '新建一期节目？' : '读取本地草稿？', description: '未保存的修改将被替换。' })))
      return
    setSounds({})
    edit(next, 0, 0, -1)
  }
  async function write() {
    if (!item.material.trim()) throw Error('请先粘贴新闻原文，链接仅作出处记录')
    if (
      item.lines.some((l) => l.text) &&
      !(await confirm({ title: '重新生成这条新闻？', description: '标题、口播和标注会被替换。截图和原文保留。' }))
    )
      return
    const result = await writeNews({ id: writer, title: item.title, material: item.material })
    if (!result.lines) throw Error(result.error)
    patch({ title: result.title, lines: result.lines }, 0)
    toast.success('稿件已生成，请对照原文核实')
  }
  async function upload(files: File[]) {
    if (!files.length) return
    if (files.length + item.images.length > 4) throw Error('每条新闻最多 4 张配图')
    const images = item.images.slice()
    for (const file of files) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 20 * 1024 * 1024)
        throw Error('支持 20 MB 内的 JPG、PNG、WebP')
      const img = await blobToDataUrl(await downscale(file, 1800, 0.91))
      if (img.length > 2600000) throw Error('截图过大，请裁剪后再试')
      images.push(img)
    }
    patch({
      images,
      lines: item.lines.map((l, i) => (i === row ? { ...l, image: item.images.length, pointer: false } : l)),
    })
  }
  async function voice() {
    const error = check(show)
    if (error) throw Error(error)
    const needed = [...new Set(parts.filter((p) => !p.sound).map((p) => p.text.trim()))]
    const audio: Speech = {}
    for (const p of parts) if (p.sound) audio[keyFor(show, p.text)] = p.sound
    // Send every missing line in one batch: short-line merge grouping must
    // match the export pass exactly so preview audio is reused byte-for-byte
    // from the speech cache instead of re-synthesized with different groups.
    for (let n = 0; n < needed.length; n += 64) {
      setBusy('配音 ' + Math.min(n + 64, needed.length) + ' / ' + needed.length)
      const texts = needed.slice(n, n + 64)
      const result = await request({ action: 'speech', voice: show.voice, rate: show.rate, texts })
      texts.forEach((text, i) => {
        audio[keyFor(show, text)] = result[i]
      })
      setSounds({ ...audio })
    }
    requestAnimationFrame(() => player.current?.seekTo(0))
    toast.success('全片配音就绪，点击播放试听')
  }
  async function render() {
    const error = check(show)
    if (error) throw Error(error)
    const { id } = await request({ action: 'export', show: showSchema.parse(show) })
    sessionStorage.setItem(jobKey, id)
    setDownload('')
    setProgress(null)
    setStage('queued')
    setJob(id)
  }
  async function cancelRender() {
    if (!job) return
    await fetch('/api/news?id=' + job, { method: 'DELETE' }).catch(() => {})
    sessionStorage.removeItem(jobKey)
    setJob('')
    toast.info('已请求取消导出')
  }
  const selected = item.images[line.image]
  return (
    <div className="max-w-[1500px]">
      <header className="mb-5 flex flex-wrap items-center gap-2">
        <h1 className="mr-auto flex items-center gap-2">
          <Newspaper className="text-primary" />
          AI 资讯工作室
        </h1>
        <button disabled={!!busy} className="btn" onClick={() => work('新建', () => load(true))}>
          新建一期
        </button>
        <button disabled={!!busy} className="btn" onClick={() => work('正在读取', () => load())}>
          <RotateCcw size={15} />
          读取草稿
        </button>
        <button
          className="btn"
          disabled={!!busy}
          onClick={() =>
            work('保存中', async () => {
              await draft(storageKey, show)
              toast.success('已保存到当前浏览器，包含截图')
            })
          }
        >
          <Save size={15} />
          保存草稿
        </button>
        <button disabled={!!busy || !local || !!job} className="btn-primary" onClick={() => work('提交中', render)}>
          <Download size={16} />
          {job
            ? (STAGE_LABELS[stage] || '导出中') + (progress !== null ? ' ' + progress + '%' : '…')
            : '导出 MP4'}
        </button>
        {job && (
          <button className="btn" onClick={() => void cancelRender()}>
            取消导出
          </button>
        )}
      </header>
      {download && (
        <div className="card mb-4 flex items-center justify-between gap-3 p-3 text-sm">
          上次导出的成片 · 仅保留一小时，再次导出后替换
          <a href={download} className="btn-primary shrink-0" download>
            下载 MP4
          </a>
        </div>
      )}
      {!local && <p className="mb-3 text-sm">当前可编辑和预览画面。合成旁白与导出视频请使用本地 Mac。</p>}
      {busy && (
        <p className="mb-2 text-sm text-primary" role="status">
          {busy}… ({busySec}s)
        </p>
      )}
      <fieldset
        disabled={!!busy}
        className="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1.45fr)_minmax(390px,1fr)]"
      >
        <div className="min-w-0 space-y-4 xl:sticky xl:top-4">
          <section className="rounded-2xl bg-[#18192b] p-3 sm:p-4">
            <div className="mb-3 flex items-center justify-between text-xs text-white/80">
              <b>成片预览</b>
              <span>
                1080P　·　24 FPS　/　{missing ? '约 ' : ''}
                {stamp(total)}
              </span>
            </div>
            <Player
              ref={player}
              component={Bulletin}
              inputProps={{ show, speech: sounds }}
              compositionWidth={1920}
              compositionHeight={1080}
              durationInFrames={total}
              fps={fps}
              clickToPlay
              initialFrame={14}
              style={{ width: '100%', borderRadius: 9, overflow: 'hidden' }}
            />
            <Playback player={player} total={total} />
            <div className="mt-3 flex gap-1 overflow-x-auto">
              {parts
                .filter((p) => p.line === -1)
                .map((p) => (
                  <button
                    key={p.item}
                    className={
                      'min-w-12 flex-1 rounded py-1.5 text-xs text-white ' +
                      (p.item === index ? 'bg-primary' : 'bg-white/10')
                    }
                    onClick={() => {
                      if (show.items[p.item]) {
                        setIndex(p.item)
                        setRow(0)
                      }
                      jump(p.item, -1)
                    }}
                  >
                    {p.item === -1 ? '开场' : p.item === show.items.length ? '结尾' : '新闻 ' + (p.item + 1)}
                  </button>
                ))}
            </div>
          </section>
          <section className="card p-4">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="声音"
                className="input w-auto flex-1"
                value={show.voice}
                onChange={(e) => settings({ voice: e.target.value as Show['voice'] })}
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
                className="input w-auto"
                value={show.rate}
                onChange={(e) => settings({ rate: +e.target.value })}
              >
                <option value={150}>舒缓</option>
                <option value={188}>标准</option>
                <option value={215}>紧凑</option>
              </select>
              <label className="flex items-center gap-1 text-sm">
                <input type="checkbox" checked={show.music} onChange={(e) => settings({ music: e.target.checked })} />
                配乐
              </label>
              <button className="btn" disabled={!local || !missing} onClick={() => work('配音中', voice)}>
                <Mic size={15} />
                {missing ? '生成旁白' : audioLabel}
              </button>
            </div>
            <p className="hint">修改文案后可重新配音。导出时自动合成完整音轨。</p>
            <select
              aria-label="资讯风格"
              className="input mt-3"
              value={show.style}
              onChange={(e) => settings({ style: e.target.value as Show['style'] })}
            >
              {styles
                .filter((s) => s.workflow === 'news')
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    Remotion · {s.name}
                  </option>
                ))}
            </select>
            <details className="mt-4 border-t pt-3">
              <summary className="text-sm font-semibold">
                节目设置 · {show.name}　{show.date}
              </summary>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <input
                  aria-label="节目名称"
                  className="input"
                  maxLength={18}
                  value={show.name}
                  onChange={(e) => settings({ name: e.target.value })}
                />
                <input
                  aria-label="日期"
                  className="input"
                  value={show.date}
                  maxLength={16}
                  onChange={(e) => settings({ date: e.target.value })}
                />
              </div>
              {(['intro', 'outro'] as const).map((k) => (
                <label key={k} className="mt-2 block text-sm">
                  {k === 'intro' ? '开场白' : '结束语'}
                  <textarea
                    rows={2}
                    className="input mt-1"
                    value={show[k]}
                    maxLength={100}
                    placeholder="留空跳过"
                    onChange={(e) => settings({ [k]: e.target.value })}
                  />
                </label>
              ))}
            </details>
          </section>
          <section className="card p-4">
            <div className="mb-2 flex items-center justify-between">
              <strong>新闻列表 · {show.items.length}</strong>
              <button
                className="btn"
                disabled={show.items.length === 15}
                onClick={() => edit({ ...show, items: [...show.items, blankItem] }, show.items.length, 0, -1)}
              >
                <Plus size={15} />
                添加新闻
              </button>
            </div>
            <div className="max-h-52 overflow-auto">
              {show.items.map((it, i) => (
                <div
                  key={i}
                  className={
                    'flex items-center gap-2 rounded-lg p-2 text-sm ' + (index === i ? 'bg-violet-50 text-primary' : '')
                  }
                >
                  <button
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    onClick={() => edit(show, i, 0, -1)}
                  >
                    <span className="text-xs tabular-nums">{stamp(parts.find((p) => p.item === i)!.start)}</span>
                    <span className="truncate">{it.title || '未命名新闻'}</span>
                  </button>
                  <button
                    title="上移新闻"
                    disabled={i === 0}
                    onClick={() => edit({ ...show, items: move(show.items, i, i - 1) }, i - 1, 0, -1)}
                  >
                    <ArrowUp size={15} />
                  </button>
                  <button
                    title="下移新闻"
                    disabled={i === show.items.length - 1}
                    onClick={() => edit({ ...show, items: move(show.items, i, i + 1) }, i + 1, 0, -1)}
                  >
                    <ArrowDown size={15} />
                  </button>
                  <button
                    title="删除新闻"
                    disabled={show.items.length === 1}
                    onClick={async () => {
                      if (await confirm({ title: '删除这条新闻及其配图？', destructive: true }))
                        edit({ ...show, items: show.items.filter((_, j) => j !== i) }, Math.max(0, i - 1), 0, -1)
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
        <section className="card min-w-0 space-y-4 p-4 sm:p-5">
          <div className="flex items-center justify-between">
            <strong>编辑新闻 {String(index + 1).padStart(2, '0')}</strong>
            <button className="text-sm text-primary" onClick={() => jump(index, -1)}>
              查看标题卡
            </button>
          </div>
          <input
            aria-label="新闻标题"
            className="input font-semibold"
            placeholder="输入新闻标题"
            value={item.title}
            maxLength={36}
            onChange={(e) => patch({ title: e.target.value }, row, -1)}
          />
          <details key={index} open={!item.title} className="rounded-xl border bg-neutral-50 p-3">
            <summary className="text-sm font-medium">来源与 AI 写稿 · {item.source || '待填写'}</summary>
            <div className="mt-3 space-y-2">
              <input
                className="input"
                aria-label="来源署名"
                maxLength={50}
                placeholder="来源署名，例如 @作者 · X"
                value={item.source}
                onChange={(e) => patch({ source: e.target.value })}
              />
              <input
                className="input"
                aria-label="原文链接"
                value={item.url}
                maxLength={1000}
                placeholder="原文链接，供核查"
                onChange={(e) => patch({ url: e.target.value })}
              />
              <textarea
                className="input"
                rows={5}
                aria-label="新闻原文"
                maxLength={9000}
                placeholder="粘贴原文或整理好的事实，链接不会自动抓取"
                value={item.material}
                onChange={(e) => patch({ material: e.target.value })}
              />
              <div className="flex gap-2">
                <select
                  aria-label="写稿连接器"
                  className="input flex-1"
                  value={writer}
                  onChange={(e) => setWriter(e.target.value)}
                >
                  {!writers.length && <option value="">暂无文本连接器</option>}
                  {writers.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
                <button
                  className="btn shrink-0"
                  disabled={!writer || !item.material.trim()}
                  onClick={() => work('撰写口播', write)}
                >
                  <Sparkles size={16} />
                  AI 写稿
                </button>
              </div>
              <p className="hint">仅把标题和原文发给选定的连接器。生成后请核实来源及数字。</p>
            </div>
          </details>
          <div className="flex items-center justify-between">
            <strong>口播与标注</strong>
            <button
              className="btn"
              disabled={item.lines.length >= 16}
              onClick={() => patch({ lines: [...item.lines, { ...blankLine, image: line.image }] }, item.lines.length)}
            >
              <Plus size={14} />
              添加口播
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {item.lines.map((l, i) => (
              <button
                key={i}
                title={l.text}
                className={i === row ? 'btn-primary' : 'btn'}
                onClick={() => {
                  setRow(i)
                  jump(index, i)
                }}
              >
                段 {i + 1}
              </button>
            ))}
          </div>
          <textarea
            className="input"
            aria-label="口播"
            placeholder="输入本段口播，视频将同步显示字幕"
            value={line.text}
            maxLength={100}
            rows={3}
            onChange={(e) => change({ text: e.target.value })}
          />
          <div className="flex items-center gap-3 text-xs text-neutral-500">
            <span className="mr-auto">{line.text.length} / 100 字</span>
            <button disabled={row === 0} onClick={() => patch({ lines: move(item.lines, row, row - 1) }, row - 1)}>
              前移
            </button>
            <button
              disabled={row === item.lines.length - 1}
              onClick={() => patch({ lines: move(item.lines, row, row + 1) }, row + 1)}
            >
              后移
            </button>
            <button
              disabled={item.lines.length === 1}
              onClick={async () => {
                if (!line.text || (await confirm({ title: '删除本段口播？' })))
                  patch({ lines: item.lines.filter((_, i) => i !== row) }, Math.max(0, row - 1))
              }}
            >
              删除本段
            </button>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_120px] gap-2">
            <input
              className="input"
              aria-label="重点"
              maxLength={18}
              value={line.emphasis}
              placeholder="重点数字或短语"
              onChange={(e) => change({ emphasis: e.target.value })}
            />
            <select
              className="input"
              aria-label="表情"
              value={line.mood}
              onChange={(e) => change({ mood: e.target.value as Line['mood'] })}
            >
              {Object.entries({ calm: '平静', happy: '微笑', wow: '惊讶', think: '思考' }).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <input
            className="input"
            aria-label="标注说明"
            placeholder="补充解释，最多 36 字"
            maxLength={36}
            value={line.note}
            onChange={(e) => change({ note: e.target.value })}
          />
          <div className="flex flex-wrap items-center gap-2 border-t pt-4">
            <strong className="mr-auto">本段画面</strong>
            {item.images.map((_, i) => (
              <button
                key={i}
                className={line.image === i ? 'btn-primary' : 'btn'}
                onClick={() => change({ image: i, pointer: false })}
              >
                图 {i + 1}
              </button>
            ))}
            {item.images.length < 4 && (
              <label className="btn cursor-pointer">
                <ImagePlus size={16} />
                上传截图
                <input
                  type="file"
                  multiple
                  className="sr-only"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => {
                    const files = Array.from(e.target.files || [])
                    e.target.value = ''
                    void work('处理截图', () => upload(files))
                  }}
                />
              </label>
            )}
          </div>
          {selected ? (
            <>
              <div className="flex items-center justify-between text-sm">
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={line.pointer}
                    onChange={(e) => change({ pointer: e.target.checked })}
                  />
                  显示箭头
                </label>
                <button
                  className="text-neutral-500"
                  onClick={async () => {
                    if (
                      !(await confirm({
                        title: '从本条新闻删除这张截图？',
                        description: '引用它的口播将切换为第一张图或摘要卡。',
                      }))
                    )
                      return
                    const id = line.image
                    patch({
                      images: item.images.filter((_, i) => id !== i),
                      lines: item.lines.map((l) =>
                        l.image === id
                          ? { ...l, image: 0, pointer: false }
                          : l.image > id
                            ? { ...l, image: l.image - 1 }
                            : l,
                      ),
                    })
                  }}
                >
                  删除这张图
                </button>
              </div>
              <button
                type="button"
                aria-label="设置箭头位置"
                className="relative block aspect-[562/443] w-full cursor-crosshair overflow-hidden rounded-xl border bg-[#fffcf6]"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect()
                  // Store the target in image space: convert the click from
                  // box percentages through the contain letterbox, matching
                  // how the movie maps it back onto the displayed image.
                  const size = imageSizeFromDataUrl(selected)
                  const contain = containRect(562, 443, size?.width, size?.height)
                  const point = mapBoxPointToImage(
                    ((e.clientX - rect.left) / rect.width) * 100,
                    ((e.clientY - rect.top) / rect.height) * 100,
                    contain,
                  )
                  change({
                    pointer: true,
                    x: Math.round(point.xPct),
                    y: Math.round(point.yPct),
                  })
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="absolute inset-0 h-full w-full object-contain" alt="新闻配图" src={selected} />
                {line.pointer &&
                  (() => {
                    const size = imageSizeFromDataUrl(selected)
                    const marker = mapImagePointToBox(
                      line.x,
                      line.y,
                      containRect(562, 443, size?.width, size?.height),
                    )
                    return (
                      <span
                        className="absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-red-500 bg-red-400/20"
                        style={{ left: marker.xPct + '%', top: marker.yPct + '%' }}
                      />
                    )
                  })()}
              </button>
              <p className="hint">点击图片设置箭头落点。其他口播可以复用此图，分别标记重点。</p>
            </>
          ) : (
            <p className="hint">未上传截图时展示摘要卡。每条新闻可上传 4 张截图。</p>
          )}
        </section>
      </fieldset>
    </div>
  )
}
