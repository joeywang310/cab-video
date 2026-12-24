import { z } from 'zod'
import { editorAccess } from '@/lib/access'
import { getProject, updateProject } from '@/lib/workspace/store'
import { synthesizeProjectBlocks } from '@/lib/workspace/tts'

type Params = { params: Promise<{ id: string }> }

const bodySchema = z.object({
  blockIds: z.array(z.string().min(1)).optional(),
  force: z.boolean().optional(),
})

export async function POST(request: Request, { params }: Params) {
  await editorAccess()
  const { id } = await params
  const project = await getProject(id)
  if (!project) return Response.json({ error: '项目不存在' }, { status: 404 })

  const parsed = bodySchema.safeParse(await request.json().catch(() => ({})))
  if (!parsed.success) return Response.json({ error: '配音请求参数无效' }, { status: 400 })

  try {
    const { updatedBlocks, synthesized, reused } = await synthesizeProjectBlocks(project, parsed.data.blockIds, {
      force: parsed.data.force,
    })

    // Merge audio onto the latest on-disk blocks so edits saved during
    // synthesis are not clobbered by this write-back.
    const next = await updateProject(id, (current) => ({
      ...current,
      blocks: current.blocks.map((block) =>
        updatedBlocks[block.id] ? { ...block, audio: updatedBlocks[block.id] } : block,
      ),
    }))
    if (!next) return Response.json({ error: '项目不存在' }, { status: 404 })

    return Response.json(
      { project: next, synthesized, reused },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : '配音合成失败，请检查 Voice Studio 环境' },
      { status: 500 },
    )
  }
}
