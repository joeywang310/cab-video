import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import path from 'node:path'
const run = promisify(execFile)
type Settings = { voice: string; rate: number }

async function mac({ voice, rate }: Settings, text: string, file: string) {
  if (!['Tingting', 'Meijia'].includes(voice)) throw Error('音色不可用')
  await run(
    '/usr/bin/say',
    [
      '-v',
      voice,
      '-r',
      String(rate),
      '-o',
      file,
      '--file-format=WAVE',
      '--data-format=LEI16@22050',
      '--',
      text.replace(/[\[\]]/g, ''),
    ],
    { timeout: 15000 },
  )
  const wav = await readFile(file)
  const data = wav.indexOf('data')
  if (data < 0 || !wav.readUInt32LE(data + 4)) throw Error('语音为空')
  return { wav, duration: wav.readUInt32LE(data + 4) / 44100 }
}

// 一次提交一批台词，只加载一次模型。时长使用工作台导出清单中的实际值。
export async function synthesize(settings: Settings, texts: string[], dir: string) {
  if (!texts.length) return []
  const tmp = await mkdtemp(path.join(dir, 'speech-'))
  try {
    if (!settings.voice.startsWith('qwen:')) {
      const audio = []
      for (const text of texts) audio.push(await mac(settings, text, path.join(tmp, 'voice.wav')))
      return audio
    }
    const voice = settings.voice.slice(5)
    if (!/^[\w-]{1,96}$/.test(voice)) throw Error('无效人物')
    const root = path.resolve('../voice-studio')
    const input = path.join(tmp, 'lines.json'),
      out = path.join(tmp, 'output')
    const tempo = Math.max(0.8, Math.min(1.2, settings.rate / 180))
    await writeFile(input, JSON.stringify(texts.map((text, i) => ({ id: 'line' + i, text, voice, tempo, seed: 42 }))))
    await run(path.join(root, 'voice'), ['batch', input, '--out', out], {
      cwd: root,
      timeout: 2700000,
      maxBuffer: 8 * 1024 * 1024,
    })
    const manifest = JSON.parse(await readFile(path.join(out, 'manifest.json'), 'utf8'))
    return await Promise.all(
      texts.map(async (_, i) => {
        const duration = manifest[i]?.duration
        if (!(duration > 0) || manifest[i].id !== 'line' + i) throw Error('配音清单异常')
        return { wav: await readFile(path.join(out, voice, 'line' + i + '.wav')), duration: Number(duration) }
      }),
    )
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}
