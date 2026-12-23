import 'server-only'
import { headers } from 'next/headers'
import type { SupabaseClient } from '@supabase/supabase-js'

/** 同一账号连续输错几次后锁定 */
export const MAX_FAILED_ATTEMPTS = 5
export const LOCK_MINUTES = 15
/** 同一 IP 在窗口期内最多失败几次（不管试的是哪个账号） */
const IP_MAX_FAILURES = 20
const IP_WINDOW_MINUTES = 15

/** 取客户端 IP。Vercel 会把真实 IP 放在 x-forwarded-for 的第一个 */
export async function clientIp() {
  const h = await headers()
  return (
    h.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    h.get('x-real-ip')?.trim() ||
    'unknown'
  )
}

/** 这个 IP 最近失败太多次，返回还要等多少分钟；没超限返回 0 */
export async function ipBlockedMinutes(supabase: SupabaseClient, ip: string) {
  const since = new Date(Date.now() - IP_WINDOW_MINUTES * 60_000).toISOString()
  const { data, count } = await supabase
    .from('login_attempts')
    .select('created_at', { count: 'exact' })
    .eq('ip', ip)
    .eq('success', false)
    .gte('created_at', since)
    .order('created_at', { ascending: true })
    .limit(1)
  if ((count ?? 0) < IP_MAX_FAILURES) return 0
  const oldest = data?.[0]?.created_at
  const freeAt = oldest ? new Date(oldest).getTime() + IP_WINDOW_MINUTES * 60_000 : Date.now()
  return Math.max(1, Math.ceil((freeAt - Date.now()) / 60_000))
}

export async function recordAttempt(supabase: SupabaseClient, ip: string, username: string, success: boolean) {
  await supabase.from('login_attempts').insert({ ip, username: username.slice(0, 60), success })
  // 顺手清掉一天前的记录，表不会无限长
  await supabase
    .from('login_attempts')
    .delete()
    .lt('created_at', new Date(Date.now() - 24 * 3600_000).toISOString())
}
