import 'server-only'
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { computeTimeline, projectSchema, type ProjectAsset, type ProjectSummary, type VideoProject } from './schema'
import { createNewProject } from './blueprints'
import type { WorkflowId } from './schema'

/**
 * Local file-backed workspace repository.
 * Each project lives in `<repo-root>/projects/<project-id>/` with:
 *   - project.json
 *   - assets/<file>
 *   - voice/<file>
 *   - exports/<file>
 */
export function projectsRoot() {
  return process.env.CAB_PROJECTS_DIR
    ? path.resolve(process.env.CAB_PROJECTS_DIR)
    : path.resolve(process.cwd(), '../projects')
}

const SAFE_ID = /^[a-z0-9][a-z0-9-_]{1,63}$/
const SAFE_FILE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,160}$/

export function assertProjectId(id: string) {
  if (!SAFE_ID.test(id)) throw new Error('无效的项目 ID')
  return id
}

export function assertSafeFilename(name: string) {
  if (!SAFE_FILE.test(name) || name.includes('..')) throw new Error('无效的文件名')
  return name
}

export function projectDir(id: string) {
  return path.join(projectsRoot(), assertProjectId(id))
}

export function projectFilePath(id: string, bucket: 'assets' | 'voice' | 'exports', filename: string) {
  return path.join(projectDir(id), bucket, assertSafeFilename(filename))
}

export async function ensureProjectDirs(id: string) {
  const dir = projectDir(id)
  await Promise.all([
    mkdir(path.join(dir, 'assets'), { recursive: true }),
    mkdir(path.join(dir, 'voice'), { recursive: true }),
    mkdir(path.join(dir, 'exports'), { recursive: true }),
  ])
  return dir
}

function summarize(project: VideoProject): ProjectSummary {
  const tl = computeTimeline(project)
  const voicedCount = project.blocks.filter((b) => Boolean(b.audio?.file)).length
  return {
    id: project.id,
    title: project.title,
    workflow: project.workflow,
    theme: project.theme,
    aspect: project.aspect,
    blockCount: project.blocks.length,
    assetCount: project.assets.length,
    voicedCount,
    exportCount: project.exports.length,
    estimatedSec: Math.round(tl.totalSec),
    updatedAt: project.updatedAt,
  }
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const root = projectsRoot()
  await mkdir(root, { recursive: true })
  const entries = await readdir(root, { withFileTypes: true })
  const items: ProjectSummary[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !SAFE_ID.test(entry.name)) continue
    try {
      const raw = await readFile(path.join(root, entry.name, 'project.json'), 'utf8')
      const parsed = projectSchema.safeParse(JSON.parse(raw))
      if (parsed.success) items.push(summarize(parsed.data))
    } catch {
      // Ignore malformed/incomplete directories
    }
  }
  return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export async function getProject(id: string): Promise<VideoProject | null> {
  try {
    const raw = await readFile(path.join(projectDir(id), 'project.json'), 'utf8')
    const parsed = projectSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** Thrown when a save's baseRevision no longer matches the on-disk revision. */
export class RevisionConflictError extends Error {
  readonly current: VideoProject
  constructor(current: VideoProject) {
    super(`项目已被更新（服务端 revision ${current.revision}），本地保存已拒绝以免覆盖较新内容`)
    this.name = 'RevisionConflictError'
    this.current = current
  }
}

// Per-project write lock: saves, export write-backs and asset mutations for
// the same project serialize instead of racing on project.json.
const projectLocks = new Map<string, Promise<unknown>>()
function withProjectLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = projectLocks.get(id) ?? Promise.resolve()
  const run = prev.then(fn, fn)
  projectLocks.set(
    id,
    run.catch(() => {}),
  )
  return run
}

/** True atomic write: unique tmp file in the same directory, fsync, rename over the target. */
async function writeProjectFile(dir: string, project: VideoProject) {
  const tmp = path.join(dir, `project.json.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`)
  const handle = await open(tmp, 'w')
  try {
    await handle.writeFile(JSON.stringify(project, null, 2), 'utf8')
    await handle.sync()
  } finally {
    await handle.close()
  }
  try {
    await rename(tmp, path.join(dir, 'project.json'))
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {})
    throw err
  }
}

async function saveProjectLocked(
  project: VideoProject,
  opts: { baseRevision?: number } = {},
): Promise<VideoProject> {
  const current = await getProject(project.id)
  if (opts.baseRevision !== undefined && current && current.revision !== opts.baseRevision) {
    throw new RevisionConflictError(current)
  }
  const validated = projectSchema.parse({
    ...project,
    revision: (current?.revision ?? project.revision ?? 0) + 1,
    updatedAt: new Date().toISOString(),
  })
  const dir = await ensureProjectDirs(validated.id)
  await writeProjectFile(dir, validated)
  return validated
}

/**
 * Save a full project snapshot. Pass `baseRevision` (the revision the caller
 * based its edits on) for optimistic concurrency: a mismatch throws
 * RevisionConflictError instead of silently overwriting newer content.
 * Server-side partial updates should prefer `updateProject`, which merges
 * against the latest on-disk state under the same lock.
 */
export async function saveProject(
  project: VideoProject,
  opts: { baseRevision?: number } = {},
): Promise<VideoProject> {
  return withProjectLock(project.id, () => saveProjectLocked(project, opts))
}

/**
 * Read-modify-write under the project lock. The mutator receives the latest
 * on-disk project and returns the next snapshot (or null to leave it
 * unchanged), so e.g. an export finishing only merges its `exports` entry
 * and can never clobber edits saved while it rendered.
 */
export async function updateProject(
  id: string,
  mutator: (current: VideoProject) => VideoProject | null,
): Promise<VideoProject | null> {
  return withProjectLock(id, async () => {
    const current = await getProject(id)
    if (!current) return null
    const next = mutator(current)
    if (!next) return current
    return saveProjectLocked({ ...next, id })
  })
}

export async function createProject(input: {
  workflow: WorkflowId
  title?: string
  primaryVoice?: string
  secondaryVoice?: string
}): Promise<VideoProject> {
  const datePart = new Date().toISOString().slice(0, 10)
  const rand = Math.random().toString(36).slice(2, 7)
  const id = `${input.workflow}-${datePart}-${rand}`
  const project = createNewProject({
    id,
    workflow: input.workflow,
    title: input.title,
    primaryVoice: input.primaryVoice,
    secondaryVoice: input.secondaryVoice,
  })
  return saveProject(project)
}

export async function deleteProject(id: string) {
  await rm(projectDir(id), { recursive: true, force: true })
}

export async function saveProjectAsset(
  projectId: string,
  file: { name: string; mimeType: string; bytes: Uint8Array; width?: number; height?: number; durationSec?: number },
): Promise<{ project: VideoProject; asset: ProjectAsset }> {
  const project = await getProject(projectId)
  if (!project) throw new Error('项目不存在')
  const isVideo = file.mimeType.startsWith('video/')
  const isImage = file.mimeType.startsWith('image/')
  if (!isVideo && !isImage) throw new Error('仅支持图片或 MP4/MOV/WebM 录屏文件')

  const extMap: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'video/mp4': 'mp4',
    'video/quicktime': 'mov',
    'video/webm': 'webm',
  }
  const ext = extMap[file.mimeType] || (isVideo ? 'mp4' : 'png')
  const assetId = `ast_${Math.random().toString(36).slice(2, 10)}`
  const filename = `${assetId}.${ext}`
  await ensureProjectDirs(projectId)
  await writeFile(projectFilePath(projectId, 'assets', filename), file.bytes)

  const asset: ProjectAsset = {
    id: assetId,
    name: file.name.slice(0, 160),
    kind: isVideo ? 'video' : 'image',
    mimeType: file.mimeType,
    filename,
    size: file.bytes.byteLength,
    width: file.width,
    height: file.height,
    durationSec: file.durationSec,
    summary: '',
    tags: [],
    createdAt: new Date().toISOString(),
  }

  const next = await updateProject(projectId, (current) => ({
    ...current,
    assets: [...current.assets, asset],
  }))
  if (!next) throw new Error('项目不存在')
  return { project: next, asset }
}

export async function removeProjectAsset(projectId: string, assetId: string): Promise<VideoProject> {
  const project = await getProject(projectId)
  if (!project) throw new Error('项目不存在')
  const target = project.assets.find((a) => a.id === assetId)
  if (target) {
    await rm(projectFilePath(projectId, 'assets', target.filename), { force: true }).catch(() => {})
  }
  const next = await updateProject(projectId, (current) => ({
    ...current,
    assets: current.assets.filter((a) => a.id !== assetId),
    forumTopics: current.forumTopics?.map(topic=>({...topic,shots:topic.shots.map(shot=>({
      ...shot,assetId:shot.assetId===assetId?'':shot.assetId,forumVisuals:shot.forumVisuals?.filter(v=>v.assetId!==assetId)
    }))})),
    blocks: current.blocks.map((b) => ({
      ...b,
      assetId: b.assetId === assetId ? '' : b.assetId,
      forumVisuals: b.forumVisuals?.filter(v => v.assetId !== assetId),
      secondaryAssetId: b.secondaryAssetId === assetId ? '' : b.secondaryAssetId,
    })),
    packaging: {
      ...current.packaging,
      coverAssetId: current.packaging.coverAssetId === assetId ? '' : current.packaging.coverAssetId,
    },
  }))
  if (!next) throw new Error('项目不存在')
  return next
}

export async function statProjectFile(projectId: string, bucket: 'assets' | 'voice' | 'exports', filename: string) {
  const fullPath = projectFilePath(projectId, bucket, filename)
  const info = await stat(fullPath)
  return { fullPath, size: info.size }
}
