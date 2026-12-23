import { Suspense } from 'react'
import { requireSession } from '@/lib/auth'
import { formatTime } from '@/lib/format'
import { PasswordForm } from './password-form'

export default function AccountPage() {
  return (
    <div className="max-w-xl">
      <h1 className="mb-1 text-xl font-semibold">账号</h1>
      <p className="mb-6 text-sm text-neutral-500">这是系统唯一的登录账号，可以在这里改密码</p>
      <Suspense fallback={<p className="text-sm text-neutral-500">加载中…</p>}>
        <Content />
      </Suspense>
    </div>
  )
}

async function Content() {
  const { supabase, userId, username, mustChangePassword } = await requireSession()
  const { data } = await supabase.from('app_users').select('created_at').eq('id', userId).single()

  return (
    <div className="flex flex-col gap-6">
      {mustChangePassword && (
        <div className="card border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          这个账号还在用初始密码。初始密码写在公开的代码里，任何人都能登录，先改一个新密码才能继续使用
        </div>
      )}
      <div className="card p-4 sm:p-6 text-sm">
        <dl className="grid grid-cols-[80px_1fr] gap-y-2">
          <dt className="text-neutral-500">账号</dt>
          <dd className="font-mono">{username}</dd>
          {data?.created_at && (
            <>
              <dt className="text-neutral-500">创建于</dt>
              <dd>{formatTime(data.created_at)}</dd>
            </>
          )}
        </dl>
      </div>
      <div className="card p-4 sm:p-6">
        <h2 className="mb-4 text-sm font-medium">修改密码</h2>
        <PasswordForm />
      </div>
    </div>
  )
}
