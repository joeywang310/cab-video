import { Suspense } from 'react'
import Link from 'next/link'
import { offline } from '@/lib/access'
import { requireOwner } from '@/lib/auth'
export default function Page() {
  return (
    <div className="max-w-4xl">
      <h1>套图转视频</h1>
      <Suspense fallback="正在读取套图…">
        <Library />
      </Suspense>
    </div>
  )
}
async function Library() {
  if (offline)
    return (
      <div className="card mt-5 p-7">
        此工作流需要 CAB 的套图和 Muse 任务队列。请在项目根目录使用 <code>pnpm dev:cab</code> 启动连接模式，再登录 CAB
        账号。
      </div>
    )
  const { supabase } = await requireOwner()
  const { data } = await supabase
    .from('series_shoots')
    .select('id,title')
    .order('created_at', { ascending: false })
    .limit(100)
    .throwOnError()
  return (
    <div className="mt-6 space-y-3">
      {!data.length && '暂无套图'}
      {data.map((item) => (
        <div key={item.id} className="card flex flex-wrap items-center gap-2 p-4">
          <strong className="mr-auto">{item.title}</strong>
          <Link className="btn" href={'/studio?series=' + item.id}>
            图文成片
          </Link>
          <Link className="btn-primary" href={'/muse/' + item.id}>
            Muse 任务
          </Link>
        </div>
      ))}
    </div>
  )
}
