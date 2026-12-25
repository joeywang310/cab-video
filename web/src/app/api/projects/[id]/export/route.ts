import { after } from 'next/server'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { editorAccess } from '@/lib/access'
import { cancelJob, createJob, findActiveJob, getJob, JobConflictError, startJob, type JobContext } from '@/lib/jobs'
import { forumDurationHint, validateForumVoices } from '@/lib/workspace/forum'
import { computeTimeline, aspectRatioSchema, type AspectRatio } from '@/lib/workspace/schema'
import { getProject, projectDir, projectFilePath, updateProject } from '@/lib/workspace/store'
import { generateSrt, synthesizeProjectBlocks } from '@/lib/workspace/tts'

type Params = { params: Promise<{ id: string }> }

const postBody = z.object({
  aspect: aspectRatioSchema.optional(),
  autoVoiceMissing: z.boolean().default(true),
})

async function runExport(ctx: JobContext, projectId: string, aspect: AspectRatio, autoVoiceMissing: boolean) {
  let project = await getProject(projectId)
  if (!project) throw new Error('项目不存在')

  // Step 1: Synthesize any missing/stale narration before rendering.
  // In-process work: cancellation lands at the checkpoints between stages.
  if (autoVoiceMissing && project.voiceConfig.primaryVoice !== 'off') {
    ctx.setStage('voicing', '正在检查待配音段落…')
    const { updatedBlocks } = await synthesizeProjectBlocks(project, undefined, {
      onProgress: ({ current, total, engine }) => {
        ctx.setProgress(
          (current / Math.max(1, total)) * 100,
          `正在合成第 ${current}/${total} 段配音（${engine === 'qwen' ? 'Qwen3-TTS' : '系统语音'}）…`,
        )
      },
    })
    ctx.throwIfCancelled()
    if (Object.keys(updatedBlocks).length > 0) {
      // Merge audio onto latest blocks; never clobber edits saved meanwhile.
      const merged = await updateProject(projectId, (current) => ({
        ...current,
        blocks: current.blocks.map((b) => (updatedBlocks[b.id] ? { ...b, audio: updatedBlocks[b.id] } : b)),
      }))
      if (merged) project = merged
    }
  }

  if (project.workflow === 'linux-daily') {
    validateForumVoices(project)
    if (project.blocks.some(b => !b.audio?.file)) throw new Error('每日热帖缺少配音，请先完成 CAB Voice 合成')
    const seconds = computeTimeline(project).totalSec
    const hint = forumDurationHint(seconds)
    if (hint) throw new Error('配音后全片 ' + seconds.toFixed(1) + ' 秒，目标 120～180 秒。' + hint)
  }

  // Step 2: Write SRT subtitle file
  const suffix = aspect === '9:16' ? 'vertical' : 'landscape'
  const srtFile = `${ctx.record.id}-${suffix}.srt`
  await writeFile(projectFilePath(project.id, 'exports', srtFile), generateSrt(project), 'utf8')

  // Step 3: Headless Remotion renderer for Cover PNG + MP4. Stage/progress
  // lines from the script update the job (bundling → cover → rendering %).
  ctx.setStage('bundling', '正在打包 Remotion 合成环境…')
  await ctx.runChild(['--experimental-strip-types', 'scripts/render-project.mjs', projectDir(project.id), ctx.record.id, aspect])

  const metaPath = projectFilePath(project.id, 'exports', `${ctx.record.id}.meta.json`)
  const meta = JSON.parse(await readFile(metaPath, 'utf8')) as {
    id: string
    aspect: AspectRatio
    videoFile: string
    coverFile: string
    durationSec: number
  }
  await rm(metaPath, { force: true }).catch(() => {})

  // Merge only the exports entry into the latest project state.
  await updateProject(project.id, (current) => ({
    ...current,
    exports: [
      {
        id: ctx.record.id,
        aspect: meta.aspect,
        videoFile: meta.videoFile,
        coverFile: meta.coverFile,
        srtFile,
        durationSec: meta.durationSec,
        createdAt: new Date().toISOString(),
      },
      ...current.exports.filter((e) => e.id !== ctx.record.id),
    ].slice(0, 20),
  }))

  return { videoFile: meta.videoFile, coverFile: meta.coverFile, srtFile }
}

export async function GET(request: Request, { params }: Params) {
  await editorAccess()
  const { id } = await params
  const jobId = new URL(request.url).searchParams.get('jobId')
  if (jobId) {
    const job = await getJob(jobId)
    if (!job || job.kind !== 'workspace-export' || job.scope !== id)
      return Response.json({ error: '导出任务不存在或已过期' }, { status: 404 })
    return Response.json({ job }, { headers: { 'Cache-Control': 'no-store' } })
  }
  const active = await findActiveJob('workspace-export', id)
  return Response.json({ active }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: Request, { params }: Params) {
  await editorAccess()
  if (process.platform !== 'darwin' || process.env.VERCEL) {
    return Response.json({ error: '渲染导出仅支持本地 Mac 环境' }, { status: 503 })
  }
  const { id } = await params
  const project = await getProject(id)
  if (!project) return Response.json({ error: '项目不存在' }, { status: 404 })

  if (project.workflow === 'linux-daily' && (project.blocks[0]?.id === 'forum_start' ||
    project.blocks.some(b => !b.text.trim() || (b.type === 'spotlight' && !b.assetId)))) {
    return Response.json({ error: '请先完成热帖分镜，并确认截图和口播完整' }, { status: 400 })
  }

  const parsed = postBody.safeParse(await request.json().catch(() => ({})))
  if (!parsed.success) return Response.json({ error: '导出参数无效' }, { status: 400 })

  const aspect = parsed.data.aspect ?? project.aspect
  let job
  try {
    job = await createJob({
      kind: 'workspace-export',
      scope: id,
      idPrefix: 'exp',
      ttlMs: 24 * 3600_000,
      meta: { aspect },
    })
  } catch (err) {
    if (err instanceof JobConflictError)
      return Response.json({ error: err.message, jobId: err.activeJobId }, { status: 409 })
    throw err
  }
  after(() => startJob(job.id, (ctx) => runExport(ctx, id, aspect, project.workflow === 'linux-daily' || parsed.data.autoVoiceMissing)))
  return Response.json({ job }, { status: 202 })
}

export async function DELETE(request: Request, { params }: Params) {
  await editorAccess()
  const { id } = await params
  const jobId = new URL(request.url).searchParams.get('jobId')
  if (!jobId) return Response.json({ error: '缺少 jobId' }, { status: 400 })
  const existing = await getJob(jobId)
  if (!existing || existing.kind !== 'workspace-export' || existing.scope !== id)
    return Response.json({ error: '导出任务不存在或已过期' }, { status: 404 })
  const job = await cancelJob(jobId)
  return Response.json({ job: job ?? existing }, { headers: { 'Cache-Control': 'no-store' } })
}
