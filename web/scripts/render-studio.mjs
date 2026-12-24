import { bundle } from '@remotion/bundler'
import { renderMedia, selectComposition } from '@remotion/renderer'
import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { projectSchema, soundKey, demo } from '../src/lib/studio/model.ts'
import { synthesize } from '../src/lib/studio/speech.ts'

const dir = path.resolve(process.argv[2])
const assets = path.join(dir, 'media')
await mkdir(assets, { recursive: true })
const project =
  process.argv[3] === '--demo'
    ? demo
    : projectSchema.parse(JSON.parse(await readFile(path.join(dir, 'project.json'), 'utf8')))
if (project.music) {
  // Required when enabled: fail loudly instead of rendering without BGM.
  await copyFile('public/coast.m4a', path.join(assets, 'coast.m4a')).catch(() => {
    throw Error('背景音乐 public/coast.m4a 缺失（项目已开启音乐）')
  })
}
const inputProps = { project, images: {}, sounds: {} }
for (const [i, scene] of project.scenes.entries()) {
  if (scene.image.startsWith('data:')) {
    const name = 'local-' + i + '.jpg'
    const bytes = Buffer.from(scene.image.split(',')[1] ?? '', 'base64')
    if (!bytes.length) throw Error(`第 ${i + 1} 个场景的图片数据为空`)
    await writeFile(path.join(assets, name), bytes)
    scene.image = 'local-' + i
    inputProps.images[scene.image] = '/' + name
  } else if (scene.image.length === 36) {
    // Gallery image pre-staged into media/ by the export route; verify it is
    // really there instead of rendering a broken frame.
    const staged = await stat(path.join(assets, scene.image + '.jpg')).catch(() => null)
    if (!staged || staged.size === 0) {
      throw Error(`第 ${i + 1} 个场景的图库图片 ${scene.image}.jpg 未暂存或为空`)
    }
    inputProps.images[scene.image] = '/' + scene.image + '.jpg'
  }
}
const lines = project.scenes.map((s) => s.text.trim()).filter(Boolean)
if (project.voice !== 'off') {
  console.log('stage voicing')
  const texts = [...new Set(lines)]
  const audio = await synthesize(project, texts, dir)
  for (const [i, result] of audio.entries()) {
    if (!result.wav?.length || !(result.duration > 0)) {
      throw Error(`配音合成结果异常：「${texts[i].slice(0, 24)}」无有效音频`)
    }
    const name = i + '.wav'
    await writeFile(path.join(assets, name), result.wav)
    inputProps.sounds[soundKey(project, { text: texts[i] })] = { src: '/' + name, duration: result.duration }
  }
}
console.log('stage bundling')
const serveUrl = await bundle({ entryPoint: path.resolve('src/lib/studio/root.tsx'), publicDir: assets })
try {
  const options = {
    serveUrl,
    inputProps,
    browserExecutable: process.env.CAB_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  }
  const composition = await selectComposition({ ...options, id: 'Cab' })
  console.log('stage rendering')
  let last = -1
  await renderMedia({
    ...options,
    composition,
    codec: 'h264',
    concurrency: 3,
    outputLocation: path.join(dir, 'film.mp4'),
    onProgress: ({ progress }) => {
      const pct = Math.floor(progress * 100)
      if (pct !== last) {
        last = pct
        console.log('progress', pct)
      }
    },
  })
} finally {
  await rm(serveUrl, { recursive: true, force: true })
}
