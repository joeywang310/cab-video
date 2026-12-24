import { editorAccess } from '@/lib/access'
import { projectSchema } from '@/lib/workspace/schema'
import { deleteProject, getProject, RevisionConflictError, saveProject } from '@/lib/workspace/store'

type Params = { params: Promise<{ id: string }> }

export async function GET(_request: Request, { params }: Params) {
  await editorAccess()
  const { id } = await params
  const project = await getProject(id)
  if (!project) return Response.json({ error: '项目不存在' }, { status: 404 })
  return Response.json({ project }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function PUT(request: Request, { params }: Params) {
  await editorAccess()
  const { id } = await params
  const existing = await getProject(id)
  if (!existing) return Response.json({ error: '项目不存在' }, { status: 404 })

  const body = await request.json().catch(() => null)
  const parsed = projectSchema.safeParse({ ...body, id })
  if (!parsed.success) {
    return Response.json(
      { error: '项目数据校验失败', details: parsed.error.issues.slice(0, 5) },
      { status: 400 },
    )
  }
  // The client's snapshot carries the revision its edits were based on.
  // A mismatch means something newer landed meanwhile (another tab, export
  // write-back, voice synthesis): reject with 409 + the current project so
  // the client can merge server-only fields and retry without losing edits.
  const baseRevision = typeof body?.revision === 'number' ? body.revision : undefined
  try {
    const saved = await saveProject(parsed.data, { baseRevision })
    return Response.json({ project: saved }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    if (err instanceof RevisionConflictError) {
      return Response.json(
        { error: err.message, revision: err.current.revision, project: err.current },
        { status: 409, headers: { 'Cache-Control': 'no-store' } },
      )
    }
    throw err
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  await editorAccess()
  const { id } = await params
  await deleteProject(id)
  return Response.json({ ok: true })
}
