import { after } from 'next/server'
import { createReadStream } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { z } from 'zod'
import { editorAccess } from '@/lib/access'
import { cancelJob, createJob, getJob, jobDir, JobConflictError, startJob, type JobContext } from '@/lib/jobs'
import { getObjectBytes } from '@/lib/storage/r2'
import { projectSchema, soundKey, type Project, type Sound } from '@/lib/studio/model'
import { synthesize } from '@/lib/studio/speech'

const enabled = process.platform === 'darwin' && !process.env.VERCEL

type SupabaseLike = {
  from: (table: string) => {
    select: (cols: string) => {
      eq: (col: string, val: string) => {
        in: (col: string, vals: string[]) => { throwOnError: () => Promise<{ data: { id: string; r2_key: string }[] }> }
      }
    }
  }
}

async function render(ctx: JobContext, project: Project, supabase: SupabaseLike | null) {
  ctx.setStage('preparing', '正在准备图片素材…')
  const ids = [...new Set(project.scenes.map((s) => s.image).filter((id) => z.uuid().safeParse(id).success))]
  if (ids.length) {
    if (!supabase) throw new Error('请使用 CAB 连接模式读取图库')
    const { data } = await supabase.from('assets').select('id,r2_key').eq('type', 'image').in('id', ids).throwOnError()
    if (data.length !== ids.length) throw new Error('部分图片已删除，请替换后再导出')
    await mkdir(path.join(ctx.dir, 'media'), { recursive: true })
    for (const row of data) {
      ctx.throwIfCancelled()
      const source = await getObjectBytes(row.r2_key)
      await sharp(source, { limitInputPixels: 64_000_000 })
        .autoOrient()
        .resize(1920, 1920, { fit: 'inside', withoutEnlargement: true })
        .flatten({ background: 'white' })
        .jpeg({ quality: 94 })
        .toFile(path.join(ctx.dir, 'media', row.id + '.jpg'))
    }
  }
  await writeFile(path.join(ctx.dir, 'project.json'), JSON.stringify(project))
  try {
    await ctx.runChild(['--experimental-strip-types', 'scripts/render-studio.mjs', ctx.dir])
  } finally {
    await Promise.all(
      ['media', 'project.json'].map((name) => rm(path.join(ctx.dir, name), { recursive: true, force: true })),
    )
  }
  return { videoFile: 'film.mp4' }
}

async function ownedJob(request: Request) {
  const { userId } = await editorAccess()
  const id = new URL(request.url).searchParams.get('id')
  if (!enabled || !id) return null
  const job = await getJob(id)
  if (!job || job.kind !== 'studio-export' || job.owner !== userId) return null
  return job
}

export async function GET(request: Request) {
  const job = await ownedJob(request)
  if (!job) return new Response('导出任务不存在或已过期', { status: 404 })
  if (job.state === 'ready' && new URL(request.url).searchParams.has('download')) {
    const stream = createReadStream(path.join(jobDir(job.id), 'film.mp4'))
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Disposition': 'attachment; filename="CAB-studio.mp4"',
        'Cache-Control': 'private, no-store',
      },
    })
  }
  return Response.json(
    { state: job.state, stage: job.stage, progress: job.progress, detail: job.detail, error: job.error },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

export async function DELETE(request: Request) {
  const job = await ownedJob(request)
  if (!job) return new Response('导出任务不存在或已过期', { status: 404 })
  const cancelled = await cancelJob(job.id)
  return Response.json({ state: cancelled?.state ?? job.state }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: Request) {
  const { supabase, userId } = await editorAccess()
  if (!enabled) return new Response('请在本地 Mac 上操作', { status: 503 })
  if (!request.headers.get('content-type')?.startsWith('application/json')) return new Response(null, { status: 415 })
  const parsed = z
    .object({ action: z.enum(['speech', 'export']), project: projectSchema })
    .safeParse(await request.json().catch(() => null))
  if (!parsed.success) return new Response('请检查标题、分镜和文案', { status: 400 })
  const { action, project } = parsed.data
  try {
    if (action === 'speech') {
      const dir = await mkdtemp(path.join(tmpdir(), 'cab-studio-'))
      try {
        const sounds: Record<string, Sound> = {}
        const scenes = project.scenes.filter((s) => s.text && project.voice !== 'off')
        const audio = await synthesize(
          project,
          scenes.map((s) => s.text),
          dir,
        )
        scenes.forEach((scene, i) => {
          sounds[soundKey(project, scene)] = {
            duration: audio[i].duration,
            src: 'data:audio/wav;base64,' + audio[i].wav.toString('base64'),
          }
        })
        return Response.json(sounds)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
    let job
    try {
      job = await createJob({ kind: 'studio-export', scope: 'studio', owner: userId, idPrefix: 'studio' })
    } catch (err) {
      if (err instanceof JobConflictError) return new Response(err.message, { status: 409 })
      throw err
    }
    const supabaseLike = (supabase ?? null) as SupabaseLike | null
    after(() => startJob(job.id, (ctx) => render(ctx, project, supabaseLike)))
    return Response.json({ id: job.id })
  } catch (error) {
    console.error('Studio', error instanceof Error ? error.message.slice(0, 300) : 'failed')
    return new Response(
      action === 'speech'
        ? '配音失败，请检查系统语音'
        : error instanceof Error && error.message
          ? error.message.slice(0, 200)
          : '导出失败，请检查本地 Chrome、语音与素材连接',
      { status: 500 },
    )
  }
}
