import { editorAccess } from '@/lib/access'
import { projectSchema } from '@/lib/workspace/schema'
import { deleteProject, getProject, saveProject } from '@/lib/workspace/store'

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
  const saved = await saveProject(parsed.data)
  return Response.json({ project: saved }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function DELETE(_request: Request, { params }: Params) {
  await editorAccess()
  const { id } = await params
  await deleteProject(id)
  return Response.json({ ok: true })
}
