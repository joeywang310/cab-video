import { bundle } from '@remotion/bundler'
import { renderMedia, renderStill, selectComposition } from '@remotion/renderer'
import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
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

// Integrity check (A5): anything the movie will reference must exist and be
// non-empty before bundling. Missing files used to be swallowed, producing a
// "ready" export with silent blocks / missing pictures.
const problems = []

async function stageFile(src, dst, problemLabel) {
  const fileStat = await stat(src).catch(() => null)
  if (!fileStat || fileStat.size === 0) {
    if (problemLabel) problems.push(problemLabel)
    return false
  }
  await copyFile(src, dst)
  return true
}

// Stage BGM (only required when enabled; otherwise don't reference it at all)
let bgmUrl = ''
if (project.voiceConfig.bgmEnabled) {
  if (
    await stageFile(
      path.resolve('public/coast.m4a'),
      path.join(mediaDir, 'coast.m4a'),
      '背景音乐 public/coast.m4a 缺失或为空（voiceConfig.bgmEnabled 已开启）',
    )
  ) {
    bgmUrl = '/coast.m4a'
  }
}

// Stage SFX (only the ones blocks actually use are required)
const sfxNames = ['pop', 'ding', 'whoosh', 'type', 'glitch']
const usedSfx = new Set(
  project.voiceConfig.sfxEnabled
    ? project.blocks.map((block) => block.sfx).filter((sfx) => sfx && sfx !== 'none')
    : [],
)
const sfxUrls = {}
for (const name of sfxNames) {
  const src = path.resolve(`public/sfx/${name}.wav`)
  const dst = path.join(mediaDir, 'sfx', `${name}.wav`)
  const required = usedSfx.has(name)
  const users = project.blocks
    .map((block, i) => (block.sfx === name ? `第 ${i + 1} 块(${block.id})` : null))
    .filter(Boolean)
    .join('、')
  if (await stageFile(src, dst, required ? `音效 public/sfx/${name}.wav 缺失或为空（${users} 在用）` : null)) {
    sfxUrls[name] = `/sfx/${name}.wav`
  }
}

// Stage project assets (images & screencast videos). Assets referenced by a
// block or the cover are required; unreferenced ones only warn.
const referencedAssetIds = new Set(
  [
    ...project.blocks.flatMap((block) => [block.assetId, block.secondaryAssetId]),
    project.packaging.coverAssetId,
  ].filter(Boolean),
)
const assetUrls = {}
for (const asset of project.assets) {
  const src = path.join(projectDir, 'assets', asset.filename)
  const dst = path.join(mediaDir, 'asset-' + asset.filename)
  const users = project.blocks
    .map((block, i) =>
      block.assetId === asset.id || block.secondaryAssetId === asset.id ? `第 ${i + 1} 块(${block.id})` : null,
    )
    .filter(Boolean)
  if (project.packaging.coverAssetId === asset.id) users.push('封面')
  const required = referencedAssetIds.has(asset.id)
  const staged = await stageFile(
    src,
    dst,
    required ? `素材 ${asset.name}(${asset.id}) 文件 assets/${asset.filename} 缺失或为空（${users.join('、')} 在用）` : null,
  )
  if (staged) {
    assetUrls[asset.id] = '/asset-' + asset.filename
  } else if (!required) {
    console.warn(`warn 未引用的素材 ${asset.name}(${asset.id}) 文件缺失，已跳过`)
  }
}
// Blocks pointing at an asset id that doesn't exist in the project at all.
for (const [i, block] of project.blocks.entries()) {
  for (const assetId of [block.assetId, block.secondaryAssetId].filter(Boolean)) {
    if (!project.assets.some((asset) => asset.id === assetId)) {
      problems.push(`第 ${i + 1} 块(${block.id}) 引用的素材 ${assetId} 不存在于项目素材库`)
    }
  }
}

// Stage already-synthesized WAV files directly from project/voice (zero re-synthesis!)
const audioUrls = {}
for (const [i, block] of project.blocks.entries()) {
  if (!block.audio?.file) continue
  const src = path.join(projectDir, 'voice', block.audio.file)
  const dst = path.join(mediaDir, 'voice-' + block.audio.file)
  if (
    await stageFile(
      src,
      dst,
      `第 ${i + 1} 块(${block.id}) 的配音文件 voice/${block.audio.file} 缺失或为空，请重新合成该块配音`,
    )
  ) {
    audioUrls[block.id] = '/voice-' + block.audio.file
  }
}

if (problems.length) {
  await rm(stageDir, { recursive: true, force: true }).catch(() => {})
  throw new Error(`导出完整性校验失败，共 ${problems.length} 处：\n- ${problems.join('\n- ')}`)
}

const inputProps = {
  project,
  assetUrls,
  audioUrls,
  bgmUrl,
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
