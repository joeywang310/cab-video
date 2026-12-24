import { bundle } from '@remotion/bundler'
import { renderMedia, selectComposition } from '@remotion/renderer'
import { copyFile, readFile, mkdir, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { demo, showSchema, check, sequence, keyFor } from '../src/lib/news/model.ts'
import { withCards } from '../src/lib/news/sample.ts'
import { synthesize } from '../src/lib/studio/speech.ts'
import { imageSizeFromBytes } from '../src/lib/shared/letterbox.ts'
const dir = path.resolve(process.argv[2])
const media = path.join(dir, 'media')
await mkdir(media, { recursive: true })
const show =
  process.argv[3] === '--demo'
    ? await withCards(demo)
    : showSchema.parse(JSON.parse(await readFile(path.join(dir, 'show.json'), 'utf8')))
if (check(show)) throw Error(check(show))
if (show.music) {
  // Required when enabled: fail loudly instead of rendering without BGM.
  await copyFile('public/coast.m4a', path.join(media, 'coast.m4a')).catch(() => {
    throw Error('背景音乐 public/coast.m4a 缺失（节目已开启音乐）')
  })
}
const speech = {}
for (const [i, item] of show.items.entries()) {
  delete item.material
  delete item.url
  item.imageSizes = []
  for (const [j, img] of item.images.entries()) {
    const file = i + '-' + j + '.jpg'
    const bytes = Buffer.from(img.split(',')[1] ?? '', 'base64')
    if (!bytes.length) throw Error(`第 ${i + 1} 条新闻的第 ${j + 1} 张配图数据为空`)
    // Natural size lets the movie map arrow pointers through the contain letterbox.
    item.imageSizes[j] = imageSizeFromBytes(bytes)
    await writeFile(path.join(media, file), bytes)
    item.images[j] = '/' + file
  }
}
const lines = sequence(show).parts.map((p) => p.text.trim())
if (show.voice !== 'off') {
  console.log('stage voicing')
  const texts = [...new Set(lines)]
  const audio = await synthesize(show, texts, dir)
  for (const [i, result] of audio.entries()) {
    if (!result.wav?.length || !(result.duration > 0)) {
      throw Error(`配音合成结果异常：「${texts[i].slice(0, 24)}」无有效音频`)
    }
    const name = i + '.wav'
    await writeFile(path.join(media, name), result.wav)
    speech[keyFor(show, texts[i])] = { src: '/' + name, duration: result.duration }
  }
}
console.log('stage bundling')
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
  console.log('stage rendering')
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
