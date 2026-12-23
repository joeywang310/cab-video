import { isR2Configured } from '@/lib/env'

/**
 * 部署自检：只回答「配了没」「连得上吗」「迁移跑过没」，不返回任何密钥内容。
 * 排查线上白屏、登录失败时先看这里。
 */
export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY

  const env = {
    supabaseUrl: Boolean(url),
    supabaseKey: Boolean(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY),
    serviceRoleKey: Boolean(key),
    encryptionKey: Boolean(process.env.CONNECTOR_ENCRYPTION_KEY),
    r2: isR2Configured(),
  }
  const missingEnv = Object.entries(env).filter(([, v]) => !v).map(([k]) => k)

  // 用服务端密钥查一次用户表：能查到说明迁移 0008 跑过了
  let db: string
  let users = 0
  try {
    const res = await fetch(`${url}/rest/v1/app_users?select=id`, {
      headers: { apikey: key ?? '', Authorization: `Bearer ${key ?? ''}`, Prefer: 'count=exact' },
      signal: AbortSignal.timeout(8000),
      cache: 'no-store',
    })
    if (res.ok) {
      users = ((await res.json()) as unknown[]).length
      db = 'ok'
    } else {
      const body = await res.text().catch(() => '')
      db = /PGRST205|does not exist/.test(body) ? '缺少表：迁移 0008 还没跑' : `HTTP ${res.status}`
    }
  } catch (e) {
    db = `连不上：${e instanceof Error ? e.message : String(e)}`
  }

  // 新加的迁移：各查一个它加的列，没跑的列出来
  const pending: string[] = []
  if (db === 'ok') {
    const checks: [string, string][] = [
      ['0009', 'character_images?select=is_primary,included&limit=1'],
      ['0010', 'series_shoots?select=caption&limit=1'],
      ['0011', 'series_shoots?select=published_on,likes&limit=1'],
      ['0012', 'app_users?select=must_change_password,locked_until&limit=1'],
      ['0013', 'video_jobs?select=id,status&limit=1'],
      ['0014', 'ai_connectors?select=default_for&limit=1'],
    ]
    await Promise.all(
      checks.map(async ([name, path]) => {
        const res = await fetch(`${url}/rest/v1/${path}`, {
          headers: { apikey: key ?? '', Authorization: `Bearer ${key ?? ''}` },
          signal: AbortSignal.timeout(8000),
          cache: 'no-store',
        }).catch(() => null)
        if (!res?.ok) pending.push(name)
      }),
    )
    pending.sort()
  }

  return Response.json(
    {
      ok: missingEnv.length === 0 && db === 'ok' && users > 0 && pending.length === 0,
      env,
      db,
      users,
      missingEnv,
      pendingMigrations: pending,
      hint:
        users === 0 && db === 'ok'
          ? '用户表是空的，重新跑一下迁移 0008'
          : pending.length
            ? `迁移 ${pending.join('、')} 还没跑，到 Supabase SQL Editor 按顺序执行`
            : undefined,
      region: process.env.VERCEL_REGION ?? null,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
