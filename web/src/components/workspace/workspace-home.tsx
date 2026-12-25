'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import {
  AudioLines,
  Clapperboard,
  Clock,
  Film,
  FolderOpen,
  Layers,
  Mic,
  Newspaper,
  Plug,
  Plus,
  Sparkles,
  Trash2,
  Users,
  Zap,
} from 'lucide-react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/confirm'
import { THEMES, WORKFLOWS } from '@/lib/workspace/blueprints'
import type { ProjectSummary, WorkflowId } from '@/lib/workspace/schema'

const workflowIcons: Record<WorkflowId, typeof Zap> = {
  'ai-hack': Zap,
  'ai-news': Newspaper,
  'ai-dialogue': Users,
  'linux-daily': Newspaper,
}

function formatDuration(sec: number) {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return m > 0 ? `${m}分${String(s).padStart(2, '0')}秒` : `${s}秒`
}

export function WorkspaceHome({
  initialProjects,
  speakers,
  connectorCount,
  local,
}: {
  initialProjects: ProjectSummary[]
  speakers: { id: string; name: string }[]
  connectorCount: number
  local: boolean
}) {
  const router = useRouter()
  const confirm = useConfirm()
  const [projects, setProjects] = useState(initialProjects)
  const [creating, setCreating] = useState<WorkflowId | null>(null)

  async function startWorkflow(workflow: WorkflowId) {
    setCreating(workflow)
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workflow }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '创建失败')
      router.push(`/projects/${data.project.id}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '创建项目失败')
      setCreating(null)
    }
  }

  async function removeProject(p: ProjectSummary) {
    const ok = await confirm({
      title: `删除工程「${p.title}」？`,
      description: '将一并删除本地素材、配音缓存和已导出的视频文件，无法恢复。',
      destructive: true,
    })
    if (!ok) return
    try {
      const res = await fetch(`/api/projects/${p.id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('删除失败')
      setProjects((prev) => prev.filter((item) => item.id !== p.id))
      toast.success('已删除项目')
    } catch {
      toast.error('删除项目失败')
    }
  }

  return (
    <div className="max-w-[1440px] space-y-10">
      {/* Hero Banner */}
      <section className="relative overflow-hidden rounded-3xl bg-[#0e1022] px-7 py-9 text-white shadow-xl sm:px-11">
        <div
          className="pointer-events-none absolute -right-24 -top-24 size-80 rounded-full opacity-25 blur-3xl"
          style={{ background: 'radial-gradient(circle, #c4ff4d 0%, #614be2 60%, transparent 100%)' }}
        />
        <div className="relative flex flex-wrap items-center justify-between gap-6">
          <div className="max-w-2xl">
            <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-medium tracking-wider text-[#c4ff4d]">
              <Sparkles size={14} />
              CAB VIDEO 2.0 · 主题工作流工厂
            </div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
              先选主题工作流，4 步流水线产出 AI 爆款视频
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-slate-300">
              每个项目独立落盘管理，支持录屏 MP4/截图、AI 分镜编剧、CAB Voice 情感与读音分离配音，以及 9:16 竖屏 / 16:9 横屏双出 + 封面 SRT 打包。
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-3 text-xs text-slate-300">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5">
                <Mic size={13} className="text-[#c4ff4d]" />
                {local
                  ? speakers.length
                    ? `本机 Qwen3-TTS 已就绪 · ${speakers.length} 个音色`
                    : '本机 macOS 语音可用'
                  : '只读预览模式'}
              </span>
              <Link
                href="/connectors"
                className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/5 px-3.5 py-1.5 font-medium text-white transition hover:bg-white/15"
              >
                <Plug size={13} />
                AI 连接器 {connectorCount > 0 ? `· ${connectorCount} 个已启用` : '· 去配置'}
              </Link>
              {!process.env.NEXT_PUBLIC_VERCEL && (
                // eslint-disable-next-line @next/next/no-html-link-for-pages
                <a
                  href="/voice/desk"
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#c4ff4d]/40 bg-[#c4ff4d]/10 px-3.5 py-1.5 font-medium text-[#c4ff4d] transition hover:bg-[#c4ff4d]/20"
                >
                  <AudioLines size={13} />
                  打开音色工作台
                </a>
              )}
            </div>
          </div>

          <div className="hidden items-center gap-2 rounded-2xl border border-white/10 bg-white/5 p-4 text-xs text-slate-300 lg:flex">
            {['1. 喂素材', '2. 定分镜', '3. 导演配音', '4. 预览导出'].map((step, i) => (
              <div key={step} className="flex items-center gap-2">
                <span className="rounded-lg bg-white/10 px-3 py-2 font-medium text-white">{step}</span>
                {i < 3 ? <span className="text-slate-500">→</span> : null}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Workflow Blueprints */}
      <section>
        <div className="mb-4 flex items-end justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-neutral-900">
              <Layers size={19} className="text-primary" />
              新建视频 · 选择主题工作流模板
            </h2>
            <p className="mt-1 text-sm text-neutral-500">
              每个模板绑定专属的 AI 编剧结构、分镜积木、配音策略与视觉风格。
            </p>
          </div>
        </div>

        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
          {Object.values(WORKFLOWS).map((wf) => {
            const Icon = workflowIcons[wf.id]
            const theme = THEMES[wf.defaultTheme]
            const busy = creating === wf.id
            return (
              <div
                key={wf.id}
                className="group relative flex flex-col overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lg"
              >
                <div className="relative p-5 text-white" style={{ background: theme.bg }}>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold"
                      style={{ background: theme.badgeBg, color: theme.badgeText }}
                    >
                      <Icon size={13} />
                      {wf.badge}
                    </span>
                    <span className="rounded-md bg-black/30 px-2 py-0.5 font-mono text-[11px] text-white/80">
                      默认 {wf.defaultAspect}
                    </span>
                  </div>
                  <div className="mt-4 text-xl font-extrabold" style={{ color: theme.text }}>
                    {wf.name}
                  </div>
                  <div className="mt-1.5 text-xs leading-relaxed" style={{ color: theme.muted }}>
                    {wf.tagline}
                  </div>
                </div>

                <div className="flex flex-1 flex-col p-5">
                  <p className="text-sm leading-relaxed text-neutral-600">{wf.description}</p>
                  <div className="mt-4 flex flex-wrap gap-1.5 text-[11px] text-neutral-500">
                    <span className="rounded-md bg-neutral-100 px-2 py-1">{wf.paceHint}</span>
                    <span className="rounded-md bg-neutral-100 px-2 py-1">
                      {wf.dualSpeaker ? '双人对话音色' : '高能单人口播'}
                    </span>
                    <span className="rounded-md bg-neutral-100 px-2 py-1">{wf.allowedBlocks.length} 种分镜积木</span>
                  </div>

                  <button
                    type="button"
                    disabled={creating !== null}
                    onClick={() => startWorkflow(wf.id)}
                    className="btn-primary mt-5 w-full py-2.5"
                  >
                    <Plus size={16} />
                    {busy ? '正在初始化工程…' : `以此模板新建视频`}
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </section>

      {/* Project Library */}
      <section>
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-neutral-900">
              <FolderOpen size={19} className="text-primary" />
              本地视频工程库
              <span className="rounded-full bg-neutral-100 px-2.5 py-0.5 text-xs font-medium text-neutral-600">
                {projects.length}
              </span>
            </h2>
            <p className="mt-1 text-sm text-neutral-500">
              所有素材、配音缓存与成片保存在本地 <code className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs">projects/</code> 目录。
            </p>
          </div>
        </div>

        {projects.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-neutral-300 bg-white/70 p-10 text-center">
            <Clapperboard size={34} className="mx-auto text-neutral-400" />
            <p className="mt-3 text-sm font-medium text-neutral-700">还没有创建过视频工程</p>
            <p className="mt-1 text-xs text-neutral-500">点上方任意一个主题模板，系统会自带可预览的示例分镜，立刻就能试听和导出。</p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {projects.map((p) => {
              const wf = WORKFLOWS[p.workflow]
              const theme = THEMES[p.theme]
              return (
                <div
                  key={p.id}
                  className="card flex flex-col justify-between p-5 transition hover:border-primary/40 hover:shadow-md"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="rounded-full bg-violet-50 px-2.5 py-0.5 font-semibold text-primary">
                        {wf.name}
                      </span>
                      <div className="flex items-center gap-1.5 font-mono text-neutral-500">
                        <span>{p.aspect}</span>
                        <span>·</span>
                        <span>{theme.name}</span>
                      </div>
                    </div>

                    <Link
                      href={`/projects/${p.id}`}
                      className="mt-3 block text-base font-bold text-neutral-900 hover:text-primary"
                    >
                      {p.title}
                    </Link>

                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-neutral-500">
                      <span className="inline-flex items-center gap-1">
                        <Film size={13} />
                        {p.blockCount} 块分镜
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Mic size={13} />
                        配音 {p.voicedCount}/{p.blockCount}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock size={13} />
                        约 {formatDuration(p.estimatedSec)}
                      </span>
                      {p.exportCount > 0 ? (
                        <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700">
                          已导出 {p.exportCount} 次
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="mt-5 flex items-center justify-between border-t pt-3 text-xs text-neutral-400">
                    <span>更新于 {new Date(p.updatedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        title="删除工程"
                        onClick={() => removeProject(p)}
                        className="rounded-md p-1.5 text-neutral-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 size={14} />
                      </button>
                      <Link href={`/projects/${p.id}`} className="btn py-1.5 text-xs">
                        进入工作台
                      </Link>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}
