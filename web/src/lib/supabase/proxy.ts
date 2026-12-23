import { NextResponse, type NextRequest } from 'next/server'

// /api/agent/ 是给 Muse 调用的接口，不走 cookie，靠 Bearer 令牌在路由里校验
const PUBLIC_PATHS = ['/login', '/api/health', '/api/agent/']
const SESSION_COOKIE = 'cab_session'

/**
 * 只做「有没有 cookie」这种廉价判断，真正的校验在 requireOwner()。
 * 这里不查数据库：中间件跑在每个请求上，查库会拖慢所有页面。
 */
export function updateSession(request: NextRequest) {
  const { pathname } = request.nextUrl
  if (pathname === "/") return NextResponse.next()
  if (process.env.CAB_VIDEO_LOCAL === '1' && !process.env.VERCEL) {
    if (
      pathname === '/voice' ||
      pathname.startsWith('/voice/') ||
      pathname === '/connectors' ||
      pathname.startsWith('/connectors/') ||
      pathname === '/projects' ||
      pathname.startsWith('/projects/') ||
      pathname === '/api/projects' ||
      pathname.startsWith('/api/projects/') ||
      pathname.startsWith('/api/workspace/') ||
      pathname.startsWith('/sfx/') ||
      ['/studio', '/news', '/api/news', '/api/studio', '/api/health', '/coast.m4a', '/muse'].includes(pathname)
    ) {
      return NextResponse.next()
    }
    return new NextResponse(null, { status: 404 })
  }
  if (PUBLIC_PATHS.some((p) => pathname.startsWith(p))) return NextResponse.next()
  if (request.cookies.has(SESSION_COOKIE)) return NextResponse.next()

  const url = request.nextUrl.clone()
  url.pathname = '/login'
  url.search = ''
  return NextResponse.redirect(url)
}
