import 'server-only'
import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'
import { voiceStudioRoot } from './studio/speech'

export async function voices() {
  if (process.platform !== 'darwin' || process.env.VERCEL) return []
  try {
    const { stdout } = await promisify(execFile)(path.join(voiceStudioRoot(), 'voice'), ['voices'], {
      timeout: 10000,
    })
    const { items } = JSON.parse(stdout) as { items: { id: string; name: string }[] }
    return items.map(({ id, name }) => ({ id: 'qwen:' + id, name }))
  } catch {
    return []
  }
}
