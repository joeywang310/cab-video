import 'server-only'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { requireOwner } from './auth'

export const offline = process.env.CAB_VIDEO_LOCAL === '1' && !process.env.VERCEL
export async function editorAccess() {
  if (!offline) return requireOwner()
  const h = await headers()
  const host = h.get('host')
  if (
    !host ||
    !['127.0.0.1:3100', 'localhost:3100'].includes(host) ||
    (h.get('origin') && h.get('origin') !== 'http://' + host)
  )
    notFound()
  return { userId: 'offline', supabase: null }
}
