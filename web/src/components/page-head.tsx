import { History, Plus } from 'lucide-react'
import Link from 'next/link'

export function PageHead({
  title,
  description,
  href,
  action,
}: {
  title: string
  description: string
  href: string
  action: string
}) {
  const history = href === '/generate/history'
  const Icon = history ? History : Plus
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        <p className="text-pretty">{description}</p>
      </div>
      <Link href={href} className={history ? 'btn' : 'btn-primary'}>
        <Icon size={16} aria-hidden />
        {action}
      </Link>
    </header>
  )
}

export function LoadingCards() {
  return (
    <div role="status" className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">
      <span className="sr-only">加载中…</span>
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="card overflow-hidden motion-safe:animate-pulse">
          <div className="aspect-[3/4] bg-neutral-200" />
          <div className="m-4 h-3 w-2/3 rounded-full bg-neutral-100" />
        </div>
      ))}
    </div>
  )
}
