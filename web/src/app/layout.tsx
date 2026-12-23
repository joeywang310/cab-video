import type { Metadata } from 'next'
import './globals.css'
export const metadata: Metadata = {
  title: 'CAB Video · 视频创作台',
  description: '选择创作工作流、画面风格和本地音色，制作视频。',
}
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" className="h-full">
      <body>{children}</body>
    </html>
  )
}
