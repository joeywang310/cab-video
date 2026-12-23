import { Suspense } from 'react'
import { editorAccess } from '@/lib/access'
import { listConnectors } from '@/lib/connectors/repo'
import { voices } from '@/lib/voice'
import { listProjects } from '@/lib/workspace/store'
import { WorkspaceHome } from '@/components/workspace/workspace-home'

export default function HomePage() {
  return (
    <Suspense fallback={<p className="text-sm text-neutral-500">正在加载视频工作台…</p>}>
      <HomeContent />
    </Suspense>
  )
}

async function HomeContent() {
  await editorAccess()
  const [projects, speakers, connectors] = await Promise.all([
    listProjects(),
    voices(),
    listConnectors().catch(() => []),
  ])
  return (
    <WorkspaceHome
      initialProjects={projects}
      speakers={speakers}
      connectorCount={connectors.filter((c) => c.enabled).length}
      local={process.platform === 'darwin' && !process.env.VERCEL}
    />
  )
}
