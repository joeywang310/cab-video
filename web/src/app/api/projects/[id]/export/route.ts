import { after } from 'next/server'
import { execFile } from 'node:child_process'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { editorAccess } from '@/lib/access'
import { aspectRatioSchema } from '@/lib/workspace/schema'
import { getProject, projectDir, projectFilePath, saveProject } from '@/lib/workspace/store'
import { generateSrt, synthesizeProjectBlocks } from '@/lib/workspace/tts'

type Params = { params: Promise<{ id: string }> }

type RenderJob = {
  id: string
  projectId: string
  aspect: '9:16' | '16:9'
  state: 'voicing' | 'bundling' | 'rendering' | 'ready' | 'failed'
  progress: number
  detail?: string
  error?: string
  videoFile?: string
  coverFile?: string
  srtFile?: string
}

const runtime = globalThis as typeof globalThis & { cabWorkspaceJobs?: Map<string, RenderJob> }
function getJobMap() {
  runtime.cabWorkspaceJobs ??= new Map()
  return runtime.cabWorkspaceJobs
}

const postBody = z.object({
  aspect: aspectRatioSchema.optional(),
  autoVoiceMissing: z.boolean().default(true),
})

async function runExport(job: RenderJob, autoVoiceMissing: boolean) {
  try {
    let project = await getProject(job.projectId)
    if (!project) throw new Error('项目不存在')

    // Step 1: Synthesize any missing/stale narration before rendering
    if (autoVoiceMissing && project.voiceConfig.primaryVoice !== 'off') {
      job.state = 'voicing'
      job.progress = 4
      job.detail = '正在检查待配音段落…'
      const { updatedBlocks } = await synthesizeProjectBlocks(project, undefined, {
        onProgress: ({ current, total, engine }) => {
          job.state = 'voicing'
          job.detail = `正在合成第 ${current}/${total} 段配音（${engine === 'qwen' ? 'Qwen3-TTS' : '系统语音'}）…`
          job.progress = Math.min(20, 4 + Math.round((current / Math.max(1, total)) * 16))
        },
      })
      if (Object.keys(updatedBlocks).length > 0) {
        project = await saveProject({
          ...project,
          blocks: project.blocks.map((b) => (updatedBlocks[b.id] ? { ...b, audio: updatedBlocks[b.id] } : b)),
        })
      }
    }

    // Step 2: Write SRT subtitle file
    const suffix = job.aspect === '9:16' ? 'vertical' : 'landscape'
    const srtFile = `${job.id}-${suffix}.srt`
    await writeFile(projectFilePath(project.id, 'exports', srtFile), generateSrt(project), 'utf8')
    job.srtFile = srtFile

    // Step 3: Run headless Remotion renderer for Cover PNG + MP4
    job.state = 'bundling'
    job.progress = Math.max(job.progress, 22)
    job.detail = '正在打包 Remotion 合成环境…'
    const dir = projectDir(project.id)

    await new Promise<void>((resolve, reject) => {
      let stderrBuf = ''
      const child = execFile(
        process.execPath,
        ['--experimental-strip-types', 'scripts/render-project.mjs', dir, job.id, job.aspect],
        { timeout: 3_600_000, maxBuffer: 16 * 1024 * 1024 },
        (err) => (err ? reject(new Error(stderrBuf.slice(-400) || err.message)) : resolve()),
      )
      child.stdout?.on('data', (chunk: string) => {
        const text = String(chunk)
        if (text.includes('stage cover')) {
          job.state = 'rendering'
          job.detail = '正在渲染高清封面 PNG…'
          job.progress = Math.max(job.progress, 26)
        }
        if (text.includes('stage video')) {
          job.state = 'rendering'
          job.detail = `正在渲染 ${job.aspect} 视频帧…`
          job.progress = Math.max(job.progress, 30)
        }
        for (const match of text.matchAll(/progress (\d+)/g)) {
          const pct = Number(match[1])
          job.state = 'rendering'
          job.detail = `正在渲染 ${job.aspect} 视频 (${pct}%)…`
          job.progress = Math.min(99, 30 + Math.round(pct * 0.69))
        }
      })
      child.stderr?.on('data', (chunk: string) => {
        stderrBuf += String(chunk)
      })
    })

    const metaPath = projectFilePath(project.id, 'exports', `${job.id}.meta.json`)
    const meta = JSON.parse(await readFile(metaPath, 'utf8')) as {
      id: string
      aspect: '9:16' | '16:9'
      videoFile: string
      coverFile: string
      durationSec: number
    }
    await rm(metaPath, { force: true }).catch(() => {})

    const latest = (await getProject(project.id)) ?? project
    await saveProject({
      ...latest,
      exports: [
        {
          id: job.id,
          aspect: meta.aspect,
          videoFile: meta.videoFile,
          coverFile: meta.coverFile,
          srtFile,
          durationSec: meta.durationSec,
          createdAt: new Date().toISOString(),
        },
        ...latest.exports,
      ].slice(0, 20),
    })

    job.videoFile = meta.videoFile
    job.coverFile = meta.coverFile
    job.progress = 100
    job.state = 'ready'
  } catch (err) {
    job.state = 'failed'
    job.error = err instanceof Error ? err.message : '渲染失败'
  }
}

export async function GET(request: Request, { params }: Params) {
  await editorAccess()
  const { id } = await params
  const jobId = new URL(request.url).searchParams.get('jobId')
  const jobs = getJobMap()
  if (jobId) {
    const job = jobs.get(jobId)
    if (!job || job.projectId !== id) return Response.json({ error: '导出任务不存在' }, { status: 404 })
    return Response.json({ job }, { headers: { 'Cache-Control': 'no-store' } })
  }
  const active = [...jobs.values()].find((j) => j.projectId === id && !['ready', 'failed'].includes(j.state))
  return Response.json({ active: active ?? null }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: Request, { params }: Params) {
  await editorAccess()
  if (process.platform !== 'darwin' || process.env.VERCEL) {
    return Response.json({ error: '渲染导出仅支持本地 Mac 环境' }, { status: 503 })
  }
  const { id } = await params
  const project = await getProject(id)
  if (!project) return Response.json({ error: '项目不存在' }, { status: 404 })

  const parsed = postBody.safeParse(await request.json().catch(() => ({})))
  if (!parsed.success) return Response.json({ error: '导出参数无效' }, { status: 400 })

  const jobs = getJobMap()
  const busy = [...jobs.values()].find((j) => !['ready', 'failed'].includes(j.state))
  if (busy) {
    return Response.json({ error: '本机正在渲染另一条视频，请等待当前任务完成' }, { status: 409 })
  }

  const jobId = `exp_${Date.now().toString(36)}`
  const job: RenderJob = {
    id: jobId,
    projectId: id,
    aspect: parsed.data.aspect ?? project.aspect,
    state: 'bundling',
    progress: 2,
  }
  jobs.set(jobId, job)
  after(() => runExport(job, parsed.data.autoVoiceMissing))
  return Response.json({ job }, { status: 202 })
}
