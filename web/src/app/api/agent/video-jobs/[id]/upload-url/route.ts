import { checkAgentToken, unauthorized } from '@/lib/video/agent-auth'
import { isUuid, json, readJson, serverError } from '@/lib/video/http'
import { getVideoJobStatus, uploadUrls } from '@/lib/video/repo'
import { createClient } from '@/lib/supabase/server'

/**
 * 拿直传 R2 的预签名地址。Vercel 函数请求体上限 4.5MB，视频不能经过这里。
 * 请求体：{"video_bytes": 12345678, "cover_bytes": 23456}（cover 可省略）
 * 上传时用 PUT，Content-Type 和 Content-Length 必须和这里一致，30 分钟内有效（过期了再调一次拿新地址）。
 */
export async function POST(request: Request, ctx: RouteContext<'/api/agent/video-jobs/[id]/upload-url'>) {
  if (!checkAgentToken(request)) return unauthorized()
  const { id } = await ctx.params
  if (!isUuid(id)) return json({ error: '任务不存在' }, 404)
  const body = await readJson(request)
  const videoBytes = Number(body.video_bytes)
  const coverBytes = body.cover_bytes === undefined || body.cover_bytes === null ? undefined : Number(body.cover_bytes)
  try {
    const status = await getVideoJobStatus(createClient(), id)
    if (!status) return json({ error: '任务不存在' }, 404)
    if (status !== 'claimed') return json({ error: `任务当前是 ${status}，先领取再上传`, status }, 409)
    return json(await uploadUrls(id, videoBytes, coverBytes))
  } catch (e) {
    if (e instanceof RangeError) return json({ error: e.message }, 400)
    return serverError(e)
  }
}
