import { readFile, mkdir, writeFile, rm } from 'node:fs/promises'
import { bundleEntry, renderCompositionVideo, stageBgm } from './render-common.mjs'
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
if (show.music) await stageBgm(media, '节目')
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
const serveUrl = await bundleEntry({
  entryPoint: path.resolve('src/lib/news/root.tsx'),
  publicDir: media,
  outDir: path.join(dir, 'bundle'),
})
try {
  await renderCompositionVideo({
    serveUrl,
    compositionId: 'Daily',
    inputProps: { show, speech },
    concurrency: 4,
    outputLocation: path.join(dir, 'episode.mp4'),
  })
} finally {
  await rm(serveUrl, { recursive: true, force: true })
}
