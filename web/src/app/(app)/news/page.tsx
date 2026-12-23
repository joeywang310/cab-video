import { Suspense } from 'react'
import { editorAccess, offline } from '@/lib/access'
import { voices } from '@/lib/voice'
import { connectorsFor, listConnectors } from '@/lib/connectors/repo'
import { demo } from '@/lib/news/model'
import { withCards } from '@/lib/news/sample'
import { Desk } from './desk'

export default function NewsPage(props: { searchParams: Promise<{ style?: string }> }) {
  return (
    <Suspense fallback={<p>正在打开资讯工作室…</p>}>
      <Content {...props} />
    </Suspense>
  )
}
async function Content({ searchParams }: { searchParams: Promise<{ style?: string }> }) {
  const { userId } = await editorAccess()
  const [initial, connectors] = await Promise.all([withCards(demo), offline ? [] : listConnectors()])
  if ((await searchParams).style === 'signal') initial.style = 'signal'
  const writers = connectorsFor(connectors, 'text').map(({ id, name }) => ({ id, name }))
  return (
    <Desk
      key={initial.style}
      speakers={await voices()}
      initial={initial}
      writers={writers}
      storageKey={'news:v1:' + userId}
      local={process.platform === 'darwin' && !process.env.VERCEL}
    />
  )
}
