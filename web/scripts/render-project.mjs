import { bundle } from '@remotion/bundler'
import { renderMedia, renderStill, selectComposition } from '@remotion/renderer'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { projectSchema } from '../src/lib/workspace/schema.ts'

const projectDir = path.resolve(process.argv[2])
const exportId = process.argv[3] || `exp_${Date.now()}`
const aspectOverride = process.argv[4] // optional '9:16' | '16:9'

const rawProject = JSON.parse(await readFile(path.join(projectDir, 'project.json'), 'utf8'))
const project = projectSchema.parse({
  ...rawProject,
  ...(aspectOverride === '9:16' || aspectOverride === '16:9' ? { aspect: aspectOverride } : {}),
})

const stageDir = path.join(projectDir, '.render-stage-' + exportId)
const mediaDir = path.join(stageDir, 'media')
const exportsDir = path.join(projectDir, 'exports')
await mkdir(mediaDir, { recursive: true })
await mkdir(exportsDir, { recursive: true })
await mkdir(path.join(mediaDir, 'sfx'), { recursive: true })

// Stage BGM & SFX
await copyFile(path.resolve('public/coast.m4a'), path.join(mediaDir, 'coast.m4a')).catch(() => {})
const sfxNames = ['pop', 'ding', 'whoosh', 'type', 'glitch']
const sfxUrls = {}
for (const name of sfxNames) {
  const src = path.resolve(`public/sfx/${name}.wav`)
  const dst = path.join(mediaDir, 'sfx', `${name}.wav`)
  try {
    await copyFile(src, dst)
    sfxUrls[name] = `/sfx/${name}.wav`
  } catch {
    // ignore missing sfx
  }
}

// Stage project assets (images & screencast videos)
const assetUrls = {}
for (const asset of project.assets) {
  const src = path.join(projectDir, 'assets', asset.filename)
  const dst = path.join(mediaDir, 'asset-' + asset.filename)
  try {
    await copyFile(src, dst)
    assetUrls[asset.id] = '/asset-' + asset.filename
  } catch {
    // ignore missing asset file
  }
}

// Stage already-synthesized WAV files directly from project/voice (zero re-synthesis!)
const audioUrls = {}
for (const block of project.blocks) {
  if (!block.audio?.file) continue
  const src = path.join(projectDir, 'voice', block.audio.file)
  const dst = path.join(mediaDir, 'voice-' + block.audio.file)
  try {
    await copyFile(src, dst)
    audioUrls[block.id] = '/voice-' + block.audio.file
  } catch {
    // ignore missing audio file
  }
}

const inputProps = {
  project,
  assetUrls,
  audioUrls,
  bgmUrl: '/coast.m4a',
  sfxUrls,
}

console.log('stage bundling')
const serveUrl = await bundle({
  entryPoint: path.resolve('src/lib/remotion/root.tsx'),
  publicDir: mediaDir,
  outDir: path.join(stageDir, 'bundle'),
})

const browserExecutable = process.env.CAB_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const suffix = project.aspect === '9:16' ? 'vertical' : 'landscape'
const videoFile = `${exportId}-${suffix}.mp4`
const coverFile = `${exportId}-${suffix}-cover.png`

try {
  // 1. Render Cover PNG via Remotion renderStill
  console.log('stage cover')
  const coverComp = await selectComposition({
    serveUrl,
    id: 'StudioCover',
    inputProps: { project, assetUrls },
    browserExecutable,
  })
  await renderStill({
    serveUrl,
    composition: coverComp,
    inputProps: { project, assetUrls },
    browserExecutable,
    imageFormat: 'png',
    output: path.join(exportsDir, coverFile),
  })

  // 2. Render MP4 via Remotion renderMedia
  console.log('stage video')
  const movieComp = await selectComposition({
    serveUrl,
    id: 'StudioMovie',
    inputProps,
    browserExecutable,
  })

  let lastPct = -1
  await renderMedia({
    serveUrl,
    composition: movieComp,
    inputProps,
    browserExecutable,
    codec: 'h264',
    concurrency: 4,
    outputLocation: path.join(exportsDir, videoFile),
    onProgress: ({ progress }) => {
      const pct = Math.floor(progress * 100)
      if (pct !== lastPct) {
        lastPct = pct
        console.log('progress', pct)
      }
    },
  })

  await writeFile(
    path.join(exportsDir, `${exportId}.meta.json`),
    JSON.stringify({
      id: exportId,
      aspect: project.aspect,
      videoFile,
      coverFile,
      durationSec: movieComp.durationInFrames / movieComp.fps,
    }),
    'utf8',
  )
} finally {
  await rm(stageDir, { recursive: true, force: true }).catch(() => {})
}
