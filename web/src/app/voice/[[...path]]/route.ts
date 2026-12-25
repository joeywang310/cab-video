import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { redirect } from 'next/navigation'
import { editorAccess } from '@/lib/access'
import { voiceCommand } from '@/lib/voice-worker'

// Keep local UI assets behind the same access checks as the voice commands.
const assets = new Map<string, string>([
  ['/desk', 'desk.html'],
  ['/video', 'video.html'],
  ...['desk.js', 'desk.css', 'video.js', 'video.css', 'characters.js', 'characters.css',
    'recording.js', 'playback.js', 'studio-ui.js'].map(file => ['/' + file, file] as const),
])

async function handle(request: Request) {
  const { headers, method } = request
  const host = headers.get('host') ?? ''
  const origin = headers.get('origin') ?? ''
  const type = headers.get('content-type') ?? ''
  if (process.env.VERCEL || !/^(127\.0\.0\.1|localhost):3100$/.test(host)) return new Response(null, { status: 404 })
  if ((origin || method === 'POST') && origin !== 'http://' + host) return new Response(null, { status: 403 })
  await editorAccess()
  const path = new URL(request.url).pathname.slice('/voice'.length)
  if (!path) redirect('/voice/desk')
  if (method === 'POST') {
    if (!/^application\/json(;|$)/i.test(type)) return new Response(null, { status: 415 })
    const length = Number(headers.get('content-length'))
    if (!Number.isSafeInteger(length) || length <= 0 || length > 25 * 1024 ** 2)
      return Response.json({ error: '内容为空或超过大小限制。' }, { status: 413 })
  }
  const out = new Headers({
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  })
  const asset = method === 'GET' && assets.get(path)
  if (asset) {
    const mime = asset.endsWith('.html') ? 'text/html' : asset.endsWith('.css') ? 'text/css' : 'text/javascript'
    out.set('Content-Type', mime + '; charset=utf-8')
    return new Response(await readFile('voice/' + asset, 'utf8'), { headers: out })
  }
  const result = await voiceCommand({
    path, host, origin, method, 'content-type': type,
    body: method === 'POST' ? await request.text() : '',
  })
  if (!result) return Response.json({ error: '音色引擎繁忙或不可用，请检查本地 Python 环境。' }, { status: 503 })
  out.set('Content-Type', result.mime)
  if (!result.file) {
    const data = result.status === 204 ? null : Buffer.from(result.data ?? '', 'base64')
    return new Response(data, { status: result.status, headers: out })
  }
  const { size } = await stat(result.file)
  const range = headers.get('range')
  let start = 0, end = size - 1
  out.set('Accept-Ranges', 'bytes')
  if (range) {
    const parts = /^bytes=(\d{0,14})-(\d{0,14})$/.exec(range)
    if (!parts || (!parts[1] && !parts[2])) return new Response(null, { status: 416 })
    start = parts[1] ? Number(parts[1]) : Math.max(0, size - Number(parts[2]))
    if (parts[1] && parts[2]) end = Math.min(end, Number(parts[2]))
    if (start > end) return new Response(null, { status: 416 })
    out.set('Content-Range', `bytes ${start}-${end}/${size}`)
  }
  out.set('Content-Length', String(end - start + 1))
  const stream = Readable.toWeb(createReadStream(result.file, { start, end })) as ReadableStream
  return new Response(stream, { status: range ? 206 : 200, headers: out })
}

export { handle as GET, handle as POST }
