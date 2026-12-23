import 'server-only'
import { createHash, randomBytes } from 'node:crypto'
import { cookies } from 'next/headers'
import type { SupabaseClient } from '@supabase/supabase-js'

export const SESSION_COOKIE = 'cab_session'
/** 30 天 */
const SESSION_TTL_MS = 30 * 24 * 3600_000

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

/** 建会话：数据库只存 token 的哈希，cookie 里放原文 */
export async function createSession(supabase: SupabaseClient, userId: string) {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS)

  // 顺手清掉这个用户过期的会话，表不会无限长
  await supabase.from('app_sessions').delete().eq('user_id', userId).lt('expires_at', new Date().toISOString())

  const { error } = await supabase
    .from('app_sessions')
    .insert({ user_id: userId, token_hash: hashToken(token), expires_at: expiresAt.toISOString() })
  if (error) throw new Error(`创建会话失败：${error.message}`)

  const jar = await cookies()
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    expires: expiresAt,
  })
}

/** 读当前会话对应的用户；无效或过期返回 null */
export async function readSession(supabase: SupabaseClient) {
  const jar = await cookies()
  const token = jar.get(SESSION_COOKIE)?.value
  if (!token) return null

  const { data, error } = await supabase
    .from('app_sessions')
    .select('user_id, expires_at, user:app_users(username, must_change_password)')
    .eq('token_hash', hashToken(token))
    .maybeSingle()
  if (error || !data) return null
  if (new Date(data.expires_at).getTime() <= Date.now()) return null

  const user = data.user as unknown as { username: string; must_change_password: boolean | null } | null
  return {
    userId: data.user_id as string,
    username: user?.username ?? '',
    mustChangePassword: user?.must_change_password ?? false,
  }
}

/** 退出登录：删数据库里的会话，再清 cookie */
export async function destroySession(supabase: SupabaseClient) {
  const jar = await cookies()
  const token = jar.get(SESSION_COOKIE)?.value
  if (token) await supabase.from('app_sessions').delete().eq('token_hash', hashToken(token))
  jar.delete(SESSION_COOKIE)
}

/** 改密码后踢掉这个用户在其他设备上的会话，当前这条保留 */
export async function destroyOtherSessions(supabase: SupabaseClient, userId: string) {
  const jar = await cookies()
  const token = jar.get(SESSION_COOKIE)?.value
  let query = supabase.from('app_sessions').delete().eq('user_id', userId)
  if (token) query = query.neq('token_hash', hashToken(token))
  await query
}
