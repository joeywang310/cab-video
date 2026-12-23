import 'server-only'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { env } from '@/lib/env'

/**
 * 服务端专用的 Supabase 客户端，用 service role key。
 * 用自建用户体系后不再有 Supabase 会话，RLS 里 auth.uid() 是空的，
 * 所有读写都在服务端完成，页面和 Server Action 里必须先过 requireOwner()。
 */
export function createClient() {
  const { NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = env()
  return createSupabaseClient(NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}
