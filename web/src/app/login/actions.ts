'use server'

import { redirect } from 'next/navigation'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { createSession, destroySession } from '@/lib/auth/session'
import { verifyPassword } from '@/lib/auth/password'
import { LOCK_MINUTES, MAX_FAILED_ATTEMPTS, clientIp, ipBlockedMinutes, recordAttempt } from '@/lib/auth/throttle'

export type LoginState = { message?: string }

const schema = z.object({
  username: z.string().trim().min(1, '请填写账号').max(60),
  password: z.string().min(1, '请填写密码').max(200),
})

export async function signIn(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = schema.safeParse({
    username: formData.get('username'),
    password: formData.get('password'),
  })
  if (!parsed.success) return { message: parsed.error.issues[0].message }

  const supabase = createClient()
  const username = parsed.data.username.trim().toLowerCase()
  const ip = await clientIp()

  const ipWait = await ipBlockedMinutes(supabase, ip)
  if (ipWait) return { message: `尝试次数太多，${ipWait} 分钟后再试` }

  const { data: user, error } = await supabase
    .from('app_users')
    .select('id, password_hash, failed_attempts, locked_until, must_change_password')
    .eq('username', username)
    .maybeSingle()
  if (error) return { message: `登录失败：${error.message}` }

  // 账号被锁时连密码都不校验，免得锁定期间还能继续试
  if (user?.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    const wait = Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / 60_000)
    await recordAttempt(supabase, ip, username, false)
    return { message: `密码连续输错，账号已锁定，${wait} 分钟后再试` }
  }

  // 账号不存在和密码错误给同样的提示
  if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
    await recordAttempt(supabase, ip, username, false)
    if (user) {
      const failed = (user.failed_attempts ?? 0) + 1
      const lock = failed >= MAX_FAILED_ATTEMPTS
      await supabase
        .from('app_users')
        .update({
          failed_attempts: lock ? 0 : failed,
          locked_until: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString() : null,
        })
        .eq('id', user.id)
      if (lock) return { message: `密码连续输错 ${MAX_FAILED_ATTEMPTS} 次，账号锁定 ${LOCK_MINUTES} 分钟` }
    }
    return { message: '账号或密码不对' }
  }

  await recordAttempt(supabase, ip, username, true)
  if (user.failed_attempts || user.locked_until) {
    await supabase.from('app_users').update({ failed_attempts: 0, locked_until: null }).eq('id', user.id)
  }

  await createSession(supabase, user.id)
  // 还在用初始密码：先去改密码
  redirect(user.must_change_password ? '/account?force=1' : '/')
}

export async function signOut() {
  const supabase = createClient()
  await destroySession(supabase)
  redirect('/login')
}
