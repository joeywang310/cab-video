import 'server-only'
import { z } from 'zod'

const schema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  // 服务端访问数据库用，绕过 RLS，绝不能出现在客户端
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  CONNECTOR_ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, '必须是 32 字节的 base64 字符串'),
})

const r2Schema = z.object({
  R2_ACCOUNT_ID: z.string().min(1),
  R2_ACCESS_KEY_ID: z.string().min(1),
  R2_SECRET_ACCESS_KEY: z.string().min(1),
  R2_BUCKET: z.string().min(1),
})

let cached: z.infer<typeof schema> | undefined
let cachedR2: z.infer<typeof r2Schema> | undefined

export function env() {
  cached ??= schema.parse(process.env)
  return cached
}

/** R2 配置单独校验：没配好时只影响上传和生成，不影响其他页面 */
export function r2Env() {
  if (!cachedR2) {
    const parsed = r2Schema.safeParse(process.env)
    if (!parsed.success) {
      const missing = parsed.error.issues.map((i) => i.path.join('.')).join('、')
      throw new Error(`R2 未配置，请在 .env.local 填写：${missing}`)
    }
    cachedR2 = parsed.data
  }
  return cachedR2
}

export function isR2Configured() {
  return r2Schema.safeParse(process.env).success
}
