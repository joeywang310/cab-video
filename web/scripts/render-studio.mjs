import { bundle } from '@remotion/bundler'
import { renderMedia, selectComposition } from '@remotion/renderer'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { projectSchema, soundKey, demo } from '../src/lib/studio/model.ts'
import { synthesize } from '../src/lib/studio/speech.ts'

const dir = path.resolve(process.argv[2])
const assets = path.join(dir, 'media')
await mkdir(assets, { recursive: true })
await copyFile('public/coast.m4a', path.join(assets, 'coast.m4a'))
const project =
  process.argv[3] === '--demo'
    ? demo
    : projectSchema.parse(JSON.parse(await readFile(path.join(dir, 'project.json'), 'utf8')))
const inputProps = { project, images: {}, sounds: {} }
for (const [i, scene] of project.scenes.entries()) {
  if (scene.image.startsWith('data:')) {
    const name = 'local-' + i + '.jpg'
    await writeFile(path.join(assets, name), Buffer.from(scene.image.split(',')[1], 'base64'))
    scene.image = 'local-' + i
    inputProps.images[scene.image] = '/' + name
  } else if (scene.image.length === 36) inputProps.images[scene.image] = '/' + scene.image + '.jpg'
}
const lines = project.scenes.map((s) => s.text.trim()).filter(Boolean)
if (project.voice !== 'off') {
  const texts = [...new Set(lines)]
  const audio = await synthesize(project, texts, dir)
  for (const [i, result] of audio.entries()) {
    const name = i + '.wav'
    await writeFile(path.join(assets, name), result.wav)
    inputProps.sounds[soundKey(project, { text: texts[i] })] = { src: '/' + name, duration: result.duration }
  }
}
const serveUrl = await bundle({ entryPoint: path.resolve('src/lib/studio/root.tsx'), publicDir: assets })
try {
  const options = {
    serveUrl,
    inputProps,
    browserExecutable: process.env.CAB_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  }
  const composition = await selectComposition({ ...options, id: 'Cab' })
  await renderMedia({
    ...options,
    composition,
    codec: 'h264',
    concurrency: 3,
    outputLocation: path.join(dir, 'film.mp4'),
  })
} finally {
  await rm(serveUrl, { recursive: true, force: true })
}
