import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import { editorAccess } from '@/lib/access'
import { voices } from '@/lib/voice'
import { listAiProviders } from '@/lib/workspace/ai'
import { getProject } from '@/lib/workspace/store'
import { ProjectWorkbench } from '@/components/workspace/project-workbench'

export default function ProjectPage(props: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<p className="text-sm text-neutral-500">正在打开视频工作台…</p>}>
      <ProjectContent {...props} />
    </Suspense>
  )
}

async function ProjectContent({ params }: { params: Promise<{ id: string }> }) {
  await editorAccess()
  const { id } = await params
  const [project, speakers, textProviders, visionProviders] = await Promise.all([
    getProject(id),
    voices(),
    listAiProviders('text'),
    listAiProviders('vision'),
  ])
  if (!project) notFound()

  return (
    <ProjectWorkbench
      initialProject={project}
      speakers={speakers}
      initialProviders={textProviders}
      visionProviders={visionProviders}
      local={process.platform === 'darwin' && !process.env.VERCEL}
    />
  )
}
