import { z } from 'zod'
import { editorAccess } from '@/lib/access'
import { voices } from '@/lib/voice'
import { createProject, listProjects } from '@/lib/workspace/store'
import { workflowIdSchema } from '@/lib/workspace/schema'

const createBody = z.object({
  workflow: workflowIdSchema,
  title: z.string().trim().max(80).optional(),
})

export async function GET() {
  await editorAccess()
  const [projects, speakers] = await Promise.all([listProjects(), voices()])
  return Response.json(
    {
      projects,
      speakers,
      local: process.platform === 'darwin' && !process.env.VERCEL,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

export async function POST(request: Request) {
  await editorAccess()
  const parsed = createBody.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return Response.json({ error: '参数错误：请选择有效的工作流模板' }, { status: 400 })
  }
  const speakers = await voices()
  const primaryVoice = parsed.data.workflow === 'linux-daily'
    ? speakers.find(s => s.id === 'qwen:yuzu')?.id ?? speakers[0]?.id ?? 'qwen:yuzu'
    : speakers[0]?.id ?? 'mac:Tingting'
  const secondaryVoice = speakers[1]?.id ?? speakers[0]?.id ?? 'mac:Meijia'
  const project = await createProject({
    workflow: parsed.data.workflow,
    title: parsed.data.title,
    primaryVoice,
    secondaryVoice,
  })
  return Response.json({ project }, { status: 201, headers: { 'Cache-Control': 'no-store' } })
}
