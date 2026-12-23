import 'server-only'
import { createHash, timingSafeEqual } from 'node:crypto'

/**
 * Muse 调用 /api/agent/* 时带的令牌：`Authorization: Bearer <AGENT_API_TOKEN>`。
 * 没配环境变量时接口一律拒绝。先各自做 sha256 再比较，长度不同也不会提前返回。
 */
export function checkAgentToken(request: Request): boolean {
  const expected = process.env.AGENT_API_TOKEN?.trim()
  if (!expected || expected.length < 24) return false
  const header = request.headers.get('authorization') ?? ''
  const match = /^Bearer\s+(.+)$/i.exec(header.trim())
  if (!match) return false
  const a = createHash('sha256').update(match[1].trim()).digest()
  const b = createHash('sha256').update(expected).digest()
  return timingSafeEqual(a, b)
}

export function unauthorized() {
  return Response.json(
    { error: '未授权：缺少或错误的 Bearer 令牌（服务端需要配置 AGENT_API_TOKEN，至少 24 位）' },
    { status: 401, headers: { 'Cache-Control': 'no-store', 'WWW-Authenticate': 'Bearer' } },
  )
}
