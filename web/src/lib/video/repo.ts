import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { requireOwner } from '@/lib/auth'
import { sortReferenceImages } from '@/lib/characters/types'
import { headObjectSize, presignRead, presignUpload } from '@/lib/storage/r2'
import {
  CLAIM_TIMEOUT_MS,
  VIDEO_UPLOAD_EXPIRES_SECONDS,
  MAX_COVER_BYTES,
  MAX_VIDEO_BYTES,
  videoCoverKey,
  videoResultKey,
  type VideoJob,
  type VideoJobStatus,
} from './types'

const COLUMNS = `id, series_id, source_asset_ids, prompt, clip_notes, stitch, status, claimed_at, finished_at, error,
  result_video_key, result_cover_key, created_at`

type Row = {
  id: string
  series_id: string
  source_asset_ids: string[]
  prompt: string
  clip_notes: string[] | null
  stitch: boolean
  status: VideoJobStatus
  claimed_at: string | null
  finished_at: string | null
  error: string | null
  result_video_key: string | null
  result_cover_key: string | null
  created_at: string
}

async function toVideoJob(r: Row, title: string): Promise<VideoJob> {
  const safeTitle = title.replace(/[\\/:*?"<>|]/g, '_') || '视频'
  const [videoUrl, videoDownloadUrl, coverUrl] = await Promise.all([
    r.result_video_key ? presignRead(r.result_video_key) : null,
    r.result_video_key ? presignRead(r.result_video_key, `${safeTitle}-${r.id.slice(0, 6)}.mp4`) : null,
    r.result_cover_key ? presignRead(r.result_cover_key) : null,
  ])
  return {
    id: r.id,
    seriesId: r.series_id,
    sourceAssetIds: r.source_asset_ids,
    prompt: r.prompt,
    clipNotes: r.clip_notes ?? [],
    stitch: r.stitch,
    status: r.status,
    claimedAt: r.claimed_at,
    finishedAt: r.finished_at,
    error: r.error,
    createdAt: r.created_at,
    videoUrl,
    videoDownloadUrl,
    coverUrl,
  }
}

/** 领了太久没交的任务放回队列，下次 Muse 来时重新领 */
export async function requeueStaleVideoJobs(supabase: SupabaseClient) {
  await supabase
    .from('video_jobs')
    .update({ status: 'pending', claimed_at: null, error: '上次处理超过 2 小时没有结果，已重新排队' })
    .eq('status', 'claimed')
    .lt('claimed_at', new Date(Date.now() - CLAIM_TIMEOUT_MS).toISOString())
}

/** 套图页：这组套图的视频任务，最新的在前 */
export async function listVideoJobs(seriesId: string, title: string): Promise<VideoJob[]> {
  const { supabase } = await requireOwner()
  await requeueStaleVideoJobs(supabase)
  const { data, error } = await supabase
    .from('video_jobs')
    .select(COLUMNS)
    .eq('series_id', seriesId)
    .order('created_at', { ascending: false })
    .limit(20)
  if (error) {
    // 迁移 0013 还没跑时不让整页报错
    if (/video_jobs|PGRST205|does not exist/.test(error.message)) return []
    throw error
  }
  return Promise.all((data as Row[]).map((r) => toVideoJob(r, title)))
}

// ───────────────────────── 给 Muse 的接口用（无会话，路由里先校验令牌） ─────────────────────────

export type AgentVideoJob = {
  id: string
  status: VideoJobStatus
  createdAt: string
  claimedAt: string | null
  prompt: string
  clipNotes: string[]
  stitch: boolean
  error: string | null
  series: { id: string; title: string; theme: string; url: string }
  /** 按顺序，一张对应一段视频；地址 2 小时内有效 */
  images: { assetId: string; url: string; mimeType: string; width: number | null; height: number | null }[]
  character: {
    name: string
    description: string
    primaryImageUrl: string | null
    referenceImageUrls: string[]
  } | null
}

type AgentRow = Row & {
  series: { id: string; title: string; theme: string; character_id: string | null } | null
}

export async function getAgentJobs(
  supabase: SupabaseClient,
  opts: { status?: VideoJobStatus; id?: string; origin: string },
): Promise<AgentVideoJob[]> {
  let query = supabase
    .from('video_jobs')
    .select(`${COLUMNS}, series:series_shoots(id, title, theme, character_id)`)
    .order('created_at', { ascending: true })
    .limit(20)
  if (opts.id) query = query.eq('id', opts.id)
  if (opts.status) query = query.eq('status', opts.status)
  const { data, error } = await query
  if (error) throw error
  const rows = data as unknown as AgentRow[]
  if (!rows.length) return []

  // 一次查出所有用到的图
  const assetIds = [...new Set(rows.flatMap((r) => r.source_asset_ids))]
  const { data: assets, error: assetErr } = await supabase
    .from('assets')
    .select('id, r2_key, mime_type, width, height')
    .in('id', assetIds)
  if (assetErr) throw assetErr
  const assetMap = new Map(
    (assets as { id: string; r2_key: string; mime_type: string; width: number | null; height: number | null }[]).map(
      (a) => [a.id, a],
    ),
  )

  // 人物描述 + 参考照（只给启用的，主图在前）
  const characterIds = [...new Set(rows.map((r) => r.series?.character_id).filter(Boolean) as string[])]
  const characters = new Map<string, AgentVideoJob['character']>()
  if (characterIds.length) {
    const { data: chars, error: charErr } = await supabase
      .from('characters')
      .select('id, name, description, character_images(r2_key, is_primary, included, created_at)')
      .in('id', characterIds)
    if (charErr) throw charErr
    for (const c of chars as {
      id: string
      name: string
      description: string
      character_images: { r2_key: string; is_primary: boolean | null; included: boolean | null; created_at: string }[]
    }[]) {
      const refs = sortReferenceImages(
        c.character_images
          .filter((i) => i.included ?? true)
          .map((i) => ({ key: i.r2_key, isPrimary: i.is_primary ?? false, createdAt: i.created_at })),
      )
      const urls = await Promise.all(refs.map((r) => presignRead(r.key)))
      characters.set(c.id, {
        name: c.name,
        description: c.description,
        primaryImageUrl: urls[0] ?? null,
        referenceImageUrls: urls,
      })
    }
  }

  return Promise.all(
    rows.map(async (r) => ({
      id: r.id,
      status: r.status,
      createdAt: r.created_at,
      claimedAt: r.claimed_at,
      prompt: r.prompt,
      clipNotes: r.clip_notes ?? [],
      stitch: r.stitch,
      error: r.error,
      series: {
        id: r.series_id,
        title: r.series?.title ?? '',
        theme: r.series?.theme ?? '',
        url: `${opts.origin}/series/${r.series_id}`,
      },
      images: await Promise.all(
        r.source_asset_ids
          .map((id) => assetMap.get(id))
          .filter((a): a is NonNullable<typeof a> => Boolean(a))
          .map(async (a) => ({
            assetId: a.id,
            url: await presignRead(a.r2_key),
            mimeType: a.mime_type,
            width: a.width,
            height: a.height,
          })),
      ),
      character: (r.series?.character_id && characters.get(r.series.character_id)) || null,
    })),
  )
}

/** pending → claimed，原子操作：两个 Muse 同时来领，只有一个成功 */
export async function claimJob(supabase: SupabaseClient, id: string) {
  const { data, error } = await supabase
    .from('video_jobs')
    .update({ status: 'claimed', claimed_at: new Date().toISOString(), error: null })
    .eq('id', id)
    .eq('status', 'pending')
    .select('id')
  if (error) throw error
  return (data ?? []).length > 0
}

async function getStatus(supabase: SupabaseClient, id: string): Promise<VideoJobStatus | null> {
  const { data, error } = await supabase.from('video_jobs').select('status').eq('id', id).maybeSingle()
  if (error) throw error
  return (data?.status as VideoJobStatus | undefined) ?? null
}

export { getStatus as getVideoJobStatus }

/** 直传 R2 的地址：视频必须用 video/mp4，封面 image/jpeg，Content-Length 要和签名时一致 */
export async function uploadUrls(id: string, videoBytes: number, coverBytes?: number) {
  if (!Number.isInteger(videoBytes) || videoBytes <= 0 || videoBytes > MAX_VIDEO_BYTES) {
    throw new RangeError(`视频大小不对（1 字节到 ${MAX_VIDEO_BYTES / 1024 / 1024}MB）`)
  }
  if (coverBytes !== undefined && (!Number.isInteger(coverBytes) || coverBytes <= 0 || coverBytes > MAX_COVER_BYTES)) {
    throw new RangeError(`封面大小不对（1 字节到 ${MAX_COVER_BYTES / 1024 / 1024}MB）`)
  }
  const videoKey = videoResultKey(id)
  const coverKey = videoCoverKey(id)
  return {
    video: {
      key: videoKey,
      url: await presignUpload(videoKey, 'video/mp4', videoBytes, VIDEO_UPLOAD_EXPIRES_SECONDS),
      contentType: 'video/mp4',
    },
    cover:
      coverBytes !== undefined
        ? {
            key: coverKey,
            url: await presignUpload(coverKey, 'image/jpeg', coverBytes, VIDEO_UPLOAD_EXPIRES_SECONDS),
            contentType: 'image/jpeg',
          }
        : null,
    expiresInSeconds: VIDEO_UPLOAD_EXPIRES_SECONDS,
  }
}

/** claimed → done：先确认文件真的传上去了 */
export async function completeJob(supabase: SupabaseClient, id: string, withCover: boolean) {
  const videoKey = videoResultKey(id)
  const coverKey = videoCoverKey(id)
  const size = await headObjectSize(videoKey)
  if (!size) return { ok: false as const, reason: '视频文件还没上传到 R2' }
  const coverOk = withCover ? Boolean(await headObjectSize(coverKey)) : false
  if (withCover && !coverOk) return { ok: false as const, reason: '封面文件还没上传到 R2' }
  const { data, error } = await supabase
    .from('video_jobs')
    .update({
      status: 'done',
      finished_at: new Date().toISOString(),
      error: null,
      result_video_key: videoKey,
      result_cover_key: coverOk ? coverKey : null,
    })
    .eq('id', id)
    .eq('status', 'claimed')
    .select('id')
  if (error) throw error
  if (!(data ?? []).length) return { ok: false as const, reason: '任务不是「处理中」状态，可能已取消或被重新排队' }
  return { ok: true as const, sizeBytes: size }
}

/** claimed/pending → failed */
export async function failJob(supabase: SupabaseClient, id: string, message: string) {
  const { data, error } = await supabase
    .from('video_jobs')
    .update({ status: 'failed', finished_at: new Date().toISOString(), error: message.slice(0, 1000) })
    .eq('id', id)
    .in('status', ['claimed', 'pending'])
    .select('id')
  if (error) throw error
  return (data ?? []).length > 0
}
