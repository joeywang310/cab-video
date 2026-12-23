import { checkAgentToken, unauthorized } from '@/lib/video/agent-auth'
import { isUuid, json, readJson, serverError } from '@/lib/video/http'
import { failJob } from '@/lib/video/repo'
import { createClient } from '@/lib/supabase/server'

/** 处理失败：{"error": "原因"}，页面上会显示给用户 */
export async function POST(request: Request, ctx: RouteContext<'/api/agent/video-jobs/[id]/fail'>) {
  if (!checkAgentToken(request)) return unauthorized()
  const { id } = await ctx.params
  if (!isUuid(id)) return json({ error: '任务不存在' }, 404)
  const body = await readJson(request)
  const message = typeof body.error === 'string' && body.error.trim() ? body.error.trim() : '处理失败（未说明原因）'
  try {
    return (await failJob(createClient(), id, message))
      ? json({ ok: true, status: 'failed' })
      : json({ error: '任务不是排队中或处理中，不能标记失败' }, 409)
  } catch (e) {
    return serverError(e)
  }
}
