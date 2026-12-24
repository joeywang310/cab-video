/**
 * Shared Remotion render plumbing for the three export scripts
 * (render-project / render-news / render-studio). Each script keeps its own
 * asset staging and integrity checks; bundling, composition selection, the
 * progress protocol (`stage <name>` / `progress <pct>` lines parsed by
 * lib/jobs) and Chrome resolution live here so they cannot drift.
 */
import { bundle } from '@remotion/bundler'
import { renderMedia, selectComposition } from '@remotion/renderer'
import { copyFile } from 'node:fs/promises'
import path from 'node:path'

export function chromeExecutable() {
  return process.env.CAB_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
}

/**
 * Stage the shared BGM track. Required when the project enables music:
 * fail loudly instead of rendering a silent-background movie.
 */
export async function stageBgm(mediaDir, ownerLabel = '项目') {
  await copyFile('public/coast.m4a', path.join(mediaDir, 'coast.m4a')).catch(() => {
    throw Error(`背景音乐 public/coast.m4a 缺失（${ownerLabel}已开启音乐）`)
  })
}

/** Bundle a Remotion entry point; logs the `bundling` stage for lib/jobs. */
export async function bundleEntry({ entryPoint, publicDir, outDir }) {
  console.log('stage bundling')
  return bundle({ entryPoint, publicDir, ...(outDir ? { outDir } : {}) })
}

/**
 * Select a composition and render it to MP4, reporting integer progress.
 * `stageLabel` is the stage line printed before rendering (`rendering`, or
 * `video` for the workspace pipeline whose cover renders first).
 */
export async function renderCompositionVideo({
  serveUrl,
  compositionId,
  inputProps,
  outputLocation,
  concurrency,
  stageLabel = 'rendering',
}) {
  const browserExecutable = chromeExecutable()
  const composition = await selectComposition({
    serveUrl,
    id: compositionId,
    inputProps,
    browserExecutable,
  })
  console.log('stage', stageLabel)
  let last = -1
  await renderMedia({
    serveUrl,
    composition,
    inputProps,
    browserExecutable,
    codec: 'h264',
    concurrency,
    outputLocation,
    onProgress: ({ progress }) => {
      const pct = Math.floor(progress * 100)
      if (pct !== last) {
        last = pct
        console.log('progress', pct)
      }
    },
  })
  return composition
}
