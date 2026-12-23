import { checkAgentToken, unauthorized } from '@/lib/video/agent-auth'
import { isUuid, json, readJson, serverError } from '@/lib/video/http'
import { completeJob } from '@/lib/video/repo'
import { videoCoverKey, videoResultKey } from '@/lib/video/types'
import { createClient } from '@/lib/supabase/server'

/**
 * 上传完后回填：{"video_key": "...", "cover_key": "..."}（cover_key 可省略）
 * key 必须是 upload-url 给的那两个，服务端会确认文件确实在 R2 里
 */
export async function POST(request: Request, ctx: RouteContext<'/api/agent/video-jobs/[id]/complete'>) {
  if (!checkAgentToken(request)) return unauthorized()
  const { id } = await ctx.params
  if (!isUuid(id)) return json({ error: '任务不存在' }, 404)
  const body = await readJson(request)
  if (body.video_key !== videoResultKey(id)) return json({ error: `video_key 应为 ${videoResultKey(id)}` }, 400)
  const withCover = body.cover_key !== undefined && body.cover_key !== null
  if (withCover && body.cover_key !== videoCoverKey(id)) return json({ error: `cover_key 应为 ${videoCoverKey(id)}` }, 400)
  try {
    const res = await completeJob(createClient(), id, withCover)
    return res.ok ? json({ ok: true, status: 'done', sizeBytes: res.sizeBytes }) : json({ error: res.reason }, 409)
  } catch (e) {
    return serverError(e)
  }
}
