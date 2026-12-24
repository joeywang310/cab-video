/**
 * Pure export-job state helpers, extracted from `lib/jobs.ts` so the state
 * machine's decision logic is unit-testable without spawning processes or
 * touching disk. `jobs.ts` owns persistence, queueing and child processes;
 * everything here is a deterministic function of its arguments.
 *
 * Pure functions, no imports.
 */

export type JobState = 'queued' | 'working' | 'ready' | 'failed' | 'cancelled'
export type JobStage = 'queued' | 'preparing' | 'voicing' | 'bundling' | 'cover' | 'rendering' | 'done'

/** States in which a job still occupies its scope and a queue slot. */
export function isActiveJobState(state: JobState): boolean {
  return state === 'queued' || state === 'working'
}

/** States a job never leaves once reached. */
export function isTerminalJobState(state: JobState): boolean {
  return state === 'ready' || state === 'failed' || state === 'cancelled'
}

/**
 * State a persisted record should be restored as after a server restart:
 * mid-flight jobs were interrupted and fail with a reason instead of
 * vanishing; terminal records restore as-is.
 */
export function restoredJobState(state: JobState): JobState {
  return isActiveJobState(state) ? 'failed' : state
}

/** True when a terminal record's expiry has passed (active jobs never expire). */
export function isExpiredJob(state: JobState, expiresAt: string, nowMs: number): boolean {
  return !isActiveJobState(state) && Date.parse(expiresAt) <= nowMs
}

/** Clamp a stage progress percent to an integer in [0, 100]; null stays null. */
export function clampJobProgress(progress: number | null): number | null {
  return progress === null ? null : Math.max(0, Math.min(100, Math.round(progress)))
}

/** Job ids double as directory names, so they stay in a safe alphabet. */
export function isValidJobId(id: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9-_]{1,80}$/.test(id)
}

/** Stage names render scripts may print; `video` is the workspace alias. */
export const JOB_STAGE_LABELS: Record<string, JobStage> = {
  preparing: 'preparing',
  voicing: 'voicing',
  bundling: 'bundling',
  cover: 'cover',
  rendering: 'rendering',
  video: 'rendering',
}

export type JobChildLine =
  | { type: 'stage'; stage: JobStage }
  | { type: 'progress'; progress: number }
  | { type: 'ignore' }

/**
 * Parse one stdout line from a render script: `stage <name>` switches the
 * stage (progress resets), `progress <pct>` reports rendering progress,
 * anything else is ignored.
 */
export function parseJobChildLine(line: string): JobChildLine {
  const stageMatch = line.match(/^stage (\w+)/)
  if (stageMatch && JOB_STAGE_LABELS[stageMatch[1]]) {
    return { type: 'stage', stage: JOB_STAGE_LABELS[stageMatch[1]] }
  }
  const progressMatch = line.match(/^progress (\d+)/)
  if (progressMatch) {
    return { type: 'progress', progress: Math.min(100, Number(progressMatch[1])) }
  }
  return { type: 'ignore' }
}

/** Human-readable default status detail when a child process switches stages or finishes. */
export function defaultJobDetail(stage: JobStage, progress?: number | null): string {
  switch (stage) {
    case 'queued':
      return '正在排队等待渲染资源…'
    case 'preparing':
      return '正在准备素材与工程快照…'
    case 'voicing':
      return '正在合成缺失配音…'
    case 'bundling':
      return '正在打包 Remotion 合成环境…'
    case 'cover':
      return '正在渲染封面 PNG…'
    case 'rendering':
      return typeof progress === 'number' ? `正在渲染视频帧 (${clampJobProgress(progress)}%)…` : '正在渲染成片视频…'
    case 'done':
      return '导出已完成'
  }
}
