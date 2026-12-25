'use client'

import { ForumDesk } from './forum-desk'
import { composeForum, forumDurationHint, forumDescription } from '@/lib/workspace/forum'
import Link from 'next/link'
import { Player, type PlayerRef } from '@remotion/player'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  AudioLines,
  CheckCircle2,
  ChevronRight,
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  Link2,
  Loader2,
  Maximize,
  Mic,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  Video,
  Volume2,
  Wand2,
  Eye,
  Plug,
} from 'lucide-react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/confirm'
import { StudioCover, StudioMovie } from '@/lib/remotion/StudioMovie'
import type { AiProviderOption } from '@/lib/workspace/ai'
import { BLOCK_CATALOG, THEMES, WORKFLOWS } from '@/lib/workspace/blueprints'
import { applyPronunciation } from '@/lib/workspace/pronunciation'
import {
  computeTimeline,
  createBlock,
  FPS,
  resolveBlockVoice,
  type AnnotationStyle,
  type AspectRatio,
  type BlockType,
  type PackagingInfo,
  type CameraMotion,
  type MediaFit,
  type SceneBlock,
  type SfxType,
  type ThemeId,
  type VideoProject,
  type VoiceMood,
} from '@/lib/workspace/schema'

type StepId = 1 | 2 | 3 | 4

const STEPS: Array<{ id: StepId; label: string; desc: string }> = [
  { id: 1, label: '喂素材', desc: '链接抓取、图文与录屏' },
  { id: 2, label: '定分镜', desc: '积木编排与局部标注' },
  { id: 3, label: '导演配音', desc: '读音分离、情绪与抽卡' },
  { id: 4, label: '预览导出', desc: '横竖双出、封面与字幕' },
]

const MOOD_LABELS: Record<VoiceMood, string> = {
  natural: '自然陈述',
  spark: '高能安利 (Spark)',
  wonder: '惊叹揭秘 (Wonder)',
  hush: '吐槽揭黑 (Hush)',
  tender: '温和收尾 (Tender)',
}

const SFX_LABELS: Record<SfxType, string> = {
  none: '无音效',
  whoosh: '转场呼啸 (Whoosh)',
  pop: '弹窗气泡 (Pop)',
  ding: '重点叮声 (Ding)',
  type: '代码敲击 (Type)',
  glitch: '故障冲击 (Glitch)',
}

const CAMERA_MOTION_LABELS: Record<CameraMotion, string> = {
  auto: '智能自动（按镜头类型）',
  'focus-zoom': '局部推镜放大（聚焦坐标）',
  'zoom-in': '缓慢推进放大',
  'zoom-out': '缓慢拉远全景',
  pan: '宽图横向摇镜',
  none: '静止不放大',
}

const MEDIA_FIT_LABELS: Record<MediaFit, string> = {
  auto: '智能模糊底（不裁切细节）',
  contain: '完整显示 + 模糊底',
  cover: '铺满画框（边缘裁切）',
}

const ANNOTATION_STYLE_LABELS: Record<AnnotationStyle, string> = {
  none: '无标注（纯净全景）',
  callout: '轻发光框 + 标签（不压暗）',
  spotlight: '聚光灯压暗挖洞（强隔离）',
}

function probeMediaDimensions(file: File): Promise<{ width?: number; height?: number; durationSec?: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const done = (result: { width?: number; height?: number; durationSec?: number }) => {
      URL.revokeObjectURL(url)
      resolve(result)
    }
    if (file.type.startsWith('image/')) {
      const img = new window.Image()
      img.onload = () => done({ width: img.naturalWidth || undefined, height: img.naturalHeight || undefined })
      img.onerror = () => done({})
      img.src = url
      return
    }
    if (file.type.startsWith('video/')) {
      const video = document.createElement('video')
      video.preload = 'metadata'
      video.onloadedmetadata = () =>
        done({
          width: video.videoWidth || undefined,
          height: video.videoHeight || undefined,
          durationSec: Number.isFinite(video.duration) && video.duration > 0 ? Number(video.duration.toFixed(2)) : undefined,
        })
      video.onerror = () => done({})
      video.src = url
      return
    }
    done({})
  })
}

function formatSec(sec: number) {
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

function fileUrl(projectId: string, bucket: 'assets' | 'voice' | 'exports', filename: string, download = false) {
  return `/api/projects/${projectId}/files/${bucket}/${encodeURIComponent(filename)}${download ? '?download=1' : ''}`
}

export function ProjectWorkbench({
  initialProject,
  speakers,
  initialProviders,
  visionProviders,
  local,
}: {
  initialProject: VideoProject
  speakers: { id: string; name: string }[]
  initialProviders: AiProviderOption[]
  visionProviders: AiProviderOption[]
  local: boolean
}) {
  const confirm = useConfirm()
  const [project, setProject] = useState<VideoProject>(initialProject)
  // Fresh projects without source material, uploaded assets, voiced audio, or exports start at Step 1 (喂素材)
  const [step, setStep] = useState<StepId>(() => {
    const hasContent =
      Boolean(initialProject.source.rawText.trim()) ||
      initialProject.assets.length > 0 ||
      initialProject.exports.length > 0 ||
      initialProject.blocks.some((b) => Boolean(b.audio?.file))
    return initialProject.blocks[0]?.id === 'forum_start' ? 1 : hasContent ? 2 : 1
  })
  const [selectedId, setSelectedId] = useState<string>(initialProject.blocks[0]?.id ?? '')
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  // Autosave race guards (B3): projectRef mirrors the latest local state
  // synchronously, editSeq counts local edits, revisionRef is the last
  // server revision we incorporated, saves serialize through saveChainRef.
  const projectRef = useRef<VideoProject>(initialProject)
  const editSeqRef = useRef(0)
  const savedSeqRef = useRef(0)
  const revisionRef = useRef(initialProject.revision ?? 0)
  const saveChainRef = useRef<Promise<unknown>>(Promise.resolve())
  const saveToDiskRef = useRef<((target?: VideoProject, silent?: boolean) => Promise<VideoProject | null>) | null>(null)
  const [busy, setBusy] = useState('')
  const [busySec, setBusySec] = useState(0)

  // AI connector selection
  const [providerId, setProviderId] = useState<string>(initialProviders[0]?.id ?? '')
  const visionProviderId = visionProviders[0]?.id ?? ''
  const [extraPrompt, setExtraPrompt] = useState('')
  const [rewriteHint, setRewriteHint] = useState('')

  // URL ingest
  const [urlInput, setUrlInput] = useState(initialProject.source.url || '')

  // Export job state
  const [exportJob, setExportJob] = useState<{
    id: string
    state: string
    stage: string
    progress: number | null
    detail?: string
    error?: string
    meta?: { aspect?: string }
  } | null>(null)
  // AI storyboard awaiting review (B4 gate): generated but not yet applied.
  const [pendingPreview, setPendingPreview] = useState<{
    title?: string
    blocks: SceneBlock[]
    packaging?: PackagingInfo
  } | null>(null)

  // Remotion Player refs
  const mainPlayerRef = useRef<PlayerRef>(null)
  const [playing, setPlaying] = useState(false)
  const [currentFrame, setCurrentFrame] = useState(0)

  const blueprint = WORKFLOWS[project.workflow]
  const forum = project.workflow === 'linux-daily'
  const needsForum = forum && project.blocks[0]?.id === 'forum_start'
  const timeline = useMemo(() => computeTimeline(project), [project])

  const selectedIndex = Math.max(
    0,
    project.blocks.findIndex((b) => b.id === selectedId),
  )
  const activeBlock = project.blocks[selectedIndex] ?? project.blocks[0]

  const assetUrls = useMemo(() => {
    const map: Record<string, string> = {}
    for (const a of project.assets) {
      map[a.id] = fileUrl(project.id, 'assets', a.filename)
    }
    return map
  }, [project.id, project.assets])

  const audioUrls = useMemo(() => {
    const map: Record<string, string> = {}
    for (const b of project.blocks) {
      if (b.audio?.file) {
        map[b.id] = fileUrl(project.id, 'voice', b.audio.file)
      }
    }
    return map
  }, [project.id, project.blocks])

  const voiceOptions = useMemo(() => {
    if (forum) return speakers.filter(s=>s.id.startsWith('qwen:')).map(s=>({id:s.id,name:'CAB Voice · '+s.name}))
    const list = [
      ...speakers.map((s) => ({ id: s.id, name: `千问 · ${s.name}` })),
      { id: 'mac:Tingting', name: 'macOS · 婷婷 (普通话)' },
      { id: 'mac:Meijia', name: 'macOS · 美佳 (台湾)' },
      { id: 'off', name: '关闭旁白' },
    ]
    return list
  }, [speakers, forum])

  const durationHint = forum ? forumDurationHint(timeline.totalSec) : ''
  const voicedCount = project.blocks.filter((b) => Boolean(b.audio?.file)).length

  // Apply a server-returned project as the new local truth (explicit
  // operations: generate/voice/assets). Keeps revision tracking in sync.
  const applyServerProject = useCallback((next: VideoProject) => {
    projectRef.current = next
    revisionRef.current = next.revision ?? revisionRef.current
    savedSeqRef.current = editSeqRef.current
    setProject(next)
    setDirty(false)
  }, [])

  // Persist project to local disk. Serialized + revision-checked: a save
  // that was in flight while the user kept editing must not overwrite the
  // newer local edits or clear dirty (the old autosave race). On 409
  // (export write-back / another tab landed first) merge server exports,
  // adopt the new revision and retry once with local content intact.
  const saveToDisk = useCallback(
    (targetProject?: VideoProject, silent = false): Promise<VideoProject | null> => {
      const run = async (): Promise<VideoProject | null> => {
        let snapshot = targetProject ?? projectRef.current
        const seqAtSnapshot = editSeqRef.current
        setSaving(true)
        try {
          let baseRevision = revisionRef.current
          for (let attempt = 0; attempt < 2; attempt++) {
            const res = await fetch(`/api/projects/${snapshot.id}`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...snapshot, revision: baseRevision }),
            })
            const data = await res.json().catch(() => ({}))
            if (res.status === 409 && data.project) {
              const server = data.project as VideoProject
              const known = new Set(snapshot.exports.map((e) => e.id))
              snapshot = {
                ...snapshot,
                exports: [...snapshot.exports, ...server.exports.filter((e) => !known.has(e.id))],
              }
              baseRevision = server.revision
              revisionRef.current = server.revision
              continue
            }
            if (!res.ok) throw new Error(data.error || '保存失败')
            const saved = data.project as VideoProject
            revisionRef.current = saved.revision
            if (editSeqRef.current === seqAtSnapshot) {
              projectRef.current = saved
              savedSeqRef.current = seqAtSnapshot
              setProject(saved)
              setDirty(false)
            } else {
              // Newer edits happened during the flight: keep them, sync
              // revision/exports only, stay dirty and save again shortly.
              const known = new Set(projectRef.current.exports.map((e) => e.id))
              const local: VideoProject = {
                ...projectRef.current,
                revision: saved.revision,
                exports: [
                  ...projectRef.current.exports,
                  ...saved.exports.filter((e) => !known.has(e.id)),
                ],
              }
              projectRef.current = local
              setProject(local)
              setDirty(true)
              setTimeout(() => void saveToDiskRef.current?.(undefined, true), 400)
            }
            if (!silent) toast.success('工程已保存')
            return saved
          }
          throw new Error('保存冲突，请重试')
        } catch (err) {
          toast.error(err instanceof Error ? err.message : '保存失败')
          return null
        } finally {
          setSaving(false)
        }
      }
      const chained = saveChainRef.current.then(run, run)
      saveChainRef.current = chained.catch(() => null)
      return chained
    },
    [],
  )

  useEffect(() => {
    saveToDiskRef.current = saveToDisk
  }, [saveToDisk])

  // Live elapsed timer for long AI / voice operations
  useEffect(() => {
    if (!busy) return
    const started = Date.now()
    const id = setInterval(() => {
      setBusySec(Math.floor((Date.now() - started) / 1000))
    }, 1000)
    return () => {
      clearInterval(id)
      setBusySec(0)
    }
  }, [busy])

  // Debounced auto-save after edits
  useEffect(() => {
    if (!dirty) return
    const timer = setTimeout(() => {
      void saveToDisk(project, true)
    }, 1200)
    return () => clearTimeout(timer)
  }, [dirty, project, saveToDisk])

  // Sync Remotion Player playback state in Step 4
  useEffect(() => {
    if (step !== 4) return
    const player = mainPlayerRef.current
    if (!player) return
    const sync = () => {
      setCurrentFrame(player.getCurrentFrame())
      setPlaying(player.isPlaying())
    }
    const events = ['frameupdate', 'play', 'pause', 'ended'] as const
    events.forEach((e) => player.addEventListener(e, sync))
    const raf = requestAnimationFrame(sync)
    return () => {
      cancelAnimationFrame(raf)
      events.forEach((e) => player.removeEventListener(e, sync))
    }
  }, [step, timeline.totalFrames])

  // Resume polling an export that was already running (page reload / restart).
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch(`/api/projects/${initialProject.id}/export`, { cache: 'no-store' })
        const data = await res.json()
        if (!cancelled && res.ok && data.active) setExportJob(data.active)
      } catch {
        // no active job is the common case
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Poll export progress
  useEffect(() => {
    if (!exportJob || ['ready', 'failed', 'cancelled'].includes(exportJob.state)) return
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/projects/${project.id}/export?jobId=${exportJob.id}`, { cache: 'no-store' })
        const data = await res.json()
        if (cancelled) return
        if (!res.ok) throw new Error(data.error || '查询导出状态失败')
        setExportJob(data.job)
        if (data.job.state === 'ready') {
          toast.success('导出完成！MP4、封面 PNG 和 SRT 字幕已就绪')
          const refreshed = await fetch(`/api/projects/${project.id}`, { cache: 'no-store' }).then((r) => r.json())
          if (refreshed.project) {
            if (editSeqRef.current === savedSeqRef.current) {
              applyServerProject(refreshed.project)
            } else {
              // Unsaved local edits: merge only exports/revision, never clobber.
              const server = refreshed.project as VideoProject
              const known = new Set(projectRef.current.exports.map((e) => e.id))
              const local: VideoProject = {
                ...projectRef.current,
                revision: server.revision,
                exports: [...server.exports.filter((e) => !known.has(e.id)), ...projectRef.current.exports],
              }
              projectRef.current = local
              revisionRef.current = server.revision
              setProject(local)
            }
          }
        } else if (data.job.state === 'failed') {
          toast.error(data.job.error || '导出失败')
        } else if (data.job.state === 'cancelled') {
          toast.info('导出已取消')
        }
      } catch (err) {
        if (!cancelled) {
          toast.error(err instanceof Error ? err.message : '查询导出失败')
          setExportJob(null)
        }
      }
    }, 1600)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [exportJob, project.id, applyServerProject])

  function mutate(updater: (prev: VideoProject) => VideoProject) {
    const next = updater(projectRef.current)
    projectRef.current = next
    editSeqRef.current++
    setProject(next)
    setDirty(true)
  }

  function updateBlock(blockId: string, patch: Partial<SceneBlock>) {
    mutate((prev) => ({
      ...prev,
      blocks: prev.blocks.map((b) => (b.id === blockId ? { ...b, ...patch, ...(forum ? {audio:undefined} : {}) } : b)),
    }))
  }

  function addBlock(type: BlockType) {
    const newBlk = createBlock({
      type,
      kicker: BLOCK_CATALOG[type].name,
      headline: `新分镜 · ${BLOCK_CATALOG[type].name}`,
      text: '在这里填写本段口播文案，支持中英文混排。',
      spokenText: '',
      speakerSide: type === 'dialogue' && project.blocks.length % 2 === 1 ? 'right' : 'left',
      speakerLabel:
        type === 'dialogue' && project.blocks.length % 2 === 1
          ? project.voiceConfig.secondaryName
          : project.voiceConfig.primaryName,
      mood: type === 'hook' ? 'spark' : 'natural',
      sfx: type === 'prompt' ? 'type' : type === 'benchmark' ? 'ding' : 'pop',
      seed: 42,
    })
    mutate((prev) => ({ ...prev, blocks: [...prev.blocks, newBlk] }))
    setSelectedId(newBlk.id)
  }

  function moveBlock(index: number, delta: number) {
    const to = index + delta
    if (to < 0 || to >= project.blocks.length) return
    mutate((prev) => {
      const next = prev.blocks.slice()
      const [moved] = next.splice(index, 1)
      next.splice(to, 0, moved)
      return { ...prev, blocks: next }
    })
  }

  async function removeBlock(blockId: string) {
    if (project.blocks.length <= 1) return
    const ok = await confirm({ title: '删除这块分镜？', destructive: true })
    if (!ok) return
    mutate((prev) => {
      const filtered = prev.blocks.filter((b) => b.id !== blockId)
      if (selectedId === blockId) setSelectedId(filtered[0]?.id ?? '')
      return { ...prev, blocks: filtered }
    })
  }

  // Step 1: URL Ingest
  function withForumDraft(prev: VideoProject, forumTopics: VideoProject['forumTopics']): VideoProject {
    // Match on the base screenshot, never the row number after edits or recapture.
    const shots = forumTopics?.flatMap(t => t.shots) ?? []
    return {...prev,forumTopics,blocks:prev.blocks.map(block=>{
      const shot=block.assetId && shots.find(s=>s.assetId===block.assetId)
      return shot ? {...block,forumVisuals:shot.forumVisuals} : block
    })}
  }

  async function collectForum(input: { urls: string[]; interactive: boolean } | { file: File; i: number; j: number; picture?: boolean }) {
    const upload = 'file' in input
    if (!upload && project.forumTopics?.length && !await confirm({
      title: '重新采集帖子？', description: '采集成功后会替换当前选帖和摘录，已生成的分镜保持不变。'
    })) return
    setBusy(upload ? '保存截图…' : '正在采集主楼和热评，如有验证请在采集窗口完成…')
    try {
      if (dirty && !await saveToDisk(undefined, true)) return
      const form = new FormData()
      if (upload) form.append('file', input.file)
      const res = await fetch('/api/projects/' + project.id + (upload ? '/assets' : '/forum'), {
        method:'POST', body:upload ? form : JSON.stringify(input)
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      applyServerProject(data.project)
      mutate(prev => withForumDraft(prev,upload ? prev.forumTopics?.map((topic,i)=>i!==input.i?topic:{
        ...topic, shots:topic.shots.map((shot,j)=> {
          if(j!==input.j)return shot
          if(input.picture)return {...shot,forumVisuals:[...(shot.forumVisuals??[]),{assetId:data.asset.id,label:'效果截图'}]}
          return {text:shot.text,assetId:data.asset.id,forumVisuals:shot.forumVisuals}
        })
      }) : data.topics))
      if(data.errors?.length)toast.warning(data.errors.join('；'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '采集失败', {duration:9000})
    } finally { setBusy('') }
  }

  async function buildForum() {
    try {
      const next = composeForum(project)
      if (project.blocks[0]?.id !== 'forum_start' && !await confirm({
        title:'重新生成固定分镜？', description:'将替换原有分镜、口播修改和配音绑定。'
      })) return
      mutate(()=>next)
      setSelectedId(next.blocks[0].id)
      setStep(2)
    } catch(e) { toast.error(e instanceof Error ? e.message : '请检查选帖') }
  }

  async function handleIngestUrl() {
    if (!urlInput.trim()) return toast.error('请先粘贴网页或 GitHub 链接')
    setBusy('正在抓取网页与项目正文…')
    try {
      if (dirty) await saveToDisk(undefined, true)
      const res = await fetch(`/api/projects/${project.id}/ingest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: urlInput.trim() }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '抓取失败')
      applyServerProject(data.project)
      toast.success(`已提取 ${data.fetchedChars} 字原文素材`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '抓取失败')
    } finally {
      setBusy('')
    }
  }

  // Step 1: Asset Upload (images & screencast videos)
  async function handleUploadFiles(files: FileList | File[] | null) {
    // Snapshot FileList immediately before input.value is cleared by the caller
    const list = files ? Array.from(files) : []
    if (!list.length) return
    setBusy(`正在上传 ${list.length} 个素材文件…`)
    try {
      if (dirty) await saveToDisk(undefined, true)
      let latest = project
      let uploaded = 0
      for (const file of list) {
        const dims = await probeMediaDimensions(file)
        const form = new FormData()
        form.append('file', file)
        if (dims.width) form.append('width', String(dims.width))
        if (dims.height) form.append('height', String(dims.height))
        if (dims.durationSec) form.append('durationSec', String(dims.durationSec))
        const res = await fetch(`/api/projects/${project.id}/assets`, {
          method: 'POST',
          body: form,
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || `上传 ${file.name} 失败`)
        latest = data.project
        uploaded++
      }
      applyServerProject(latest)
      toast.success(`已添加 ${uploaded} 个素材到本地素材池`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '上传素材失败')
    } finally {
      setBusy('')
    }
  }

  async function handleDeleteAsset(assetId: string) {
    const ok = await confirm({ title: '从工程删除此素材？', description: '关联它的分镜会取消绑定。', destructive: true })
    if (!ok) return
    try {
      if (dirty) await saveToDisk(undefined, true)
      const res = await fetch(`/api/projects/${project.id}/assets?assetId=${assetId}`, { method: 'DELETE' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '删除失败')
      applyServerProject(data.project)
      toast.success('已删除素材')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败')
    }
  }

  async function handleDescribeAsset(assetId: string) {
    setBusy('AI 识图连接器正在分析截图内容…')
    try {
      if (dirty) await saveToDisk(undefined, true)
      const res = await fetch(`/api/projects/${project.id}/assets/describe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assetId, providerId: visionProviderId || undefined }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'AI 识图失败')
      applyServerProject(data.project)
      toast.success('已生成截图摘要')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'AI 识图失败')
    } finally {
      setBusy('')
    }
  }

  // Step 1/2/4: AI Generation
  async function handleGenerate(mode: 'full' | 'rewrite-block' | 'packaging' | 'choreograph', blockId?: string) {
    if (mode === 'full') {
      const ok = await confirm({
        title: '用 AI 根据素材生成整套分镜？',
        description: '生成结果会先进入分镜审校表（口播/强调/画面/预估时长），你确认后才替换当前分镜，不会直接覆盖。',
      })
      if (!ok) return
    }
    setBusy(
      mode === 'full'
        ? 'AI 导演正在按主题模板与动效库拆解分镜脚本…'
        : mode === 'choreograph'
          ? 'AI 视觉导演正在按画幅和台词语义一键重排动画积木（保留配音）…'
          : mode === 'packaging'
            ? 'AI 正在生成封面文案与标题包…'
            : 'AI 正在重写当前分镜…',
    )
    try {
      const saved = dirty ? await saveToDisk(undefined, true) : project
      if (!saved) return
      const res = await fetch(`/api/projects/${project.id}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          providerId,
          visionProviderId: visionProviderId || undefined,
          blockId,
          instruction: mode === 'rewrite-block' ? rewriteHint : extraPrompt,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '生成失败')
      const directorTag = data.director?.usedMultimodal ? `（多模态看图 · ${data.director.modelUsed}）` : ''
      if (mode === 'full') {
        // Storyboard review gate: hold as pending preview, don't overwrite.
        setPendingPreview(data.preview)
        toast.success(`已生成 ${data.preview.blocks.length} 块分镜${directorTag}，请审校后确认应用`)
        return
      }
      applyServerProject(data.project)
      if (mode === 'choreograph') {
        toast.success(`AI 视觉导演已完成全片编排${directorTag}，原有配音已完整保留！`)
      } else if (mode === 'packaging') {
        toast.success('封面文案与爆款标题已更新')
      } else {
        toast.success(`当前分镜已重写${directorTag}`)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '生成失败'
      toast.error(msg)
    } finally {
      setBusy('')
    }
  }

  async function handleApplyPreview() {
    if (!pendingPreview) return
    setBusy('正在应用已确认的分镜…')
    try {
      if (dirty) await saveToDisk(undefined, true)
      const res = await fetch(`/api/projects/${project.id}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'apply-preview', preview: pendingPreview }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '应用分镜失败')
      applyServerProject(data.project)
      setPendingPreview(null)
      setSelectedId(data.project.blocks[0]?.id ?? '')
      setStep(2)
      toast.success('分镜已应用，可以开始配音了')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '应用分镜失败')
    } finally {
      setBusy('')
    }
  }

  // Step 3: Voice Synthesis (all blocks or single block, supports seed re-roll)
  async function handleSynthesize(blockIds?: string[], force = false) {
    setBusy(blockIds?.length ? '正在为当前分镜合成语音…' : '正在批量合成全片语音（单次加载 Qwen3-TTS 模型）…')
    try {
      const saved = dirty ? await saveToDisk(undefined, true) : project
      if (!saved) return
      const res = await fetch(`/api/projects/${project.id}/voice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ blockIds, force }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '配音合成失败')
      applyServerProject(data.project)
      toast.success(`配音完成：新合成 ${data.synthesized} 段，复用缓存 ${data.reused} 段`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '配音失败')
    } finally {
      setBusy('')
    }
  }

  async function handleRerollBlockVoice(block: SceneBlock) {
    const nextSeed = Math.floor(Math.random() * 900000) + 100
    const nextProject: VideoProject = {
      ...project,
      blocks: project.blocks.map((b) => (b.id === block.id ? { ...b, seed: nextSeed } : b)),
    }
    projectRef.current = nextProject
    editSeqRef.current++
    setProject(nextProject)
    const saved = await saveToDisk(nextProject, true)
    if (!saved) return
    setBusy(`正在用新种子 #${nextSeed} 重新抽卡配音…`)
    try {
      const res = await fetch(`/api/projects/${project.id}/voice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ blockIds: [block.id], force: true }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '抽卡配音失败')
      applyServerProject(data.project)
      toast.success(`已用新种子 #${nextSeed} 重新合成，点击试听`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '抽卡配音失败')
    } finally {
      setBusy('')
    }
  }

  // Step 4: Trigger Export
  async function handleExport(aspect: AspectRatio) {
    try {
      const saved = dirty ? await saveToDisk(undefined, true) : project
      if (!saved) return
      const res = await fetch(`/api/projects/${project.id}/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aspect, autoVoiceMissing: true }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '提交导出失败')
      setExportJob(data.job)
      toast.info(`已开始导出 ${aspect} 成片 + 封面 PNG + SRT 字幕`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导出失败')
    }
  }

  async function handleCancelExport() {
    if (!exportJob) return
    await fetch(`/api/projects/${project.id}/export?jobId=${exportJob.id}`, { method: 'DELETE' }).catch(() => {})
    toast.info('已请求取消导出')
  }

  // Helper: single-block preview props for Step 2 right pane
  const singleBlockPreview = useMemo(() => {
    if (!activeBlock) return null
    const subProject: VideoProject = { ...project, blocks: [activeBlock] }
    const subTl = computeTimeline(subProject)
    return { subProject, subTl }
  }, [project, activeBlock])

  return (
    <div className="max-w-[1520px] space-y-5">
      {/* Top Bar */}
      <header className="card flex flex-wrap items-center gap-3 px-4 py-3">
        <Link href="/" className="btn py-1.5 text-xs">
          <ArrowLeft size={14} />
          工程库
        </Link>

        <div className="min-w-[200px] flex-1">
          <div className="flex items-center gap-2">
            <span className="rounded bg-violet-50 px-2 py-0.5 text-[11px] font-bold text-primary">
              {blueprint.name}
            </span>
            <input
              aria-label="项目标题"
              className="w-full max-w-md border-none bg-transparent text-base font-bold text-neutral-900 outline-none focus:ring-0"
              value={project.title}
              onChange={(e) => mutate((p) => ({ ...p, title: e.target.value }))}
            />
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-neutral-500">
            <span>{project.blocks.length} 块分镜</span>
            <span>·</span>
            <span>{project.assets.length} 个素材</span>
            <span>·</span>
            <span>
              配音 {voicedCount}/{project.blocks.length}
            </span>
            <span>·</span>
            <span>总时长约 {formatSec(timeline.totalSec)}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link href="/connectors" className="btn py-1.5 text-xs">
            <Plug size={14} />
            AI 连接器
          </Link>
          <button
            type="button"
            className="btn py-1.5 text-xs"
            disabled={saving || !dirty}
            onClick={() => void saveToDisk()}
          >
            <Save size={14} />
            {saving ? '保存中…' : dirty ? '保存修改' : '已自动保存'}
          </button>
          <button type="button" className="btn-primary py-1.5 text-xs" disabled={needsForum} onClick={() => setStep(4)}>
            <Download size={14} />
            去导出成片
          </button>
        </div>
      </header>

      {/* 4-Step Pipeline Stepper */}
      <nav className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {STEPS.map((s) => {
          const active = step === s.id
          return (
            <button
              key={s.id}
              type="button"
              disabled={needsForum && s.id > 1}
              onClick={() => setStep(s.id)}
              className={`flex items-center gap-3 rounded-xl border px-4 py-3 text-left transition ${
                active
                  ? 'border-primary bg-primary text-white shadow-md'
                  : 'border-neutral-200 bg-white text-neutral-700 hover:border-primary/40 hover:bg-violet-50/40'
              }`}
            >
              <span
                className={`flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-extrabold ${
                  active ? 'bg-white text-primary' : 'bg-neutral-100 text-neutral-600'
                }`}
              >
                {s.id}
              </span>
              <div className="min-w-0">
                <div className="text-sm font-bold">{forum && s.id === 1 ? '选帖与截图' : s.label}</div>
                <div className={`truncate text-xs ${active ? 'text-white/80' : 'text-neutral-500'}`}>{forum && s.id === 1 ? '日榜 / 主楼 / 热评' : s.desc}</div>
              </div>
              {s.id < 4 ? (
                <ChevronRight size={15} className={`ml-auto shrink-0 ${active ? 'text-white/70' : 'text-neutral-300'}`} />
              ) : null}
            </button>
          )
        })}
      </nav>

      {forum && !needsForum && step !== 1 ? (
        <section className="card space-y-2 p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong>目标 2～3 分钟　·　{voicedCount === project.blocks.length ? '配音时长（含停顿）' : '预估时长'} {formatSec(timeline.totalSec)}</strong>
            <span>{project.blocks.reduce((sum,b)=>sum+b.text.trim().length,0)} 字　·　CAB Voice　{voicedCount}/{project.blocks.length} 段</span>
          </div>
          <div className="relative h-2 overflow-hidden rounded-full bg-neutral-100">
            <div className="absolute inset-y-0 left-1/2 w-1/4 bg-emerald-200" />
            <div className="absolute inset-y-0 w-1 bg-slate-900" style={{left:Math.min(99.5,timeline.totalSec / 2.4)+'%'}}/>
          </div>
          {durationHint ? <p className="text-amber-800">{durationHint}</p> : null}
          {!voiceOptions.length ? <p className="text-red-700">未找到 CAB Voice 人物，请先在音色工作台配置。</p> : null}
        </section>
      ) : null}
      {/* Global Busy Banner */}
      {busy ? (
        <div className="flex items-center justify-between gap-2.5 rounded-xl border border-primary/30 bg-violet-50 px-4 py-3 text-sm font-medium text-primary">
          <span className="flex items-center gap-2.5">
            <Loader2 size={16} className="animate-spin" />
            {busy}
          </span>
          <span className="font-mono text-xs text-primary/75">已耗时 {busySec}s</span>
        </div>
      ) : null}

      {/* ===================================================================== */}
      {/* STEP 1: MATERIAL INGEST & ASSETS                                      */}
      {/* ===================================================================== */}
      {/* Storyboard review gate (B4): generated storyboard awaiting confirmation */}
      {pendingPreview ? (
        <section className="card space-y-3 border-primary/40 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="text-sm">分镜审校 · {pendingPreview.title || project.title}</strong>
            <span className="text-xs text-neutral-500">
              共 {pendingPreview.blocks.length} 块 · 预估总时长{' '}
              {formatSec(computeTimeline({ ...project, blocks: pendingPreview.blocks }).totalSec)}
              （按口播字数估算，配音后以实际音频为准）。确认前不会替换当前分镜，也不会开始配音。
            </span>
            <span className="ml-auto flex gap-2">
              <button type="button" className="btn py-1.5 text-xs" disabled={!!busy} onClick={() => setPendingPreview(null)}>
                放弃这版
              </button>
              <button type="button" className="btn-primary py-1.5 text-xs" disabled={!!busy} onClick={() => void handleApplyPreview()}>
                <CheckCircle2 size={14} />
                确认应用分镜
              </button>
            </span>
          </div>
          <div className="max-h-[420px] overflow-auto rounded-xl border border-neutral-200">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-neutral-50 text-neutral-500">
                <tr>
                  <th className="px-3 py-2 font-medium">#</th>
                  <th className="px-3 py-2 font-medium">口播</th>
                  <th className="px-3 py-2 font-medium">强调</th>
                  <th className="px-3 py-2 font-medium">画面</th>
                  <th className="px-3 py-2 font-medium">预估时长</th>
                </tr>
              </thead>
              <tbody>
                {computeTimeline({ ...project, blocks: pendingPreview.blocks }).entries.map((entry, i) => (
                  <tr key={entry.block.id} className="border-t border-neutral-100 align-top">
                    <td className="px-3 py-2 text-neutral-400">{i + 1}</td>
                    <td className="max-w-[420px] px-3 py-2">
                      <div>{entry.block.text}</div>
                      {entry.block.spokenText && entry.block.spokenText !== entry.block.text ? (
                        <div className="mt-0.5 text-neutral-400">读音：{entry.block.spokenText}</div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 font-semibold text-primary">{entry.block.emphasis || '—'}</td>
                    <td className="px-3 py-2">
                      <div>
                        {BLOCK_CATALOG[entry.block.type]?.name || entry.block.type}
                        {entry.block.headline ? ` · ${entry.block.headline}` : ''}
                      </div>
                      {entry.block.assetId ? (
                        <div className="mt-0.5 text-neutral-400">
                          素材：{project.assets.find((a) => a.id === entry.block.assetId)?.name || entry.block.assetId}
                        </div>
                      ) : null}
                      {entry.block.motionReason ? (
                        <div className="mt-0.5 text-neutral-400">{entry.block.motionReason}</div>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums">{entry.durationSec.toFixed(1)}s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pendingPreview.packaging?.coverTitle ? (
            <p className="text-xs text-neutral-500">
              封面文案：{pendingPreview.packaging.coverTitle}
              {pendingPreview.packaging.coverSubtitle ? ` · ${pendingPreview.packaging.coverSubtitle}` : ''}
            </p>
          ) : null}
        </section>
      ) : null}

      {step === 1 && project.workflow === 'linux-daily' ? (
        <ForumDesk project={project} assets={assetUrls} busy={!!busy} run={collectForum}
          change={forumTopics=>mutate(prev=>withForumDraft(prev,forumTopics))} compose={buildForum}/>
      ) : step === 1 ? (
        <div className="grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
          <section className="card space-y-4 p-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold">
                  <FileText size={18} className="text-primary" />
                  1. 原始素材与链接抓取
                </h2>
                <p className="mt-0.5 text-xs text-neutral-500">
                  支持直接粘贴 GitHub 仓库、文章链接自动抓正文，或手动粘贴推文/笔记/实测记录。
                </p>
              </div>
            </div>

            <div className="flex gap-2">
              <div className="relative flex-1">
                <Link2 size={15} className="pointer-events-none absolute left-3 top-3 text-neutral-400" />
                <input
                  className="input pl-9"
                  placeholder="粘贴 GitHub / 博客 / 资讯链接，一键提取正文…"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                />
              </div>
              <button
                type="button"
                disabled={!!busy}
                onClick={handleIngestUrl}
                className="btn shrink-0"
              >
                抓取正文
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label">栏目名称（显示在视频左上角）</label>
                <input
                  className="input"
                  value={project.seriesName}
                  onChange={(e) => mutate((p) => ({ ...p, seriesName: e.target.value }))}
                />
              </div>
              <div>
                <label className="label">信息来源 / 作者署名</label>
                <input
                  className="input"
                  placeholder="例如 @victormustar · X / GitHub"
                  value={project.source.sourceAuthor}
                  onChange={(e) =>
                    mutate((p) => ({ ...p, source: { ...p.source, sourceAuthor: e.target.value } }))
                  }
                />
              </div>
            </div>

            <div>
              <label className="label">原始素材正文（发给 AI 导演拆解成结构化分镜）</label>
              <textarea
                rows={10}
                className="input font-mono text-xs leading-relaxed"
                placeholder="把新闻原文、实操步骤、Prompt、性能数据或你的吐槽要点粘在这里…"
                value={project.source.rawText}
                onChange={(e) => mutate((p) => ({ ...p, source: { ...p.source, rawText: e.target.value } }))}
              />
            </div>

            <div className="rounded-xl border border-violet-200 bg-violet-50/60 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-bold text-primary">AI 导演一键生成全片分镜</div>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="选择文本连接器"
                    className="input w-auto py-1.5 text-xs"
                    value={providerId}
                    onChange={(e) => setProviderId(e.target.value)}
                  >
                    {!initialProviders.length ? (
                      <option value="">暂无可用文本连接器</option>
                    ) : (
                      initialProviders.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.isDefault ? '★ ' : ''}
                          {p.name}
                        </option>
                      ))
                    )}
                  </select>
                  <Link href="/connectors/new" className="text-xs font-medium text-primary hover:underline">
                    管理连接器
                  </Link>
                </div>
              </div>
              <input
                className="input mt-2.5 text-xs"
                placeholder="可选：补充导演要求，例如“更犀利一点，重点突出 0 成本和避坑”"
                value={extraPrompt}
                onChange={(e) => setExtraPrompt(e.target.value)}
              />
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => void handleGenerate('full')}
                  className="btn-primary"
                >
                  <Sparkles size={15} />
                  按「{blueprint.name}」模板生成分镜
                </button>
                <button type="button" className="btn" onClick={() => setStep(2)}>
                  跳过 AI，直接手动编分镜 →
                </button>
              </div>
            </div>
          </section>

          <section className="card flex flex-col space-y-4 p-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold">
                  <Upload size={18} className="text-primary" />
                  2. 本地素材池（截图 + MP4/MOV 录屏）
                </h2>
                <p className="mt-0.5 text-xs text-neutral-500">
                  直存本地磁盘，不再限制 29MB Base64。给素材写一句话说明，AI 编剧会自动配对分镜。
                </p>
              </div>
              <label className="btn-primary cursor-pointer text-xs">
                <Plus size={15} />
                上传素材
                <input
                  type="file"
                  multiple
                  accept="image/*,video/mp4,video/quicktime,video/webm"
                  className="sr-only"
                  onChange={(e) => {
                    const picked = Array.from(e.target.files ?? [])
                    e.target.value = ''
                    void handleUploadFiles(picked)
                  }}
                />
              </label>
            </div>

            {project.assets.length === 0 ? (
              <label className="flex flex-1 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-neutral-300 bg-neutral-50/70 p-8 text-center transition hover:border-primary/50 hover:bg-violet-50/40">
                <Upload size={32} className="text-neutral-400" />
                <div className="mt-3 text-sm font-semibold text-neutral-700">点击选择截图或录屏视频</div>
                <div className="mt-1 text-xs text-neutral-500">支持 PNG / JPG / WebP / GIF / MP4 / MOV / WebM（单文件最大 200MB）</div>
                <input
                  type="file"
                  multiple
                  accept="image/*,video/mp4,video/quicktime,video/webm"
                  className="sr-only"
                  onChange={(e) => {
                    const picked = Array.from(e.target.files ?? [])
                    e.target.value = ''
                    void handleUploadFiles(picked)
                  }}
                />
              </label>
            ) : (
              <div className="grid gap-3 overflow-y-auto sm:grid-cols-2">
                {project.assets.map((asset) => (
                  <div key={asset.id} className="overflow-hidden rounded-xl border border-neutral-200 bg-neutral-50">
                    <div className="relative aspect-video bg-slate-900">
                      {asset.kind === 'video' ? (
                        <video
                          src={assetUrls[asset.id]}
                          className="h-full w-full object-contain"
                          muted
                          controls
                        />
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={assetUrls[asset.id]} alt={asset.name} className="h-full w-full object-contain" />
                      )}
                      <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded bg-black/70 px-2 py-0.5 text-[11px] font-medium text-white">
                        {asset.kind === 'video' ? <Video size={12} /> : <ImageIcon size={12} />}
                        {asset.kind === 'video' ? '录屏' : '图片'}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleDeleteAsset(asset.id)}
                        className="absolute right-2 top-2 rounded bg-black/70 p-1 text-white hover:bg-red-600"
                        title="删除素材"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                    <div className="space-y-1.5 p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="truncate text-xs font-semibold text-neutral-800">{asset.name}</div>
                        {asset.kind === 'image' ? (
                          <button
                            type="button"
                            disabled={!!busy}
                            onClick={() => void handleDescribeAsset(asset.id)}
                            className="inline-flex shrink-0 items-center gap-1 rounded bg-violet-50 px-1.5 py-0.5 text-[11px] font-medium text-primary hover:bg-violet-100"
                            title={
                              visionProviders.length
                                ? `使用「${visionProviders[0].name}」自动识别截图内容`
                                : '请先在 AI 连接器中配置支持「识图」的模型'
                            }
                          >
                            <Eye size={11} />
                            AI 识图
                          </button>
                        ) : null}
                      </div>
                      <input
                        className="input py-1 text-xs"
                        placeholder="给 AI 看的一句话描述（可点上方 AI 识图自动生成）"
                        value={asset.summary}
                        onChange={(e) =>
                          mutate((p) => ({
                            ...p,
                            assets: p.assets.map((a) => (a.id === asset.id ? { ...a, summary: e.target.value } : a)),
                          }))
                        }
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : null}

      {/* ===================================================================== */}
      {/* STEP 2: STORYBOARD & SCENE BLOCKS                                     */}
      {/* ===================================================================== */}
      {step === 2 && forum && activeBlock && singleBlockPreview ? (
        <div className="grid items-start gap-5 lg:grid-cols-2">
          <section className="card space-y-3 p-5">
            <strong>分镜流 · {project.blocks.length} 块</strong>
            <p className="text-sm text-neutral-500">选择片段预览，核对口播与截图。返回选帖页可以更换截图并重新生成。</p>
            {project.blocks.map((b,i) => (
              <div className={selectedIndex === i ? 'rounded-xl bg-amber-50 p-3' : 'p-3'} key={b.id}>
                <button className="mb-2 text-left text-sm font-bold" onClick={() => setSelectedId(b.id)}>
                  {i+1}　{b.kicker}　{b.headline}
                </button>
                {b.kicker === '主楼' ? (
                  <label className="block text-xs text-neutral-500">
                    帖子大标题 · 回车换行，同步到该帖热评
                    <textarea className="input my-2 w-full" rows={3} maxLength={60} value={b.headline}
                      onFocus={() => setSelectedId(b.id)}
                      onChange={e => {
                        const headline = e.target.value
                        mutate(prev => ({
                          ...prev,
                          blocks: prev.blocks.map(row => row.type === 'spotlight' && row.emphasis === b.emphasis
                            ? {...row, headline} : row),
                        }))
                      }} />
                  </label>
                ) : null}
                <textarea aria-label={b.kicker + '口播'} className="input w-full" rows={3} maxLength={240} value={b.text}
                  onFocus={() => setSelectedId(b.id)}
                  onChange={e => updateBlock(b.id,{text:e.target.value, spokenText:'', audio:undefined})}/>
              </div>
            ))}
          </section>
          <section className="card space-y-4 p-5 lg:sticky lg:top-4">
            <Player key={activeBlock.id} component={StudioMovie}
              inputProps={{project:singleBlockPreview.subProject,assetUrls,audioUrls}}
              compositionWidth={singleBlockPreview.subTl.width} compositionHeight={singleBlockPreview.subTl.height}
              durationInFrames={singleBlockPreview.subTl.totalFrames} fps={FPS} controls initialFrame={24}
              style={{width:'100%'}} />
            <button className="btn-primary w-full" onClick={()=>setStep(3)}>确认口播，进入配音 →</button>
          </section>
        </div>
      ) : step === 2 && activeBlock ? (
        <div className="grid items-start gap-5 xl:grid-cols-[290px_minmax(0,1fr)_380px]">
          {/* Left: Storyboard Block List */}
          <aside className="card flex flex-col p-3.5">
            <div className="mb-3 flex items-center justify-between">
              <strong className="text-sm">分镜流 · {project.blocks.length} 块</strong>
              <span className="text-xs text-neutral-500">总计 {formatSec(timeline.totalSec)}</span>
            </div>

            <button
              type="button"
              disabled={!!busy}
              onClick={() => void handleGenerate('choreograph')}
              className="mb-3 flex w-full items-center justify-center gap-1.5 rounded-xl border border-primary/30 bg-violet-50 px-3 py-2 text-xs font-bold text-primary transition hover:bg-violet-100 disabled:opacity-50"
              title="不改口播和已合成的配音，由 AI 按动效库和当前横竖屏画幅一键重排视觉积木与运镜"
            >
              <Sparkles size={14} />
              AI 一键排动画（保留配音）
            </button>

            <div className="max-h-[540px] space-y-2 overflow-y-auto pr-1">
              {project.blocks.map((b, i) => {
                const selected = b.id === activeBlock.id
                const entry = timeline.entries[i]
                return (
                  <div
                    key={b.id}
                    className={`rounded-xl border p-2.5 transition ${
                      selected
                        ? 'border-primary bg-violet-50/70 shadow-sm'
                        : 'border-neutral-200 bg-white hover:border-neutral-300'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedId(b.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-1.5 text-[11px]">
                          <span className="font-mono font-bold text-primary">
                            {String(i + 1).padStart(2, '0')}
                          </span>
                          <span className="rounded bg-neutral-100 px-1.5 py-0.5 font-semibold text-neutral-700">
                            {BLOCK_CATALOG[b.type].short}
                          </span>
                          <span className="ml-auto font-mono text-neutral-400">
                            {entry ? `${entry.durationSec.toFixed(1)}s` : ''}
                          </span>
                          {b.audio?.file ? (
                            <CheckCircle2 size={12} className="text-emerald-600" />
                          ) : null}
                        </div>
                        <div className="mt-1 truncate text-xs font-bold text-neutral-900">
                          {b.headline || '未命名分镜'}
                        </div>
                        <div className="mt-0.5 line-clamp-2 text-[11px] text-neutral-500">{b.text}</div>
                      </button>

                      <div className="flex flex-col gap-0.5 text-neutral-400">
                        <button
                          type="button"
                          disabled={i === 0}
                          onClick={() => moveBlock(i, -1)}
                          className="rounded p-0.5 hover:bg-neutral-100 hover:text-neutral-800 disabled:opacity-30"
                        >
                          <ArrowUp size={13} />
                        </button>
                        <button
                          type="button"
                          disabled={i === project.blocks.length - 1}
                          onClick={() => moveBlock(i, 1)}
                          className="rounded p-0.5 hover:bg-neutral-100 hover:text-neutral-800 disabled:opacity-30"
                        >
                          <ArrowDown size={13} />
                        </button>
                        <button
                          type="button"
                          disabled={project.blocks.length <= 1}
                          onClick={() => void removeBlock(b.id)}
                          className="rounded p-0.5 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>

            <div className="mt-3 border-t pt-3">
              <div className="mb-2 text-xs font-semibold text-neutral-500">添加分镜积木</div>
              <div className="flex flex-wrap gap-1.5">
                {blueprint.allowedBlocks.map((bt) => (
                  <button
                    key={bt}
                    type="button"
                    onClick={() => addBlock(bt)}
                    className="rounded-lg border border-neutral-200 bg-neutral-50 px-2 py-1 text-xs font-medium text-neutral-700 hover:border-primary hover:bg-violet-50 hover:text-primary"
                  >
                    + {BLOCK_CATALOG[bt].short}
                  </button>
                ))}
              </div>
            </div>
          </aside>

          {/* Middle: Active Block Editor */}
          <section className="card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <div>
                <div className="text-xs font-semibold text-primary">
                  正在编辑第 {selectedIndex + 1} 块 · {BLOCK_CATALOG[activeBlock.type].name}
                </div>
                <p className="text-xs text-neutral-500">
                  {BLOCK_CATALOG[activeBlock.type].description}
                  <span className="ml-1.5 text-primary/80">动效：{BLOCK_CATALOG[activeBlock.type].animationStyle}</span>
                </p>
                {activeBlock.motionReason ? (
                  <p className="mt-1 rounded-md bg-violet-50 px-2.5 py-1 text-[11px] text-primary">
                    导演选型理由：{activeBlock.motionReason}
                  </p>
                ) : null}
              </div>
              <select
                aria-label="切换分镜积木类型"
                className="input w-auto py-1.5 text-xs font-semibold"
                value={activeBlock.type}
                onChange={(e) => updateBlock(activeBlock.id, { type: e.target.value as BlockType })}
              >
                {Object.values(BLOCK_CATALOG).map((meta) => (
                  <option key={meta.type} value={meta.type}>
                    积木：{meta.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Common Copy Fields */}
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="label">角标 / 章节标签</label>
                <input
                  className="input"
                  value={activeBlock.kicker}
                  onChange={(e) => updateBlock(activeBlock.id, { kicker: e.target.value })}
                  placeholder="例如 STEP 01"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="label">画面主标题</label>
                <input
                  className="input font-semibold"
                  value={activeBlock.headline}
                  onChange={(e) => updateBlock(activeBlock.id, { headline: e.target.value })}
                  placeholder="大字展示的核心信息"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label">高亮重点（数字/金句）</label>
                <input
                  className="input"
                  value={activeBlock.emphasis}
                  onChange={(e) => updateBlock(activeBlock.id, { emphasis: e.target.value })}
                  placeholder="例如 1,113 块零件"
                />
              </div>
              <div>
                <label className="label">入场音效 (SFX)</label>
                <select
                  className="input"
                  value={activeBlock.sfx}
                  onChange={(e) => updateBlock(activeBlock.id, { sfx: e.target.value as SfxType })}
                >
                  {Object.entries(SFX_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="label">画面补充说明</label>
              <input
                className="input"
                value={activeBlock.note}
                onChange={(e) => updateBlock(activeBlock.id, { note: e.target.value })}
                placeholder="卡片下方的简短说明"
              />
            </div>

            <div>
              <label className="label">口播字幕（画面显示，并在 Step 3 驱动配音）</label>
              <textarea
                rows={3}
                className="input"
                value={activeBlock.text}
                onChange={(e) => updateBlock(activeBlock.id, { text: e.target.value })}
                placeholder="输入这段画面对应的口播文案…"
              />
            </div>

            {/* Block-Type Specific Config */}
            {activeBlock.type === 'stat-grid' ? (
              <div className="space-y-2.5 rounded-xl border border-neutral-200 bg-neutral-50 p-3.5">
                <div className="flex items-center justify-between">
                  <strong className="text-xs text-neutral-700">指标暴击卡片（2~4 张，随口播自动轮流点亮）</strong>
                  <button
                    type="button"
                    className="btn py-1 text-xs"
                    disabled={activeBlock.stats.length >= 4}
                    onClick={() =>
                      updateBlock(activeBlock.id, {
                        stats: [
                          ...activeBlock.stats,
                          { label: '核心卖点', value: '97ms', detail: '简短补充', accent: false },
                        ],
                      })
                    }
                  >
                    + 添加指标卡
                  </button>
                </div>
                {activeBlock.stats.map((st, idx) => (
                  <div key={idx} className="grid grid-cols-[1fr_100px_1.3fr_auto_auto] items-center gap-2">
                    <input
                      className="input py-1.5 text-xs"
                      value={st.label}
                      placeholder="指标名"
                      onChange={(e) =>
                        updateBlock(activeBlock.id, {
                          stats: activeBlock.stats.map((r, i) => (i === idx ? { ...r, label: e.target.value } : r)),
                        })
                      }
                    />
                    <input
                      className="input py-1.5 font-mono text-xs font-bold"
                      value={st.value}
                      placeholder="3 秒"
                      onChange={(e) =>
                        updateBlock(activeBlock.id, {
                          stats: activeBlock.stats.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)),
                        })
                      }
                    />
                    <input
                      className="input py-1.5 text-xs"
                      value={st.detail}
                      placeholder="一句话说明"
                      onChange={(e) =>
                        updateBlock(activeBlock.id, {
                          stats: activeBlock.stats.map((r, i) => (i === idx ? { ...r, detail: e.target.value } : r)),
                        })
                      }
                    />
                    <label className="flex items-center gap-1 text-xs">
                      <input
                        type="checkbox"
                        checked={st.accent}
                        onChange={(e) =>
                          updateBlock(activeBlock.id, {
                            stats: activeBlock.stats.map((r, i) => (i === idx ? { ...r, accent: e.target.checked } : r)),
                          })
                        }
                      />
                      高亮
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        updateBlock(activeBlock.id, { stats: activeBlock.stats.filter((_, i) => i !== idx) })
                      }
                      className="p-1 text-neutral-400 hover:text-red-600"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            {activeBlock.type === 'pipeline' ? (
              <div className="space-y-2.5 rounded-xl border border-neutral-200 bg-neutral-50 p-3.5">
                <div className="flex items-center justify-between">
                  <strong className="text-xs text-neutral-700">原理 / 工作流节点（2~5 步，随口播逐节点推进点亮）</strong>
                  <button
                    type="button"
                    className="btn py-1 text-xs"
                    disabled={activeBlock.steps.length >= 5}
                    onClick={() =>
                      updateBlock(activeBlock.id, {
                        steps: [
                          ...activeBlock.steps,
                          { title: `步骤 ${activeBlock.steps.length + 1}`, detail: '步骤说明', badge: 'STEP' },
                        ],
                      })
                    }
                  >
                    + 添加节点
                  </button>
                </div>
                {activeBlock.steps.map((st, idx) => (
                  <div key={idx} className="grid grid-cols-[1fr_1.4fr_90px_auto] items-center gap-2">
                    <input
                      className="input py-1.5 text-xs font-semibold"
                      value={st.title}
                      placeholder="节点标题"
                      onChange={(e) =>
                        updateBlock(activeBlock.id, {
                          steps: activeBlock.steps.map((r, i) => (i === idx ? { ...r, title: e.target.value } : r)),
                        })
                      }
                    />
                    <input
                      className="input py-1.5 text-xs"
                      value={st.detail}
                      placeholder="核心动作说明"
                      onChange={(e) =>
                        updateBlock(activeBlock.id, {
                          steps: activeBlock.steps.map((r, i) => (i === idx ? { ...r, detail: e.target.value } : r)),
                        })
                      }
                    />
                    <input
                      className="input py-1.5 font-mono text-xs"
                      value={st.badge}
                      placeholder="角标"
                      onChange={(e) =>
                        updateBlock(activeBlock.id, {
                          steps: activeBlock.steps.map((r, i) => (i === idx ? { ...r, badge: e.target.value } : r)),
                        })
                      }
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateBlock(activeBlock.id, { steps: activeBlock.steps.filter((_, i) => i !== idx) })
                      }
                      className="p-1 text-neutral-400 hover:text-red-600"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            {activeBlock.type === 'checklist' ? (
              <div className="space-y-2.5 rounded-xl border border-neutral-200 bg-neutral-50 p-3.5">
                <div className="flex items-center justify-between">
                  <strong className="text-xs text-neutral-700">选型 / 避坑清单项（随口播逐条高亮）</strong>
                  <button
                    type="button"
                    className="btn py-1 text-xs"
                    disabled={activeBlock.checklist.length >= 5}
                    onClick={() =>
                      updateBlock(activeBlock.id, {
                        checklist: [
                          ...activeBlock.checklist,
                          { title: '要点标题', detail: '详细说明', tone: 'good' },
                        ],
                      })
                    }
                  >
                    + 添加条目
                  </button>
                </div>
                {activeBlock.checklist.map((item, idx) => (
                  <div key={idx} className="grid grid-cols-[88px_1fr_1.4fr_auto] items-center gap-2">
                    <select
                      className="input py-1.5 text-xs"
                      value={item.tone}
                      onChange={(e) =>
                        updateBlock(activeBlock.id, {
                          checklist: activeBlock.checklist.map((r, i) =>
                            i === idx ? { ...r, tone: e.target.value as 'good' | 'warn' | 'bad' | 'info' } : r,
                          ),
                        })
                      }
                    >
                      <option value="good">✓ 推荐</option>
                      <option value="info">i 说明</option>
                      <option value="warn">! 提醒</option>
                      <option value="bad">✕ 避坑</option>
                    </select>
                    <input
                      className="input py-1.5 text-xs font-semibold"
                      value={item.title}
                      placeholder="要点标题"
                      onChange={(e) =>
                        updateBlock(activeBlock.id, {
                          checklist: activeBlock.checklist.map((r, i) =>
                            i === idx ? { ...r, title: e.target.value } : r,
                          ),
                        })
                      }
                    />
                    <input
                      className="input py-1.5 text-xs"
                      value={item.detail}
                      placeholder="具体解释"
                      onChange={(e) =>
                        updateBlock(activeBlock.id, {
                          checklist: activeBlock.checklist.map((r, i) =>
                            i === idx ? { ...r, detail: e.target.value } : r,
                          ),
                        })
                      }
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateBlock(activeBlock.id, { checklist: activeBlock.checklist.filter((_, i) => i !== idx) })
                      }
                      className="p-1 text-neutral-400 hover:text-red-600"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            {activeBlock.type === 'prompt' ? (
              <div className="space-y-2 rounded-xl border border-neutral-200 bg-neutral-50 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-xs text-neutral-700">Prompt / 终端代码窗口内容</strong>
                  <input
                    className="input w-48 py-1 font-mono text-xs"
                    value={activeBlock.codeTitle}
                    onChange={(e) => updateBlock(activeBlock.id, { codeTitle: e.target.value })}
                    placeholder="prompt.md"
                  />
                </div>
                <textarea
                  rows={6}
                  className="input font-mono text-xs"
                  value={activeBlock.code}
                  onChange={(e) => updateBlock(activeBlock.id, { code: e.target.value })}
                  placeholder="粘贴要以打字机效果展示的提示词或终端命令…"
                />
              </div>
            ) : null}

            {activeBlock.type === 'compare' ? (
              <div className="grid gap-3 rounded-xl border border-neutral-200 bg-neutral-50 p-3.5 sm:grid-cols-2">
                <div className="space-y-2">
                  <input
                    className="input py-1.5 text-xs font-semibold"
                    value={activeBlock.beforeLabel}
                    onChange={(e) => updateBlock(activeBlock.id, { beforeLabel: e.target.value })}
                    placeholder="左侧标题：传统做法"
                  />
                  <textarea
                    rows={3}
                    className="input text-xs"
                    value={activeBlock.beforeText}
                    onChange={(e) => updateBlock(activeBlock.id, { beforeText: e.target.value })}
                    placeholder="传统做法的痛点…"
                  />
                </div>
                <div className="space-y-2">
                  <input
                    className="input py-1.5 text-xs font-semibold"
                    value={activeBlock.afterLabel}
                    onChange={(e) => updateBlock(activeBlock.id, { afterLabel: e.target.value })}
                    placeholder="右侧标题：AI 骚操作"
                  />
                  <textarea
                    rows={3}
                    className="input text-xs"
                    value={activeBlock.afterText}
                    onChange={(e) => updateBlock(activeBlock.id, { afterText: e.target.value })}
                    placeholder="新方案的爽点与结果…"
                  />
                </div>
              </div>
            ) : null}

            {activeBlock.type === 'benchmark' ? (
              <div className="space-y-2.5 rounded-xl border border-neutral-200 bg-neutral-50 p-3.5">
                <div className="flex items-center justify-between">
                  <strong className="text-xs text-neutral-700">动态柱状图数据行</strong>
                  <button
                    type="button"
                    className="btn py-1 text-xs"
                    disabled={activeBlock.benchmarks.length >= 6}
                    onClick={() =>
                      updateBlock(activeBlock.id, {
                        benchmarks: [
                          ...activeBlock.benchmarks,
                          { label: '新指标', value: 100, displayValue: '100', highlight: false },
                        ],
                      })
                    }
                  >
                    + 添加一行
                  </button>
                </div>
                {activeBlock.benchmarks.map((row, idx) => (
                  <div key={idx} className="grid grid-cols-[1fr_90px_110px_auto_auto] items-center gap-2">
                    <input
                      className="input py-1.5 text-xs"
                      value={row.label}
                      placeholder="指标名"
                      onChange={(e) =>
                        updateBlock(activeBlock.id, {
                          benchmarks: activeBlock.benchmarks.map((r, i) =>
                            i === idx ? { ...r, label: e.target.value } : r,
                          ),
                        })
                      }
                    />
                    <input
                      type="number"
                      className="input py-1.5 text-xs"
                      value={row.value}
                      onChange={(e) =>
                        updateBlock(activeBlock.id, {
                          benchmarks: activeBlock.benchmarks.map((r, i) =>
                            i === idx ? { ...r, value: Number(e.target.value) || 0 } : r,
                          ),
                        })
                      }
                    />
                    <input
                      className="input py-1.5 text-xs"
                      value={row.displayValue ?? ''}
                      placeholder="显示文字"
                      onChange={(e) =>
                        updateBlock(activeBlock.id, {
                          benchmarks: activeBlock.benchmarks.map((r, i) =>
                            i === idx ? { ...r, displayValue: e.target.value } : r,
                          ),
                        })
                      }
                    />
                    <label className="flex items-center gap-1 text-xs">
                      <input
                        type="checkbox"
                        checked={row.highlight}
                        onChange={(e) =>
                          updateBlock(activeBlock.id, {
                            benchmarks: activeBlock.benchmarks.map((r, i) =>
                              i === idx ? { ...r, highlight: e.target.checked } : r,
                            ),
                          })
                        }
                      />
                      冠军
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        updateBlock(activeBlock.id, {
                          benchmarks: activeBlock.benchmarks.filter((_, i) => i !== idx),
                        })
                      }
                      className="p-1 text-neutral-400 hover:text-red-600"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            {activeBlock.type === 'dialogue' ? (
              <div className="grid gap-3 rounded-xl border border-neutral-200 bg-neutral-50 p-3.5 sm:grid-cols-2">
                <div>
                  <label className="label">发言角色席位</label>
                  <select
                    className="input text-xs"
                    value={activeBlock.speakerSide}
                    onChange={(e) => {
                      const side = e.target.value as 'left' | 'right'
                      updateBlock(activeBlock.id, {
                        speakerSide: side,
                        speakerLabel:
                          side === 'right' ? project.voiceConfig.secondaryName : project.voiceConfig.primaryName,
                      })
                    }}
                  >
                    <option value="left">左侧 · {project.voiceConfig.primaryName}（主讲）</option>
                    <option value="right">右侧 · {project.voiceConfig.secondaryName}（吐槽位）</option>
                  </select>
                </div>
                <div>
                  <label className="label">角色显示名</label>
                  <input
                    className="input text-xs"
                    value={activeBlock.speakerLabel}
                    onChange={(e) => updateBlock(activeBlock.id, { speakerLabel: e.target.value })}
                  />
                </div>
              </div>
            ) : null}

            {/* Asset Binding + Spotlight Coordinate Picker + Screencast Controls */}
            {BLOCK_CATALOG[activeBlock.type].supportsAsset ? (
              <div className="space-y-3 rounded-xl border border-neutral-200 bg-neutral-50 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-xs text-neutral-700">绑定画面素材（图片或录屏）</strong>
                  <select
                    className="input w-auto py-1.5 text-xs"
                    value={activeBlock.assetId}
                    onChange={(e) => updateBlock(activeBlock.id, { assetId: e.target.value })}
                  >
                    <option value="">不绑定素材（展示纯文字卡片）</option>
                    {project.assets.map((a) => (
                      <option key={a.id} value={a.id}>
                        [{a.kind === 'video' ? '录屏' : '图片'}] {a.name}
                      </option>
                    ))}
                  </select>
                </div>

                {(() => {
                  const asset = project.assets.find((a) => a.id === activeBlock.assetId)
                  if (!asset) return null
                  const effectiveMotion = activeBlock.cameraMotion || 'none'
                  const effectiveFit = activeBlock.mediaFit || 'auto'
                  const effectiveAnnotation: AnnotationStyle =
                    activeBlock.annotationStyle || (activeBlock.showPointer ? 'callout' : 'none')
                  const effectiveZoom = activeBlock.focusZoom ?? 1.32
                  const showZoomSlider =
                    asset.kind === 'image' &&
                    effectiveMotion !== 'none' &&
                    effectiveMotion !== 'pan'
                  const showFocusPicker =
                    asset.kind === 'image' &&
                    (effectiveAnnotation !== 'none' || effectiveMotion === 'focus-zoom')

                  return (
                    <div className="space-y-3">
                      {asset.kind === 'video' ? (
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label className="label">起始裁剪秒数（从第几秒开始播）</label>
                            <input
                              type="number"
                              min={0}
                              step={0.5}
                              className="input text-xs"
                              value={activeBlock.trimStartSec}
                              onChange={(e) =>
                                updateBlock(activeBlock.id, { trimStartSec: Math.max(0, Number(e.target.value) || 0) })
                              }
                            />
                          </div>
                          <div>
                            <label className="label">录屏播放倍速 ({activeBlock.playbackRate.toFixed(1)}x)</label>
                            <input
                              type="range"
                              min={0.5}
                              max={4}
                              step={0.25}
                              className="w-full"
                              value={activeBlock.playbackRate}
                              onChange={(e) =>
                                updateBlock(activeBlock.id, { playbackRate: Number(e.target.value) })
                              }
                            />
                          </div>
                        </div>
                      ) : null}

                      {/* Camera motion + annotation style + fit controls */}
                      <div className="grid gap-3 border-t border-neutral-200/80 pt-3 sm:grid-cols-3">
                        <div>
                          <label className="label">运镜与放大模式</label>
                          <select
                            className="input py-1.5 text-xs"
                            value={effectiveMotion}
                            onChange={(e) =>
                              updateBlock(activeBlock.id, { cameraMotion: e.target.value as CameraMotion })
                            }
                          >
                            {Object.entries(CAMERA_MOTION_LABELS).map(([k, v]) => (
                              <option key={k} value={k}>
                                {v}
                              </option>
                            ))}
                          </select>
                        </div>
                        {asset.kind === 'image' ? (
                          <div>
                            <label className="label">画面标注样式</label>
                            <select
                              className="input py-1.5 text-xs"
                              value={effectiveAnnotation}
                              onChange={(e) => {
                                const style = e.target.value as AnnotationStyle
                                updateBlock(activeBlock.id, {
                                  annotationStyle: style,
                                  showPointer: style !== 'none',
                                })
                              }}
                            >
                              {Object.entries(ANNOTATION_STYLE_LABELS).map(([k, v]) => (
                                <option key={k} value={k}>
                                  {v}
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : null}
                        <div>
                          <label className="label">画面填充方式</label>
                          <select
                            className="input py-1.5 text-xs"
                            value={effectiveFit}
                            onChange={(e) =>
                              updateBlock(activeBlock.id, { mediaFit: e.target.value as MediaFit })
                            }
                          >
                            {Object.entries(MEDIA_FIT_LABELS).map(([k, v]) => (
                              <option key={k} value={k}>
                                {v}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      {effectiveAnnotation === 'callout' ? (
                        <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
                          <div>
                            <label className="label">发光框旁标注文字（选填）</label>
                            <input
                              className="input py-1.5 text-xs"
                              value={activeBlock.calloutLabel || ''}
                              placeholder="例如：15层 MTP 流式解码"
                              onChange={(e) => updateBlock(activeBlock.id, { calloutLabel: e.target.value })}
                            />
                          </div>
                          <div>
                            <label className="label">框选范围 ({activeBlock.focusRadius}%)</label>
                            <input
                              type="range"
                              min={10}
                              max={40}
                              className="mt-2 w-full"
                              value={activeBlock.focusRadius}
                              onChange={(e) => updateBlock(activeBlock.id, { focusRadius: Number(e.target.value) })}
                            />
                          </div>
                        </div>
                      ) : null}

                      {showZoomSlider ? (
                        <div className="flex flex-wrap items-center gap-3 text-xs">
                          <span className="font-medium text-neutral-600">
                            推镜放大倍率 ({effectiveZoom.toFixed(2)}x)
                          </span>
                          <input
                            type="range"
                            min={1.05}
                            max={2.2}
                            step={0.05}
                            className="min-w-[140px] flex-1"
                            value={effectiveZoom}
                            onChange={(e) =>
                              updateBlock(activeBlock.id, { focusZoom: Number(e.target.value) })
                            }
                          />
                          <span className="font-mono text-[11px] text-neutral-400">
                            焦点 ({activeBlock.focusX}%, {activeBlock.focusY}%)
                          </span>
                        </div>
                      ) : null}

                      {showFocusPicker ? (
                        <div className="space-y-2">
                          {asset.analysis?.hotspots?.length ? (
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="text-neutral-500">AI 识图推荐位置：</span>
                              {asset.analysis.hotspots.map((hp, hi) => (
                                <button
                                  key={hi}
                                  type="button"
                                  onClick={() =>
                                    updateBlock(activeBlock.id, {
                                      focusX: Math.round(hp.x),
                                      focusY: Math.round(hp.y),
                                      focusRadius: Math.round(hp.radius || 18),
                                      calloutLabel: hp.label,
                                      annotationStyle: effectiveAnnotation === 'none' ? 'callout' : effectiveAnnotation,
                                      showPointer: true,
                                    })
                                  }
                                  className="rounded-full border border-primary/30 bg-violet-50 px-2 py-0.5 font-medium text-primary hover:bg-violet-100"
                                >
                                  {hp.label} ({Math.round(hp.x)}%, {Math.round(hp.y)}%)
                                </button>
                              ))}
                            </div>
                          ) : null}
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-500">
                            <span>点击下方图片可直接定位标注/放大中心</span>
                            {effectiveAnnotation === 'spotlight' ? (
                              <div className="flex items-center gap-2">
                                <span>聚光圈半径</span>
                                <input
                                  type="range"
                                  min={10}
                                  max={40}
                                  value={activeBlock.focusRadius}
                                  onChange={(e) =>
                                    updateBlock(activeBlock.id, { focusRadius: Number(e.target.value) })
                                  }
                                />
                              </div>
                            ) : null}
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              const rect = e.currentTarget.getBoundingClientRect()
                              const x = Math.max(0, Math.min(100, Math.round(((e.clientX - rect.left) / rect.width) * 100)))
                              const y = Math.max(0, Math.min(100, Math.round(((e.clientY - rect.top) / rect.height) * 100)))
                              updateBlock(activeBlock.id, {
                                focusX: x,
                                focusY: y,
                              })
                            }}
                            className="relative block aspect-video w-full cursor-crosshair overflow-hidden rounded-xl border bg-slate-950"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={assetUrls[asset.id]} alt={asset.name} className="h-full w-full object-contain" />
                            <span
                              className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 border-2 border-[#c4ff4d] bg-[#c4ff4d]/15 ${
                                effectiveAnnotation === 'callout' ? 'rounded-lg' : 'rounded-full'
                              }`}
                              style={{
                                left: `${activeBlock.focusX}%`,
                                top: `${activeBlock.focusY}%`,
                                width: `${activeBlock.focusRadius * 2}%`,
                                height: `${activeBlock.focusRadius * 1.65}%`,
                              }}
                            />
                          </button>
                        </div>
                      ) : null}
                    </div>
                  )
                })()}
              </div>
            ) : null}

            {/* Single-Block AI Rewrite */}
            <div className="flex flex-wrap items-center gap-2 border-t pt-3">
              <input
                className="input flex-1 text-xs"
                placeholder="单卡 AI 微调要求（例如：改成更毒舌的对比表达）"
                value={rewriteHint}
                onChange={(e) => setRewriteHint(e.target.value)}
              />
              <button
                type="button"
                disabled={!!busy}
                onClick={() => void handleGenerate('rewrite-block', activeBlock.id)}
                className="btn shrink-0 text-xs"
              >
                <Wand2 size={14} />
                AI 重写此卡
              </button>
            </div>
          </section>

          {/* Right: Live Single-Scene Preview */}
          <aside className="space-y-4 xl:sticky xl:top-4">
            <div className="rounded-2xl bg-[#0e1022] p-3.5 text-white shadow-lg">
              <div className="mb-2.5 flex items-center justify-between text-xs text-slate-300">
                <span className="font-semibold">当前分镜实时画布</span>
                <div className="flex items-center gap-1.5">
                  {(['9:16', '16:9'] as AspectRatio[]).map((ar) => (
                    <button
                      key={ar}
                      type="button"
                      onClick={() => mutate((p) => ({ ...p, aspect: ar }))}
                      className={`rounded px-2 py-0.5 font-mono text-[11px] ${
                        project.aspect === ar ? 'bg-[#c4ff4d] font-bold text-slate-950' : 'bg-white/10 text-white'
                      }`}
                    >
                      {ar}
                    </button>
                  ))}
                </div>
              </div>

              {singleBlockPreview ? (
                <div
                  className="mx-auto overflow-hidden rounded-xl border border-white/10"
                  style={{ maxWidth: project.aspect === '9:16' ? 270 : '100%' }}
                >
                  <Player
                    key={`${activeBlock.id}-${project.aspect}-${project.theme}`}
                    component={StudioMovie}
                    inputProps={{
                      project: singleBlockPreview.subProject,
                      assetUrls,
                      audioUrls,
                      previewBlockIndex: selectedIndex,
                      previewTotalBlocks: project.blocks.length,
                    }}
                    compositionWidth={singleBlockPreview.subTl.width}
                    compositionHeight={singleBlockPreview.subTl.height}
                    durationInFrames={singleBlockPreview.subTl.totalFrames}
                    fps={FPS}
                    initialFrame={Math.min(24, singleBlockPreview.subTl.totalFrames - 1)}
                    controls
                    style={{ width: '100%' }}
                  />
                </div>
              ) : null}

              <div className="mt-3 flex flex-wrap gap-1.5">
                {Object.values(THEMES).filter(th => th.id !== 'linux').map((th) => (
                  <button
                    key={th.id}
                    type="button"
                    onClick={() => mutate((p) => ({ ...p, theme: th.id as ThemeId }))}
                    className={`flex-1 rounded-lg px-2 py-1.5 text-xs font-medium transition ${
                      project.theme === th.id
                        ? 'bg-white text-slate-950'
                        : 'bg-white/10 text-slate-300 hover:bg-white/20'
                    }`}
                  >
                    {th.name}
                  </button>
                ))}
              </div>
            </div>

            <button type="button" onClick={() => setStep(3)} className="btn-primary w-full py-2.5">
              下一步：去导演配音台 →
            </button>
          </aside>
        </div>
      ) : null}

      {/* ===================================================================== */}
      {/* STEP 3: CAB VOICE DIRECTOR DESK                                    */}
      {/* ===================================================================== */}
      {step === 3 ? (
        <div className="space-y-4">
          {/* Global Voice Director Bar */}
          <section className="card p-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold">
                  <AudioLines size={18} className="text-primary" />
                  {forum ? 'CAB Voice · 每日热帖配音' : 'CAB Voice 导演配音台'}
                </h2>
                <p className="mt-0.5 text-xs text-neutral-500">
                  直通本机 Qwen3-TTS 情感参数（Spark/Wonder/Hush/Tender）、口播读音分离（spokenText）、单句抽卡换种子与持久化缓存。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!local || !!busy}
                  onClick={() => void handleSynthesize(undefined, false)}
                  className="btn-primary"
                >
                  <Mic size={15} />
                  一键合成全部待配音 ({project.blocks.length - voicedCount} 待合成)
                </button>
                <button
                  type="button"
                  disabled={!local || !!busy}
                  onClick={() => void handleSynthesize(undefined, true)}
                  className="btn"
                >
                  <RefreshCw size={14} />
                  全片重录
                </button>
              </div>
            </div>

            <div className="mt-4 grid gap-3 border-t pt-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="label">主讲默认音色</label>
                <select
                  className="input text-xs"
                  value={project.voiceConfig.primaryVoice}
                  onChange={(e) =>
                    mutate((p) => ({
                      ...p,
                      voiceConfig: { ...p.voiceConfig, primaryVoice: e.target.value },
                      blocks: forum ? p.blocks.map(b=>b.voice ? b : {...b,audio:undefined}) : p.blocks,
                    }))
                  }
                >
                  {voiceOptions.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>

              <div hidden={forum}>
                <label className="label">副讲 / 吐槽位音色（双人模板）</label>
                <select
                  className="input text-xs"
                  value={project.voiceConfig.secondaryVoice}
                  onChange={(e) =>
                    mutate((p) => ({
                      ...p,
                      voiceConfig: { ...p.voiceConfig, secondaryVoice: e.target.value },
                    }))
                  }
                >
                  {voiceOptions.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="label">默认语速 ({project.voiceConfig.defaultTempo.toFixed(2)}x)</label>
                <input
                  type="range"
                  min={0.85}
                  max={1.2}
                  step={0.02}
                  className="mt-2 w-full"
                  value={project.voiceConfig.defaultTempo}
                  onChange={(e) =>
                    mutate((p) => ({
                      ...p,
                      voiceConfig: { ...p.voiceConfig, defaultTempo: Number(e.target.value) },
                      blocks: forum ? p.blocks.map(b=>b.voiceOverride ? b : {...b,audio:undefined,tempo:Number(e.target.value)}) : p.blocks,
                    }))
                  }
                />
              </div>

              <div className="flex flex-col justify-center gap-2 text-xs">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={project.voiceConfig.autoPronunciation}
                    onChange={(e) =>
                      mutate((p) => ({
                        ...p,
                        voiceConfig: { ...p.voiceConfig, autoPronunciation: e.target.checked },
                      }))
                    }
                  />
                  自动启用 AI 专有名词读音词典（MCP / Claude / 3D 等）
                </label>
                <div className="flex items-center gap-4">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={project.voiceConfig.bgmEnabled}
                      onChange={(e) =>
                        mutate((p) => ({
                          ...p,
                          voiceConfig: { ...p.voiceConfig, bgmEnabled: e.target.checked },
                        }))
                      }
                    />
                    背景音乐
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={project.voiceConfig.sfxEnabled}
                      onChange={(e) =>
                        mutate((p) => ({
                          ...p,
                          voiceConfig: { ...p.voiceConfig, sfxEnabled: e.target.checked },
                        }))
                      }
                    />
                    分镜转场音效
                  </label>
                </div>
              </div>
            </div>
          </section>

          {/* Per-Block Voice Director Rows */}
          <div className="space-y-3">
            {project.blocks.map((block, idx) => {
              const effectiveVoice = resolveBlockVoice(project, block)
              const autoSpoken = applyPronunciation(block.text)
              const audioUrl = audioUrls[block.id]
              return (
                <div key={block.id} className="card p-4">
                  <div className="flex flex-wrap items-center gap-2 border-b pb-2.5 text-xs">
                    <span className="rounded bg-primary/10 px-2 py-0.5 font-mono font-bold text-primary">
                      #{String(idx + 1).padStart(2, '0')} · {BLOCK_CATALOG[block.type].short}
                    </span>
                    <span className="font-semibold text-neutral-800">{block.headline}</span>

                    <div className="ml-auto flex flex-wrap items-center gap-2">
                      {block.audio ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 font-mono text-emerald-700">
                          <CheckCircle2 size={12} />
                          {block.audio.durationSec.toFixed(2)}s · Seed #{block.seed}
                        </span>
                      ) : (
                        <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-amber-700">待配音</span>
                      )}
                      <button
                        type="button"
                        disabled={!local || !!busy}
                        onClick={() => void handleSynthesize([block.id], true)}
                        className="btn py-1 text-xs"
                      >
                        <Mic size={13} />
                        合成此句
                      </button>
                      <button
                        type="button"
                        disabled={!local || !!busy}
                        onClick={() => void handleRerollBlockVoice(block)}
                        className="btn py-1 text-xs"
                        title="换一个新的随机种子重新抽卡"
                      >
                        <RefreshCw size={13} />
                        换语气抽卡
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 grid gap-3 lg:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-neutral-600">画面字幕 (text)</label>
                      <textarea
                        rows={2}
                        className="input text-xs"
                        value={block.text}
                        onChange={(e) => updateBlock(block.id, { text: e.target.value })}
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex items-center justify-between text-xs">
                        <label className="font-medium text-neutral-600">
                          TTS 读音文本 (spokenText，留空自动应用词典)
                        </label>
                        {!block.spokenText && autoSpoken !== block.text ? (
                          <button
                            type="button"
                            className="text-primary hover:underline"
                            onClick={() => updateBlock(block.id, { spokenText: autoSpoken })}
                          >
                            填入推荐读音
                          </button>
                        ) : null}
                      </div>
                      <textarea
                        rows={2}
                        className="input text-xs"
                        placeholder={autoSpoken || '输入改写后的纯中文读法，字幕保持原样'}
                        value={block.spokenText}
                        onChange={(e) => updateBlock(block.id, { spokenText: e.target.value })}
                      />
                    </div>
                  </div>

                  <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
                    <div>
                      <label className="mb-1 block text-[11px] text-neutral-500">本句音色（留空跟默认）</label>
                      <select
                        className="input py-1.5 text-xs"
                        value={block.voice}
                        onChange={(e) => updateBlock(block.id, { voice: e.target.value })}
                      >
                        <option value="">默认 ({effectiveVoice.replace(/^qwen:|^mac:/, '')})</option>
                        {voiceOptions.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] text-neutral-500">Qwen 情感语气{block.voiceOverride ? '（本块单独设置）' : '（默认全片统一，改动后本块单独生效）'}</label>
                      <select
                        className="input py-1.5 text-xs"
                        value={block.mood}
                        onChange={(e) => updateBlock(block.id, { mood: e.target.value as VoiceMood, voiceOverride: true })}
                      >
                        {Object.entries(MOOD_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] text-neutral-500">
                        情感强度 ({block.strength.toFixed(2)})
                      </label>
                      <input
                        type="range"
                        min={0}
                        max={1.6}
                        step={0.05}
                        disabled={block.mood === 'natural'}
                        className="mt-1.5 w-full"
                        value={block.strength}
                        onChange={(e) => updateBlock(block.id, { strength: Number(e.target.value), voiceOverride: true })}
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] text-neutral-500">
                        单句语速 ({block.tempo.toFixed(2)}x)
                      </label>
                      <input
                        type="range"
                        min={0.85}
                        max={1.2}
                        step={0.02}
                        className="mt-1.5 w-full"
                        value={block.tempo}
                        onChange={(e) => updateBlock(block.id, { tempo: Number(e.target.value), voiceOverride: true })}
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] text-neutral-500">
                        句尾气口留白 ({block.pauseMs}ms)
                      </label>
                      <input
                        type="range"
                        min={80}
                        max={1000}
                        step={20}
                        className="mt-1.5 w-full"
                        value={block.pauseMs}
                        onChange={(e) => updateBlock(block.id, { pauseMs: Number(e.target.value) })}
                      />
                    </div>
                  </div>

                  {audioUrl ? (
                    <div className="mt-3 flex items-center gap-3 rounded-lg bg-neutral-50 px-3 py-2">
                      <Volume2 size={15} className="shrink-0 text-primary" />
                      <audio key={audioUrl} controls src={audioUrl} className="h-8 w-full" />
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>

          <div className="flex justify-end">
            <button type="button" onClick={() => setStep(4)} className="btn-primary px-6 py-2.5">
              下一步：全片预览与导出 →
            </button>
          </div>
        </div>
      ) : null}

      {/* ===================================================================== */}
      {/* STEP 4: FULL PREVIEW, COVER PACKAGING & EXPORT                        */}
      {/* ===================================================================== */}
      {step === 4 ? (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.2fr)_420px]">
          {/* Left: Full Timeline Player */}
          <section className="space-y-4">
            <div className="rounded-2xl bg-[#0e1022] p-4 text-white shadow-xl">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                <div className="flex items-center gap-2">
                  <Film size={15} className="text-[#c4ff4d]" />
                  <strong className="text-white">全片实时合成预览</strong>
                  <span>
                    · {timeline.width}×{timeline.height} · {FPS}fps · {formatSec(timeline.totalSec)}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {(['9:16', '16:9'] as AspectRatio[]).map((ar) => (
                    <button
                      key={ar}
                      type="button"
                      onClick={() => mutate((p) => ({ ...p, aspect: ar }))}
                      className={`rounded px-2.5 py-1 font-mono text-xs ${
                        project.aspect === ar ? 'bg-[#c4ff4d] font-bold text-slate-950' : 'bg-white/10 text-white'
                      }`}
                    >
                      {ar === '9:16' ? '9:16 竖屏' : '16:9 横屏'}
                    </button>
                  ))}
                </div>
              </div>

              <div
                className="mx-auto overflow-hidden rounded-xl border border-white/10 bg-black"
                style={{ maxWidth: project.aspect === '9:16' ? 360 : '100%' }}
              >
                <Player
                  ref={mainPlayerRef}
                  component={StudioMovie}
                  inputProps={{ project, assetUrls, audioUrls, bgmUrl: '/coast.m4a' }}
                  compositionWidth={timeline.width}
                  compositionHeight={timeline.height}
                  durationInFrames={timeline.totalFrames}
                  fps={FPS}
                  clickToPlay
                  style={{ width: '100%' }}
                />
              </div>

              {/* Transport Controls */}
              <div className="mt-3 flex items-center gap-3 px-1 text-xs font-mono">
                <button
                  type="button"
                  onClick={(e) => mainPlayerRef.current?.toggle(e)}
                  className="rounded-lg bg-white/10 p-2 hover:bg-white/20"
                >
                  {playing ? <Pause size={16} /> : <Play size={16} />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={timeline.totalFrames - 1}
                  value={currentFrame}
                  onChange={(e) => mainPlayerRef.current?.seekTo(Number(e.target.value))}
                  className="min-w-0 flex-1"
                />
                <span>
                  {formatSec(currentFrame / FPS)} / {formatSec(timeline.totalSec)}
                </span>
                <button
                  type="button"
                  onClick={() => mainPlayerRef.current?.requestFullscreen()}
                  className="rounded-lg bg-white/10 p-2 hover:bg-white/20"
                >
                  <Maximize size={15} />
                </button>
              </div>

              {/* Visual Timeline Track */}
              <div className="mt-3 flex gap-1 overflow-x-auto pb-1">
                {timeline.entries.map((entry) => {
                  const isCurrent =
                    currentFrame >= entry.startFrame && currentFrame < entry.startFrame + entry.durationFrames
                  return (
                    <button
                      key={entry.block.id}
                      type="button"
                      onClick={() => {
                        mainPlayerRef.current?.seekTo(entry.startFrame + 6)
                        setSelectedId(entry.block.id)
                      }}
                      style={{ flexGrow: Math.max(1, entry.durationFrames) }}
                      className={`min-w-[68px] rounded-lg px-2 py-2 text-left text-[11px] transition ${
                        isCurrent
                          ? 'bg-[#c4ff4d] font-bold text-slate-950'
                          : 'bg-white/10 text-slate-200 hover:bg-white/20'
                      }`}
                    >
                      <div className="truncate">
                        {entry.index + 1}. {BLOCK_CATALOG[entry.block.type].short}
                      </div>
                      <div className={`font-mono text-[10px] ${isCurrent ? 'text-slate-800' : 'text-slate-400'}`}>
                        {entry.durationSec.toFixed(1)}s
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Export History */}
            <div className="card p-5">
              <h3 className="text-sm font-bold text-neutral-900">历史导出记录（MP4 + 封面 + SRT）</h3>
              {project.exports.length === 0 ? (
                <p className="mt-2 text-xs text-neutral-500">尚未导出成片，点击右侧「立即导出」即可打包 MP4、封面 PNG 和 SRT 字幕。</p>
              ) : (
                <div className="mt-3 space-y-2.5">
                  {project.exports.map((exp) => (
                    <div
                      key={exp.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-neutral-200 bg-neutral-50 p-3 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-neutral-900">
                          {exp.aspect === '9:16' ? '9:16 竖屏成片' : '16:9 横屏成片'} · {exp.durationSec.toFixed(1)} 秒
                        </div>
                        <div className="mt-0.5 text-neutral-500">
                          {new Date(exp.createdAt).toLocaleString('zh-CN')}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={fileUrl(project.id, 'exports', exp.videoFile, true)}
                          className="btn-primary py-1.5 text-xs"
                          download
                        >
                          <Download size={13} />
                          下载 MP4
                        </a>
                        {exp.coverFile ? (
                          <a
                            href={fileUrl(project.id, 'exports', exp.coverFile, true)}
                            className="btn py-1.5 text-xs"
                            download
                          >
                            封面 PNG
                          </a>
                        ) : null}
                        {exp.srtFile ? (
                          <a
                            href={fileUrl(project.id, 'exports', exp.srtFile, true)}
                            className="btn py-1.5 text-xs"
                            download
                          >
                            字幕 SRT
                          </a>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Right: Export Actions + Cover & Publishing Packaging */}
          <aside className="space-y-4">
            <div className="card space-y-3 p-5">
              <div className="flex items-center justify-between">
                <strong className="text-sm">一键渲染导出</strong>
                <span className="text-xs text-neutral-500">未配音段落会自动补齐</span>
              </div>

              {exportJob && !['ready', 'failed', 'cancelled'].includes(exportJob.state) ? (
                <div className="rounded-xl border border-primary/30 bg-violet-50 p-3.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-primary">
                    <span className="flex items-center gap-1.5">
                      <Loader2 size={14} className="animate-spin" />
                      {exportJob.detail ||
                        (exportJob.stage === 'queued'
                          ? '排队等待渲染…'
                          : exportJob.stage === 'voicing'
                            ? '正在补齐语音…'
                            : exportJob.stage === 'bundling'
                              ? '正在打包 Remotion…'
                              : exportJob.stage === 'cover'
                                ? '正在渲染高清封面 PNG…'
                                : `正在渲染 ${exportJob.meta?.aspect || ''} 成片…`)}
                    </span>
                    <span className="flex items-center gap-2">
                      {exportJob.progress !== null ? (
                        <span className="font-mono">{exportJob.progress}%</span>
                      ) : null}
                      <button type="button" className="btn py-0.5 text-[11px]" onClick={() => void handleCancelExport()}>
                        取消导出
                      </button>
                    </span>
                  </div>
                  {exportJob.progress !== null ? (
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-white">
                      <div
                        className="h-full bg-primary transition-all"
                        style={{ width: `${exportJob.progress}%` }}
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}
              {exportJob?.state === 'failed' && exportJob.error ? (
                <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                  上次导出失败：{exportJob.error}
                </p>
              ) : null}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!local || Boolean(exportJob && !['ready', 'failed', 'cancelled'].includes(exportJob.state))}
                  onClick={() => void handleExport('9:16')}
                  className="btn-primary py-2.5 text-xs"
                >
                  <Download size={14} />
                  导出 9:16 竖屏
                </button>
                <button
                  type="button"
                  disabled={!local || Boolean(exportJob && !['ready', 'failed', 'cancelled'].includes(exportJob.state))}
                  onClick={() => void handleExport('16:9')}
                  className="btn py-2.5 text-xs"
                >
                  <Download size={14} />
                  导出 16:9 横屏
                </button>
              </div>
              {!local ? <p className="hint">仅本机 Mac 环境支持渲染导出 MP4。</p> : null}
            </div>

            {/* Cover & Publishing Kit */}
            <div className="card space-y-3 p-5">
              <div className="flex items-center justify-between">
                <strong className="text-sm">封面与发布文案包</strong>
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => void handleGenerate('packaging')}
                  className="btn py-1 text-xs"
                >
                  <Sparkles size={13} />
                  AI 生成标题包
                </button>
              </div>

              {/* Live Cover Preview */}
              <div
                className="mx-auto overflow-hidden rounded-xl border border-neutral-200 bg-slate-950"
                style={{ maxWidth: project.aspect === '9:16' ? 200 : '100%' }}
              >
                <Player
                  key={`cover-${project.aspect}-${project.theme}`}
                  component={StudioCover}
                  inputProps={{ project, assetUrls }}
                  compositionWidth={timeline.width}
                  compositionHeight={timeline.height}
                  durationInFrames={1}
                  fps={FPS}
                  style={{ width: '100%' }}
                />
              </div>

              <div className="space-y-2">
                <input
                  className="input text-xs font-semibold"
                  placeholder="封面大字主标题"
                  value={project.packaging.coverTitle}
                  onChange={(e) =>
                    mutate((p) => ({ ...p, packaging: { ...p.packaging, coverTitle: e.target.value } }))
                  }
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    className="input text-xs"
                    placeholder="封面副标题"
                    value={project.packaging.coverSubtitle}
                    onChange={(e) =>
                      mutate((p) => ({ ...p, packaging: { ...p.packaging, coverSubtitle: e.target.value } }))
                    }
                  />
                  <input
                    className="input text-xs"
                    placeholder="角标如 AI实测"
                    value={project.packaging.coverBadge}
                    onChange={(e) =>
                      mutate((p) => ({ ...p, packaging: { ...p.packaging, coverBadge: e.target.value } }))
                    }
                  />
                </div>
                <select
                  className="input text-xs"
                  value={project.packaging.coverAssetId}
                  onChange={(e) =>
                    mutate((p) => ({ ...p, packaging: { ...p.packaging, coverAssetId: e.target.value } }))
                  }
                >
                  <option value="">封面配图：自动选用首张图片</option>
                  {project.assets
                    .filter((a) => a.kind === 'image')
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                </select>
              </div>

              {forum && !needsForum ? (
                <div className="space-y-2 border-t pt-3">
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span>发布简介 · {voicedCount === project.blocks.length ? '章节时间' : '预估章节'}</span>
                    <button type="button" className="btn py-1 text-xs" onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(forumDescription(project))
                        toast.success('已复制章节和来源')
                      } catch { toast.error('请选中下方文字手动复制') }
                    }}>复制简介</button>
                  </div>
                  <textarea readOnly className="input w-full text-xs" rows={9} value={forumDescription(project)} />
                </div>
              ) : null}
              {project.packaging.titleOptions.length > 0 ? (
                <div className="space-y-1.5 border-t pt-3">
                  <div className="text-xs font-semibold text-neutral-600">备选爆款标题（点击复制）</div>
                  {project.packaging.titleOptions.map((t, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(t)
                        toast.success('已复制标题')
                      }}
                      className="block w-full rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1.5 text-left text-xs text-neutral-800 hover:border-primary hover:bg-violet-50"
                    >
                      {t}
                    </button>
                  ))}
                </div>
              ) : null}

              {project.packaging.hashtags.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {project.packaging.hashtags.map((tag, i) => (
                    <span key={i} className="rounded-full bg-violet-50 px-2.5 py-0.5 text-[11px] font-medium text-primary">
                      {tag}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          </aside>
        </div>
      ) : null}
    </div>
  )
}
