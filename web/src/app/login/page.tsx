import { Brand } from '@/components/brand'
import { LoginForm } from './login-form'

export default function LoginPage() {
  return (
    <main className="login-canvas grid min-h-dvh place-items-center p-5">
      <section className="card w-full max-w-sm p-7 sm:p-9">
        <Brand />
        <h1 className="mt-9 mb-5 text-xl font-semibold">登录</h1>
        <LoginForm />
      </section>
    </main>
  )
}
