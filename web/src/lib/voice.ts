import 'server-only'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { voicePython, voiceScript } from './voice-runtime'

export async function voices() {
  if (process.platform !== 'darwin' || process.env.VERCEL) return []
  try {
    const { stdout } = await promisify(execFile)(voicePython, [voiceScript, 'voices'], {
      timeout: 10000,
    })
    const { items } = JSON.parse(stdout) as { items: { id: string; name: string }[] }
    return items.map(({ id, name }) => ({ id: 'qwen:' + id, name }))
  } catch {
    return []
  }
}
