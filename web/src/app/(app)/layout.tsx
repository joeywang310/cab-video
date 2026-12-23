import Link from 'next/link'
import { AudioLines, Clapperboard, Layers, Plug } from 'lucide-react'
import { ConfirmProvider } from '@/components/confirm'
import { Toaster } from '@/components/ui/sonner'
import { offline } from '@/lib/access'
import { signOut } from '@/app/login/actions'

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <header className="sticky top-0 z-30 border-b bg-white/90 backdrop-blur">
        <nav className="mx-auto flex max-w-[1540px] flex-wrap items-center gap-4 px-5 py-3.5 text-sm font-medium sm:gap-6 lg:px-8">
          <Link href="/" className="mr-auto flex items-center gap-2.5 text-lg font-extrabold tracking-tight">
            <span className="rounded-xl bg-[#0e1022] p-2 text-[#c4ff4d]">
              <Clapperboard size={20} />
            </span>
            <span>CAB Video</span>
            <span className="rounded-md bg-violet-50 px-1.5 py-0.5 text-[11px] font-bold text-primary">2.0</span>
          </Link>

          <Link href="/" className="flex items-center gap-1.5 text-neutral-700 hover:text-primary">
            <Layers size={16} />
            工作流与工程库
          </Link>

          <Link href="/connectors" className="flex items-center gap-1.5 text-neutral-700 hover:text-primary">
            <Plug size={16} />
            AI 连接器
          </Link>

          {process.env.VERCEL ? null : (
            // The route returns an HTML document, so navigation must load it in full.
            // eslint-disable-next-line @next/next/no-html-link-for-pages
            <a
              href="/voice/desk"
              className="flex items-center gap-2 rounded-full bg-violet-50 px-4 py-1.5 text-primary transition hover:bg-violet-100"
            >
              <AudioLines size={16} />
              音色工作台
            </a>
          )}

          {!offline && (
            <>
              <Link href="/account">账号</Link>
              <form action={signOut}>
                <button>退出</button>
              </form>
            </>
          )}
        </nav>
      </header>
      <main className="studio-main mx-auto max-w-[1540px] p-4 sm:p-6 lg:p-8">
        <ConfirmProvider>{children}</ConfirmProvider>
      </main>
      <Toaster richColors />
    </>
  )
}
