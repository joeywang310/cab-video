'use client'

import { useActionState } from 'react'
import { signIn, type LoginState } from './actions'

export function LoginForm() {
  const [state, formAction, pending] = useActionState<LoginState, FormData>(signIn, {})

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input
        name="username"
        autoComplete="username"
        autoCapitalize="none"
        required
        placeholder="账号"
        className="input"
        aria-label="账号"
      />
      <input
        name="password"
        type="password"
        autoComplete="current-password"
        required
        placeholder="密码"
        className="input"
        aria-label="密码"
      />
      <button disabled={pending} className="btn-primary">
        {pending ? '登录中…' : '登录'}
      </button>
      {state.message && (
        <p aria-live="polite" className="text-sm text-red-600">
          {state.message}
        </p>
      )}
    </form>
  )
}
