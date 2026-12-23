import { bundle } from '@remotion/bundler'
import { renderMedia, selectComposition } from '@remotion/renderer'
import { copyFile, readFile, mkdir, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { demo, showSchema, check, sequence, keyFor } from '../src/lib/news/model.ts'
import { withCards } from '../src/lib/news/sample.ts'
import { synthesize } from '../src/lib/studio/speech.ts'
const dir = path.resolve(process.argv[2])
const media = path.join(dir, 'media')
await mkdir(media, { recursive: true })
const show =
  process.argv[3] === '--demo'
    ? await withCards(demo)
    : showSchema.parse(JSON.parse(await readFile(path.join(dir, 'show.json'), 'utf8')))
if (check(show)) throw Error(check(show))
await copyFile('public/coast.m4a', path.join(media, 'coast.m4a'))
const speech = {}
for (const [i, item] of show.items.entries()) {
  delete item.material
  delete item.url
  for (const [j, img] of item.images.entries()) {
    const file = i + '-' + j + '.jpg'
    await writeFile(path.join(media, file), Buffer.from(img.split(',')[1], 'base64'))
    item.images[j] = '/' + file
  }
}
const lines = sequence(show).parts.map((p) => p.text.trim())
if (show.voice !== 'off') {
  const texts = [...new Set(lines)]
  const audio = await synthesize(show, texts, dir)
  for (const [i, result] of audio.entries()) {
    const name = i + '.wav'
    await writeFile(path.join(media, name), result.wav)
    speech[keyFor(show, texts[i])] = { src: '/' + name, duration: result.duration }
  }
}
const serveUrl = await bundle({
  entryPoint: path.resolve('src/lib/news/root.tsx'),
  publicDir: media,
  outDir: path.join(dir, 'bundle'),
})
try {
  const opts = {
    serveUrl,
    inputProps: { show, speech },
    browserExecutable: process.env.CAB_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  }
  const composition = await selectComposition({ ...opts, id: 'Daily' })
  let last = -1
  await renderMedia({
    ...opts,
    composition,
    codec: 'h264',
    concurrency: 4,
    outputLocation: path.join(dir, 'episode.mp4'),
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
