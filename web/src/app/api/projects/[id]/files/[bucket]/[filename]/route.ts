import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { editorAccess } from '@/lib/access'
import { statProjectFile } from '@/lib/workspace/store'

type Params = { params: Promise<{ id: string; bucket: string; filename: string }> }

const MIME_MAP: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  srt: 'text/plain; charset=utf-8',
}

export async function GET(request: Request, { params }: Params) {
  await editorAccess()
  const { id, bucket, filename } = await params
  if (bucket !== 'assets' && bucket !== 'voice' && bucket !== 'exports') {
    return new Response('Not Found', { status: 404 })
  }

  let file: { fullPath: string; size: number }
  try {
    file = await statProjectFile(id, bucket, filename)
  } catch {
    return new Response('Not Found', { status: 404 })
  }

  const ext = filename.split('.').pop()?.toLowerCase() ?? ''
  const contentType = MIME_MAP[ext] ?? 'application/octet-stream'
  const url = new URL(request.url)
  const download = url.searchParams.has('download')

  const headers = new Headers({
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=60',
  })
  if (download) {
    headers.set('Content-Disposition', `attachment; filename="${filename}"`)
  }

  const range = request.headers.get('range')
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (!match || (!match[1] && !match[2])) {
      return new Response(null, { status: 416 })
    }
    const start = match[1] ? Number(match[1]) : Math.max(0, file.size - Number(match[2]))
    const end = match[2] ? Math.min(file.size - 1, Number(match[2])) : file.size - 1
    if (start > end || start >= file.size) {
      return new Response(null, { status: 416 })
    }
    headers.set('Content-Range', `bytes ${start}-${end}/${file.size}`)
    headers.set('Content-Length', String(end - start + 1))
    const stream = Readable.toWeb(createReadStream(file.fullPath, { start, end })) as ReadableStream
    return new Response(stream, { status: 206, headers })
  }

  headers.set('Content-Length', String(file.size))
  const stream = Readable.toWeb(createReadStream(file.fullPath)) as ReadableStream
  return new Response(stream, { status: 200, headers })
}
