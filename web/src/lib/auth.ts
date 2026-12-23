import 'server-only'
import { cache } from 'react'
import { redirect } from 'next/navigation'
import { connection } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { readSession } from '@/lib/auth/session'

/**
 * 只校验登录，不管是否还要改密码。只给「账号」页和改密码用，
 * 其他地方一律用 requireOwner。
 */
export const requireSession = cache(async () => {
  // 会话判断依赖 cookie 和当前时间，必须在真实请求中执行
  await connection()
  const supabase = createClient()
  const session = await readSession(supabase)

  if (!session) redirect('/login')

  return {
    supabase,
    userId: session.userId,
    username: session.username,
    mustChangePassword: session.mustChangePassword,
  }
})

/**
 * 校验当前请求的登录状态。每个 Server Action 和数据读取都要先调用它，
 * proxy.ts 的跳转只是体验优化，不能当作授权。
 * 还在用初始密码的账号会被送去「账号」页，改完密码才能用别的功能。
 * React cache 让同一次渲染里的多次调用只查一次会话。
 */
export const requireOwner = cache(async () => {
  const session = await requireSession()
  if (session.mustChangePassword) redirect('/account?force=1')
  return { supabase: session.supabase, userId: session.userId, username: session.username }
})
