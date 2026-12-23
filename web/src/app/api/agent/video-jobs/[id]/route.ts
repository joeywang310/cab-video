import { checkAgentToken, unauthorized } from '@/lib/video/agent-auth'
import { isUuid, json, serverError } from '@/lib/video/http'
import { getAgentJobs } from '@/lib/video/repo'
import { createClient } from '@/lib/supabase/server'

/** 单个任务详情（领取后重新拿一遍图片地址用） */
export async function GET(request: Request, ctx: RouteContext<'/api/agent/video-jobs/[id]'>) {
  if (!checkAgentToken(request)) return unauthorized()
  const { id } = await ctx.params
  if (!isUuid(id)) return json({ error: '任务不存在' }, 404)
  try {
    const [job] = await getAgentJobs(createClient(), { id, origin: new URL(request.url).origin })
    return job ? json({ job }) : json({ error: '任务不存在' }, 404)
  } catch (e) {
    return serverError(e)
  }
}
