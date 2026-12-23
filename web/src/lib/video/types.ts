/** 视频任务：类型、状态文字、默认提示词、R2 路径。纯函数，前后端都能用 */

export const MAX_VIDEO_CLIPS = 6
/** Muse 领了任务超过这么久没交，当作卡住，放回队列 */
export const CLAIM_TIMEOUT_MS = 2 * 3600_000

/** 视频直传 R2 的地址有效期。上限 300MB，30 分钟要求上行大约 1.4Mbps 以上 */
export const VIDEO_UPLOAD_EXPIRES_SECONDS = 30 * 60

export const VIDEO_STATUSES = ['pending', 'claimed', 'done', 'failed', 'cancelled'] as const
export type VideoJobStatus = (typeof VIDEO_STATUSES)[number]

export const VIDEO_STATUS_LABEL: Record<VideoJobStatus, string> = {
  pending: '排队中',
  claimed: '处理中',
  done: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

export type VideoJob = {
  id: string
  seriesId: string
  sourceAssetIds: string[]
  prompt: string
  clipNotes: string[]
  stitch: boolean
  status: VideoJobStatus
  claimedAt: string | null
  finishedAt: string | null
  error: string | null
  createdAt: string
  /** 完成后才有：至少一小时有效的播放地址 */
  videoUrl: string | null
  videoDownloadUrl: string | null
  coverUrl: string | null
}

export const VIDEO_DEFAULT_SUFFIX = '自然微动、手机自拍感、竖屏9:16'

/** 提交表单里预填的提示词：套图的本组设定 + 视频要求 */
export function defaultVideoPrompt(theme: string) {
  const base = theme.trim().replace(/\s+$/u, '')
  const clipped = base.length > 1500 ? `${base.slice(0, 1500)}…` : base
  return clipped ? `${clipped}\n${VIDEO_DEFAULT_SUFFIX}` : VIDEO_DEFAULT_SUFFIX
}

/** 结果文件在 R2 里的位置：固定路径，回填时只认这两个 */
export function videoResultKey(jobId: string) {
  return `videos/${jobId}/video.mp4`
}
export function videoCoverKey(jobId: string) {
  return `videos/${jobId}/cover.jpg`
}

/** 单个视频上传上限，够放 6 段 1080p 拼起来的片子 */
export const MAX_VIDEO_BYTES = 300 * 1024 * 1024
export const MAX_COVER_BYTES = 10 * 1024 * 1024
