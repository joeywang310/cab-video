import { checkAgentToken, unauthorized } from '@/lib/video/agent-auth'
import { json, serverError } from '@/lib/video/http'
import { getAgentJobs, requeueStaleVideoJobs } from '@/lib/video/repo'
import { VIDEO_STATUSES, type VideoJobStatus } from '@/lib/video/types'
import { createClient } from '@/lib/supabase/server'

/**
 * Muse 定时来查队列：GET /api/agent/video-jobs?status=pending
 * 顺便把领了超过 2 小时没交的任务放回 pending。
 */
export async function GET(request: Request) {
  if (!checkAgentToken(request)) return unauthorized()
  const url = new URL(request.url)
  const status = (url.searchParams.get('status') ?? 'pending') as VideoJobStatus
  if (!VIDEO_STATUSES.includes(status)) return json({ error: `status 只能是 ${VIDEO_STATUSES.join(' / ')}` }, 400)
  try {
    const supabase = createClient()
    await requeueStaleVideoJobs(supabase)
    const jobs = await getAgentJobs(supabase, { status, origin: url.origin })
    return json({ jobs })
  } catch (e) {
    return serverError(e)
  }
}
