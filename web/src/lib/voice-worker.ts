import 'server-only'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { Readable } from 'node:stream'
import { voiceStudioRoot } from './studio/speech'

type Reply = { id: number; status: number; mime: string; data?: string; file?: string }
const shared = globalThis as typeof globalThis & { cabVoice?: ReturnType<typeof start> }

function start() {
  const cwd = voiceStudioRoot()
  const { HOME, PATH, TMPDIR, LANG } = process.env
  const child = spawn('.venv/bin/python', ['cab_worker.py'], {
    cwd, env: { NODE_ENV: process.env.NODE_ENV, HOME, PATH, TMPDIR, LANG, PYTHONUTF8: '1' },
    stdio: ['pipe', 'inherit', 'inherit', 'pipe'],
  })
  const pending = new Map<number, (value: Reply | null) => void>()
  let sequence = 0
  function close() {
    if (shared.cabVoice === worker) delete shared.cabVoice
    for (const finish of pending.values()) finish(null)
    pending.clear()
  }
  function worker(payload: Record<string, string>): Promise<Reply | null> {
    if (pending.size >= 12) return Promise.resolve(null)
    const id = ++sequence
    return new Promise((finish) => {
      pending.set(id, finish)
      child.stdin!.write(JSON.stringify({ id, ...payload }) + '\n')
    })
  }
  child.once('error', close)
  child.once('exit', close)
  child.stdin!.on('error', close)
  const lines = createInterface({ input: child.stdio[3] as Readable })
  lines.on('line', (line) => {
    try {
      const result: Reply = JSON.parse(line)
      pending.get(result.id)?.(result)
      pending.delete(result.id)
    } catch {
      child.kill()
      close()
    }
  })
  return worker
}

export function voiceCommand(payload: Record<string, string>) {
  shared.cabVoice ??= start()
  return shared.cabVoice(payload)
}
