import { checkAgentToken, unauthorized } from '@/lib/video/agent-auth'
import { isUuid, json, serverError } from '@/lib/video/http'
import { claimJob, getVideoJobStatus } from '@/lib/video/repo'
import { createClient } from '@/lib/supabase/server'

/** 领取任务：只有 pending 能领，否则 409 */
export async function POST(request: Request, ctx: RouteContext<'/api/agent/video-jobs/[id]/claim'>) {
  if (!checkAgentToken(request)) return unauthorized()
  const { id } = await ctx.params
  if (!isUuid(id)) return json({ error: '任务不存在' }, 404)
  try {
    const supabase = createClient()
    if (await claimJob(supabase, id)) return json({ ok: true, status: 'claimed' })
    const status = await getVideoJobStatus(supabase, id)
    return status ? json({ error: `任务当前是 ${status}，不能领取`, status }, 409) : json({ error: '任务不存在' }, 404)
  } catch (e) {
    return serverError(e)
  }
}
