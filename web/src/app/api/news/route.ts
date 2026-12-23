import { after } from 'next/server'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import { editorAccess } from '@/lib/access'
import { synthesize } from '@/lib/studio/speech'
import { showSchema, check } from '@/lib/news/model'

// Single local Mac worker. Keep the MP4 private and expire it after one hour.
type Job = { id: string; owner: string; dir: string; progress: number; state: 'working' | 'ready' | 'failed' }
const runtime = globalThis as typeof globalThis & { cabNewsJob?: Job }
const enabled = process.platform === 'darwin' && !process.env.VERCEL

async function render(job: Job) {
  try {
    await new Promise<void>((resolve, reject) => {
      const child = execFile(
        process.execPath,
        ['--experimental-strip-types', 'scripts/render-news.mjs', job.dir],
        { timeout: 3600000 },
        (err) => (err ? reject(err) : resolve()),
      )
      child.stdout?.on('data', (chunk: string) => {
        for (const match of String(chunk).matchAll(/progress (\d+)/g)) job.progress = Math.min(99, Number(match[1]))
      })
    })
    job.state = 'ready'
    job.progress = 100
  } catch {
    job.state = 'failed'
  } finally {
    await Promise.all(
      ['media', 'bundle', 'show.json'].map((name) =>
        rm(path.join(/* turbopackIgnore: true */ job.dir, name), { recursive: true, force: true }),
      ),
    )
    setTimeout(() => {
      if (runtime.cabNewsJob === job) delete runtime.cabNewsJob
      void rm(job.dir, { recursive: true, force: true }).catch(() => {})
    }, 3600000).unref()
  }
}

export async function GET(request: Request) {
  const { userId } = await editorAccess()
  const url = new URL(request.url)
  const job = runtime.cabNewsJob
  if (!enabled || !job || job.owner !== userId || job.id !== url.searchParams.get('id'))
    return new Response('导出任务不存在或已过期', { status: 404 })
  if (job.state === 'ready' && url.searchParams.has('download')) {
    const stream = createReadStream(path.join(job.dir, 'episode.mp4'))
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Disposition': 'attachment; filename="CAB-news.mp4"',
        'Cache-Control': 'private, no-store',
      },
    })
  }
  return Response.json({ state: job.state, progress: job.progress }, { headers: { 'Cache-Control': 'no-store' } })
}

const body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('export'), show: showSchema }),
  z.object({
    action: z.literal('speech'),
    voice: showSchema.shape.voice.refine((v) => v !== 'off'),
    rate: showSchema.shape.rate,
    texts: z.array(z.string().trim().min(1).max(100)).min(1).max(12),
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
  const dir = await mkdtemp(path.join(tmpdir(), 'cab-news-'))
  let keep = false
  try {
    if (data.action === 'speech') {
      const audio = await synthesize(data, data.texts, dir)
      const result = audio.map(({ wav, duration }) => ({
        duration,
        src: 'data:audio/wav;base64,' + wav.toString('base64'),
      }))
      return Response.json(result, { headers: { 'Cache-Control': 'no-store' } })
    }
    const error = check(data.show)
    if (error) return new Response(error, { status: 400 })
    await writeFile(path.join(dir, 'show.json'), JSON.stringify(data.show))
    if (runtime.cabNewsJob?.state === 'working')
      return new Response('本机正在导出另一条视频，请稍后重试', { status: 409 })
    const job: Job = { id: crypto.randomUUID(), owner: userId, dir, progress: 0, state: 'working' }
    runtime.cabNewsJob = job
    after(() => render(job))
    keep = true
    return Response.json({ id: job.id })
  } catch {
    return new Response('本地处理失败，请检查 Mac 语音和磁盘空间', { status: 500 })
  } finally {
    if (!keep) await rm(dir, { recursive: true, force: true })
  }
}
