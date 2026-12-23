import { spawn } from 'node:child_process'
import { resolve } from 'node:path'

const cab = process.argv.includes('--cab')
if (cab) process.loadEnvFile(process.env.CAB_ENV_FILE || resolve('../cab/.env.local'))
const web = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-H', '127.0.0.1', '-p', '3100'], {
  cwd: 'web',
  stdio: 'inherit',
  env: { ...process.env, CAB_VIDEO_LOCAL: cab ? '0' : '1' },
})
process.on('SIGINT', () => web.kill('SIGINT'))
process.on('SIGTERM', () => web.kill('SIGTERM'))
web.on('exit', (code) => {
  process.exitCode = code ?? 0
})
