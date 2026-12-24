import { after } from 'next/server'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import { editorAccess } from '@/lib/access'
import { cancelJob, createJob, getJob, jobDir, JobConflictError, startJob, type JobContext } from '@/lib/jobs'
import { synthesize } from '@/lib/studio/speech'
import { showSchema, check, type Show } from '@/lib/news/model'

// Single local Mac worker. Export jobs persist on disk (see lib/jobs) and the
// MP4 stays downloadable for one hour after finishing.
const enabled = process.platform === 'darwin' && !process.env.VERCEL

async function render(ctx: JobContext, show: Show) {
  await writeFile(path.join(ctx.dir, 'show.json'), JSON.stringify(show))
  ctx.setStage('preparing', '正在准备素材…')
  try {
    await ctx.runChild(['--experimental-strip-types', 'scripts/render-news.mjs', ctx.dir])
  } finally {
    // Keep only episode.mp4 for download; drop staged media/bundle/inputs.
    await Promise.all(
      ['media', 'bundle', 'show.json'].map((name) =>
        rm(path.join(/* turbopackIgnore: true */ ctx.dir, name), { recursive: true, force: true }),
      ),
    )
  }
  return { videoFile: 'episode.mp4' }
}

async function ownedJob(request: Request) {
  const { userId } = await editorAccess()
  const id = new URL(request.url).searchParams.get('id')
  if (!enabled || !id) return null
  const job = await getJob(id)
  if (!job || job.kind !== 'news-export' || job.owner !== userId) return null
  return job
}

export async function GET(request: Request) {
  const job = await ownedJob(request)
  if (!job) return new Response('导出任务不存在或已过期', { status: 404 })
  if (job.state === 'ready' && new URL(request.url).searchParams.has('download')) {
    const stream = createReadStream(path.join(jobDir(job.id), 'episode.mp4'))
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Disposition': 'attachment; filename="CAB-news.mp4"',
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


const body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('export'), show: showSchema }),
  z.object({
    action: z.literal('speech'),
    voice: showSchema.shape.voice.refine((v) => v !== 'off'),
    rate: showSchema.shape.rate,
    // Whole-show batch so merge grouping matches export exactly (speech cache reuse).
    texts: z.array(z.string().trim().min(1).max(100)).min(1).max(64),
  }),
])
export async function POST(request: Request) {
  const { userId } = await editorAccess()
  if (!enabled) return new Response('配音和导出需使用本地 Mac', { status: 503 })
  if (!request.headers.get('content-type')?.startsWith('application/json')) return new Response(null, { status: 415 })
  if (Number(request.headers.get('content-length')) > 30_000_000)
    return new Response('图片总量过大，请减少截图后重试', { status: 413 })
  const parsed = body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return new Response('请检查新闻、配图与声音设置', { status: 400 })
  const data = parsed.data
  try {
    if (data.action === 'speech') {
      const dir = await mkdtemp(path.join(tmpdir(), 'cab-news-'))
      try {
        const audio = await synthesize(data, data.texts, dir)
        const result = audio.map(({ wav, duration }) => ({
          duration,
          src: 'data:audio/wav;base64,' + wav.toString('base64'),
        }))
        return Response.json(result, { headers: { 'Cache-Control': 'no-store' } })
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
    const error = check(data.show)
    if (error) return new Response(error, { status: 400 })
    let job
    try {
      job = await createJob({ kind: 'news-export', scope: 'news', owner: userId, idPrefix: 'news' })
    } catch (err) {
      if (err instanceof JobConflictError) return new Response(err.message, { status: 409 })
      throw err
    }
    const show = data.show
    after(() => startJob(job.id, (ctx) => render(ctx, show)))
    return Response.json({ id: job.id })
  } catch (err) {
    console.error('News', err instanceof Error ? err.message.slice(0, 300) : 'failed')
    return new Response(
      err instanceof Error && err.message ? err.message.slice(0, 200) : '本地处理失败，请检查 Mac 语音和磁盘空间',
      { status: 500 },
    )
  }
}
