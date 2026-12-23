'use client'

import { useActionState } from 'react'
import { changePassword, type PasswordState } from './actions'

export function PasswordForm() {
  const [state, formAction, pending] = useActionState<PasswordState, FormData>(changePassword, {})

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input name="current" type="password" required placeholder="当前密码" autoComplete="current-password" className="input" />
      <input name="next" type="password" required placeholder="新密码（至少 8 位）" autoComplete="new-password" className="input" />
      <input name="confirm" type="password" required placeholder="再输一次新密码" autoComplete="new-password" className="input" />
      <button className="btn-primary w-fit" disabled={pending}>
        {pending ? '保存中…' : '保存新密码'}
      </button>
      {state.message && (
        <p aria-live="polite" className={`text-sm ${state.ok ? 'text-green-700' : 'text-red-600'}`}>
          {state.message}
        </p>
      )}
    </form>
  )
}
