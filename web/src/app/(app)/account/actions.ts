'use server'

import { z } from 'zod'
import { redirect } from 'next/navigation'
import { requireSession } from '@/lib/auth'
import { destroyOtherSessions } from '@/lib/auth/session'
import { hashPassword, verifyPassword } from '@/lib/auth/password'

export type PasswordState = { message?: string; ok?: boolean }

const schema = z
  .object({
    current: z.string().min(1, '请填写当前密码'),
    next: z.string().min(8, '新密码至少 8 位').max(200),
    confirm: z.string(),
  })
  .refine((v) => v.next === v.confirm, { path: ['confirm'], message: '两次输入的新密码不一致' })
  .refine((v) => v.next !== v.current, { path: ['next'], message: '新密码不能和当前密码一样' })

export async function changePassword(_prev: PasswordState, formData: FormData): Promise<PasswordState> {
  const { supabase, userId, mustChangePassword } = await requireSession()
  const parsed = schema.safeParse({
    current: formData.get('current'),
    next: formData.get('next'),
    confirm: formData.get('confirm'),
  })
  if (!parsed.success) return { message: parsed.error.issues[0].message }

  const { data: user, error } = await supabase
    .from('app_users')
    .select('password_hash')
    .eq('id', userId)
    .single()
  if (error) return { message: `读取账号失败：${error.message}` }
  if (!verifyPassword(parsed.data.current, user.password_hash)) {
    return { message: '当前密码不对' }
  }

  const { error: updateError } = await supabase
    .from('app_users')
    .update({ password_hash: hashPassword(parsed.data.next), must_change_password: false })
    .eq('id', userId)
  if (updateError) return { message: `保存失败：${updateError.message}` }

  // 改密码后把其他设备上的会话踢掉，当前这条保留
  await destroyOtherSessions(supabase, userId)
  // 被强制改密码进来的，改完直接去用
  if (mustChangePassword) redirect('/')
  return { ok: true, message: '密码已更新，其他设备上的登录已退出' }
}
