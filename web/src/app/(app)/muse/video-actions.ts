'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'
import { requireOwner } from '@/lib/auth'
import { MAX_VIDEO_CLIPS } from '@/lib/video/types'

const createSchema = z.object({
  seriesId: z.uuid(),
  assetIds: z
    .array(z.uuid())
    .min(1, '至少选 1 张图')
    .max(MAX_VIDEO_CLIPS, `最多选 ${MAX_VIDEO_CLIPS} 张（每张出一段约 10 秒的视频）`),
  prompt: z.string().trim().min(1, '写一下视频描述').max(2000, '描述最多 2000 字'),
  clipNotes: z.array(z.string().trim().max(300, '每段补充说明最多 300 字')).optional(),
  stitch: z.boolean(),
})

/** 提交视频任务：进队列等 Muse 来取 */
export async function createVideoJob(input: z.input<typeof createSchema>): Promise<{ error?: string; id?: string }> {
  const { supabase } = await requireOwner()
  const parsed = createSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const v = parsed.data
  const assetIds = [...new Set(v.assetIds)]

  // 只能用这组套图自己的图
  const { data: owned, error: ownErr } = await supabase
    .from('assets')
    .select('id, type, job:generation_jobs!inner(series_id)')
    .in('id', assetIds)
    .eq('job.series_id', v.seriesId)
  if (ownErr) return { error: `读取图片失败：${ownErr.message}` }
  const ownedIds = new Set((owned ?? []).filter((a) => a.type === 'image').map((a) => a.id as string))
  if (assetIds.some((id) => !ownedIds.has(id))) return { error: '选的图不属于这组套图，刷新页面再试' }

  const notes = assetIds.map((_, i) => v.clipNotes?.[i] ?? '')
  const { data, error } = await supabase
    .from('video_jobs')
    .insert({
      series_id: v.seriesId,
      source_asset_ids: assetIds,
      prompt: v.prompt,
      clip_notes: notes,
      stitch: v.stitch,
    })
    .select('id')
    .single()
  if (error) {
    if (/video_jobs|PGRST205|does not exist/.test(error.message)) {
      return { error: '数据库还没有视频任务表：先在 Supabase 执行迁移 0013' }
    }
    return { error: `提交失败：${error.message}` }
  }
  refresh()
  return { id: data.id as string }
}

/** 取消：只有还在排队的能取消，Muse 已经开始做的不打断 */
export async function cancelVideoJob(jobId: string): Promise<{ error?: string }> {
  const { supabase } = await requireOwner()
  const id = z.uuid().parse(jobId)
  const { data, error } = await supabase
    .from('video_jobs')
    .update({ status: 'cancelled', finished_at: new Date().toISOString() })
    .eq('id', id)
    .eq('status', 'pending')
    .select('id')
  if (error) return { error: `取消失败：${error.message}` }
  if (!(data ?? []).length) return { error: 'Muse 已经开始处理了，不能取消' }
  refresh()
  return {}
}
