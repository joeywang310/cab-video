import 'server-only'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, open, readdir, readFile, rename, rm } from 'node:fs/promises'
import path from 'node:path'

/**
 * Shared export-job model for the workspace / news / studio pipelines (B2).
 *
 * - State is persisted to disk (`<repo-root>/.cab-jobs/<id>.json`, artifacts
 *   in `<id>/`) so status and finished downloads survive a server restart;
 *   jobs that were mid-flight at restart are marked failed with the reason
 *   instead of vanishing. Records expire (default 1h, workspace 24h) and are
 *   swept opportunistically.
 * - Concurrency is deliberately conservative: rendering saturates CPU/Chrome,
 *   so at most CAB_RENDER_CONCURRENCY (default 1) jobs run at once and the
 *   rest queue FIFO. The same scope (one workspace project, or the single
 *   news/studio desk) may only have one active job — a second submit for the
 *   same scope is a 409, different scopes queue instead of being rejected.
 * - Jobs are cancellable: the render child is spawned in its own process
 *   group so cancel kills the whole tree (Remotion + Chrome), not just Node.
 * - Progress is stage-truthful: `stage` names the current phase and
 *   `progress` is the percent *within that stage* (null when the stage has
 *   no measurable percent, e.g. bundling) instead of a fabricated overall %.
 * - Failures carry the real error message (stderr tail) to the frontend.
 */

export type JobKind = 'workspace-export' | 'news-export' | 'studio-export'
export type JobState = 'queued' | 'working' | 'ready' | 'failed' | 'cancelled'
export type JobStage = 'queued' | 'preparing' | 'voicing' | 'bundling' | 'cover' | 'rendering' | 'done'

export type JobRecord = {
  id: string
  kind: JobKind
  /** Mutual-exclusion scope: workspace project id, or 'news' / 'studio'. */
  scope: string
  owner?: string
  state: JobState
  stage: JobStage
  /** Percent within the current stage, or null when not measurable. */
  progress: number | null
  detail?: string
  error?: string
  /** Small result payload, e.g. artifact filenames. */
  result?: Record<string, string>
  /** Caller metadata known at submit time, e.g. export aspect. */
  meta?: Record<string, string>
  createdAt: string
  updatedAt: string
  finishedAt?: string
  expiresAt: string
}

export class JobConflictError extends Error {
  readonly activeJobId: string
  constructor(activeJobId: string) {
    super('同一项目已有导出任务进行中，请等待完成或先取消')
    this.name = 'JobConflictError'
    this.activeJobId = activeJobId
  }
}

export class JobCancelledError extends Error {
  constructor() {
    super('导出已取消')
    this.name = 'JobCancelledError'
  }
}

const MAX_QUEUE = 8
const DEFAULT_TTL_MS = 3600_000

function jobsRoot() {
  return process.env.CAB_JOBS_DIR ? path.resolve(process.env.CAB_JOBS_DIR) : path.resolve(process.cwd(), '../.cab-jobs')
}

export function jobDir(id: string) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9-_]{1,80}$/.test(id)) throw new Error('无效的任务 ID')
  return path.join(jobsRoot(), id)
}

function maxConcurrent() {
  const n = Number(process.env.CAB_RENDER_CONCURRENCY)
  return Number.isFinite(n) && n >= 1 ? Math.min(4, Math.floor(n)) : 1
}

type LiveJob = {
  record: JobRecord
  child?: ChildProcess
  cancelled: boolean
  persistTimer?: ReturnType<typeof setTimeout>
}

type Runtime = {
  jobs: Map<string, LiveJob>
  queue: string[]
  running: number
  initialized?: Promise<void>
  lastSweep: number
}

const runtime = globalThis as typeof globalThis & { cabJobs?: Runtime }
function rt(): Runtime {
  runtime.cabJobs ??= { jobs: new Map(), queue: [], running: 0, lastSweep: 0 }
  return runtime.cabJobs
}

async function persist(record: JobRecord) {
  const root = jobsRoot()
  await mkdir(root, { recursive: true })
  const tmp = path.join(root, `.${record.id}.${process.pid}.tmp`)
  const handle = await open(tmp, 'w')
  try {
    await handle.writeFile(JSON.stringify(record, null, 2), 'utf8')
    await handle.sync()
  } finally {
    await handle.close()
  }
  await rename(tmp, path.join(root, record.id + '.json'))
}

function persistSoon(live: LiveJob) {
  if (live.persistTimer) return
  live.persistTimer = setTimeout(() => {
    live.persistTimer = undefined
    void persist(live.record).catch(() => {})
  }, 400)
  live.persistTimer.unref?.()
}

async function removeJobFiles(id: string) {
  await Promise.all([
    rm(path.join(jobsRoot(), id + '.json'), { force: true }).catch(() => {}),
    rm(jobDir(id), { recursive: true, force: true }).catch(() => {}),
  ])
}

/** Load persisted jobs once per process; expire stale ones, fail interrupted ones. */
function ensureInitialized(): Promise<void> {
  const state = rt()
  state.initialized ??= (async () => {
    const root = jobsRoot()
    await mkdir(root, { recursive: true }).catch(() => {})
    const names = await readdir(root).catch(() => [] as string[])
    const now = Date.now()
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      try {
        const record = JSON.parse(await readFile(path.join(root, name), 'utf8')) as JobRecord
        if (!record.id || state.jobs.has(record.id)) continue
        if (Date.parse(record.expiresAt) <= now) {
          await removeJobFiles(record.id)
          continue
        }
        if (record.state === 'queued' || record.state === 'working') {
          record.state = 'failed'
          record.error = '服务重启，导出任务已中断，请重新导出'
          record.finishedAt = new Date(now).toISOString()
          record.updatedAt = record.finishedAt
          await persist(record).catch(() => {})
        }
        state.jobs.set(record.id, { record, cancelled: false })
      } catch {
        // Ignore malformed records.
      }
    }
  })()
  return state.initialized
}

async function sweepExpired() {
  const state = rt()
  const now = Date.now()
  if (now - state.lastSweep < 60_000) return
  state.lastSweep = now
  for (const [id, live] of state.jobs) {
    if (live.record.state === 'queued' || live.record.state === 'working') continue
    if (Date.parse(live.record.expiresAt) <= now) {
      state.jobs.delete(id)
      await removeJobFiles(id)
    }
  }
}

export type JobContext = {
  record: JobRecord
  /** Artifact directory for this job (created before the runner starts). */
  dir: string
  setStage(stage: JobStage, detail?: string): void
  setProgress(progress: number | null, detail?: string): void
  isCancelled(): boolean
  throwIfCancelled(): void
  /**
   * Run a render script as a killable process group. Stdout lines of the
   * form `stage <name>` / `progress <pct>` update the job; other lines are
   * ignored. Rejects with the stderr tail on non-zero exit.
   */
  runChild(args: string[], opts?: { timeoutMs?: number }): Promise<void>
}

export async function createJob(input: {
  kind: JobKind
  scope: string
  owner?: string
  ttlMs?: number
  idPrefix?: string
  meta?: Record<string, string>
}): Promise<JobRecord> {
  await ensureInitialized()
  void sweepExpired()
  const state = rt()
  const active = [...state.jobs.values()].filter(
    (j) => j.record.state === 'queued' || j.record.state === 'working',
  )
  const sameScope = active.find((j) => j.record.kind === input.kind && j.record.scope === input.scope)
  if (sameScope) throw new JobConflictError(sameScope.record.id)
  if (active.length >= MAX_QUEUE) throw new Error('导出队列已满，请稍后再试')
  const now = new Date()
  const record: JobRecord = {
    id: `${input.idPrefix ?? 'job'}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    kind: input.kind,
    scope: input.scope,
    owner: input.owner,
    state: 'queued',
    stage: 'queued',
    progress: null,
    meta: input.meta,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + (input.ttlMs ?? DEFAULT_TTL_MS)).toISOString(),
  }
  state.jobs.set(record.id, { record, cancelled: false })
  await mkdir(jobDir(record.id), { recursive: true })
  await persist(record)
  return record
}

export async function getJob(id: string): Promise<JobRecord | null> {
  await ensureInitialized()
  const live = rt().jobs.get(id)
  if (!live) return null
  if (
    live.record.state !== 'queued' &&
    live.record.state !== 'working' &&
    Date.parse(live.record.expiresAt) <= Date.now()
  ) {
    rt().jobs.delete(id)
    await removeJobFiles(id)
    return null
  }
  return live.record
}

export async function findActiveJob(kind: JobKind, scope: string): Promise<JobRecord | null> {
  await ensureInitialized()
  const live = [...rt().jobs.values()].find(
    (j) =>
      j.record.kind === kind &&
      j.record.scope === scope &&
      (j.record.state === 'queued' || j.record.state === 'working'),
  )
  return live?.record ?? null
}

const STAGE_LABELS: Record<string, JobStage> = {
  preparing: 'preparing',
  voicing: 'voicing',
  bundling: 'bundling',
  cover: 'cover',
  rendering: 'rendering',
  video: 'rendering',
}

function makeContext(live: LiveJob): JobContext {
  const touch = () => {
    live.record.updatedAt = new Date().toISOString()
    persistSoon(live)
  }
  return {
    record: live.record,
    dir: jobDir(live.record.id),
    setStage(stage, detail) {
      live.record.stage = stage
      live.record.progress = null
      if (detail !== undefined) live.record.detail = detail
      touch()
    },
    setProgress(progress, detail) {
      live.record.progress = progress === null ? null : Math.max(0, Math.min(100, Math.round(progress)))
      if (detail !== undefined) live.record.detail = detail
      touch()
    },
    isCancelled: () => live.cancelled,
    throwIfCancelled() {
      if (live.cancelled) throw new JobCancelledError()
    },
    runChild(args, opts) {
      return new Promise<void>((resolve, reject) => {
        if (live.cancelled) return reject(new JobCancelledError())
        const child = spawn(process.execPath, args, {
          detached: true, // own process group so cancel kills Chrome too
          stdio: ['ignore', 'pipe', 'pipe'],
        })
        live.child = child
        let stderrTail = ''
        let stdoutBuf = ''
        const timer = setTimeout(
          () => {
            killChild(child)
            reject(new Error('导出超时（超过 1 小时），已终止'))
          },
          opts?.timeoutMs ?? 3_600_000,
        )
        timer.unref?.()
        child.stdout?.on('data', (chunk: Buffer) => {
          stdoutBuf += chunk.toString()
          const lines = stdoutBuf.split('\n')
          stdoutBuf = lines.pop() ?? ''
          for (const line of lines) {
            const stageMatch = line.match(/^stage (\w+)/)
            if (stageMatch && STAGE_LABELS[stageMatch[1]]) {
              live.record.stage = STAGE_LABELS[stageMatch[1]]
              live.record.progress = null
              touch()
              continue
            }
            const progressMatch = line.match(/^progress (\d+)/)
            if (progressMatch) {
              live.record.stage = 'rendering'
              live.record.progress = Math.min(100, Number(progressMatch[1]))
              touch()
            }
          }
        })
        child.stderr?.on('data', (chunk: Buffer) => {
          stderrTail = (stderrTail + chunk.toString()).slice(-2000)
        })
        child.on('error', (err) => {
          clearTimeout(timer)
          if (live.child === child) live.child = undefined
          reject(err)
        })
        child.on('close', (code, signal) => {
          clearTimeout(timer)
          if (live.child === child) live.child = undefined
          if (live.cancelled) return reject(new JobCancelledError())
          if (code === 0) return resolve()
          const tail = stderrTail.trim().split('\n').slice(-3).join(' ').slice(-400)
          reject(new Error(tail || `渲染进程异常退出（${signal ?? 'code ' + code}）`))
        })
      })
    },
  }
}

function killChild(child: ChildProcess) {
  if (!child.pid) return
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    try {
      child.kill('SIGTERM')
    } catch {
      // already gone
    }
  }
  const pid = child.pid
  setTimeout(() => {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      // already gone
    }
  }, 5000).unref?.()
}

/**
 * Queue a job's runner. Resolves when the job reaches a terminal state;
 * callers typically fire-and-forget inside Next's `after()`.
 */
export function startJob(
  id: string,
  runner: (ctx: JobContext) => Promise<Record<string, string> | void>,
): Promise<JobRecord> {
  const state = rt()
  const live = state.jobs.get(id)
  if (!live) return Promise.reject(new Error('导出任务不存在'))
  return new Promise<JobRecord>((resolve) => {
    const attempt = () => {
      if (live.cancelled) {
        void finish(live, 'cancelled').then(() => resolve(live.record))
        return
      }
      if (state.running >= maxConcurrent()) {
        state.queue.push(id)
        // Re-check when a slot frees; the finisher drains the queue.
        pendingRunners.set(id, attempt)
        return
      }
      state.running++
      void (async () => {
        live.record.state = 'working'
        live.record.updatedAt = new Date().toISOString()
        await persist(live.record).catch(() => {})
        try {
          const result = await runner(makeContext(live))
          if (live.cancelled) throw new JobCancelledError()
          if (result) live.record.result = result
          await finish(live, 'ready')
        } catch (err) {
          if (err instanceof JobCancelledError || live.cancelled) {
            await finish(live, 'cancelled')
          } else {
            live.record.error = (err instanceof Error ? err.message : '导出失败').slice(0, 500)
            await finish(live, 'failed')
          }
        } finally {
          state.running--
          drainQueue()
          resolve(live.record)
        }
      })()
    }
    attempt()
  })
}

const pendingRunners = new Map<string, () => void>()
function drainQueue() {
  const state = rt()
  while (state.running < maxConcurrent() && state.queue.length) {
    const id = state.queue.shift()!
    const attempt = pendingRunners.get(id)
    pendingRunners.delete(id)
    attempt?.()
  }
}

async function finish(live: LiveJob, state: 'ready' | 'failed' | 'cancelled') {
  live.record.state = state
  live.record.stage = state === 'ready' ? 'done' : live.record.stage
  live.record.progress = state === 'ready' ? 100 : live.record.progress
  live.record.finishedAt = new Date().toISOString()
  live.record.updatedAt = live.record.finishedAt
  if (live.persistTimer) {
    clearTimeout(live.persistTimer)
    live.persistTimer = undefined
  }
  await persist(live.record).catch(() => {})
}

/** Cancel a queued or working job. Returns the record, or null if unknown/terminal. */
export async function cancelJob(id: string): Promise<JobRecord | null> {
  await ensureInitialized()
  const state = rt()
  const live = state.jobs.get(id)
  if (!live || (live.record.state !== 'queued' && live.record.state !== 'working')) return null
  live.cancelled = true
  const queueIdx = state.queue.indexOf(id)
  if (queueIdx >= 0) state.queue.splice(queueIdx, 1)
  if (live.child) killChild(live.child)
  if (live.record.state === 'queued') {
    // Runner attempt may still be registered; it will see `cancelled` and
    // finish as cancelled. If it never started, finish here directly.
    const attempt = pendingRunners.get(id)
    if (attempt) {
      pendingRunners.delete(id)
      attempt()
    } else {
      await finish(live, 'cancelled')
    }
  }
  // Working jobs transition to cancelled when their runner unwinds (child
  // killed above, or next throwIfCancelled checkpoint for in-process work).
  return live.record
}
