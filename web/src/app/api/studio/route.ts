import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { z } from 'zod'
import { editorAccess } from '@/lib/access'
import { getObjectBytes } from '@/lib/storage/r2'
import { projectSchema, soundKey, type Sound } from '@/lib/studio/model'
import { synthesize } from '@/lib/studio/speech'

let rendering = false
export async function POST(request: Request) {
  const { supabase } = await editorAccess()
  if (process.platform !== 'darwin' || process.env.VERCEL) return new Response('请在本地 Mac 上操作', { status: 503 })
  if (!request.headers.get('content-type')?.startsWith('application/json')) return new Response(null, { status: 415 })
  const parsed = z
    .object({ action: z.enum(['speech', 'export']), project: projectSchema })
    .safeParse(await request.json().catch(() => null))
  if (!parsed.success) return new Response('请检查标题、分镜和文案', { status: 400 })
  const { action, project } = parsed.data
  if (action === 'export' && rendering) return new Response('已有视频正在导出，请稍后再试', { status: 409 })
  if (action === 'export') rendering = true
  let dir: string | undefined
  try {
    dir = await mkdtemp(path.join(tmpdir(), 'cab-studio-'))
    if (action === 'speech') {
      const sounds: Record<string, Sound> = {}
      const scenes = project.scenes.filter((s) => s.text && project.voice !== 'off')
      const audio = await synthesize(
        project,
        scenes.map((s) => s.text),
        dir,
      )
      scenes.forEach((scene, i) => {
        sounds[soundKey(project, scene)] = {
          duration: audio[i].duration,
          src: 'data:audio/wav;base64,' + audio[i].wav.toString('base64'),
        }
      })
      return Response.json(sounds)
    }
    const ids = [...new Set(project.scenes.map((s) => s.image).filter((id) => z.uuid().safeParse(id).success))]
    if (ids.length) {
      if (!supabase) return new Response('请使用 CAB 连接模式读取图库', { status: 400 })
      const { data } = await supabase
        .from('assets')
        .select('id,r2_key')
        .eq('type', 'image')
        .in('id', ids)
        .throwOnError()
      if (data.length !== ids.length) return new Response('部分图片已删除，请替换后再导出', { status: 400 })
      await mkdir(path.join(dir, 'media'))
      for (const row of data) {
        const source = await getObjectBytes(row.r2_key)
        await sharp(source, { limitInputPixels: 64_000_000 })
          .autoOrient()
          .resize(1920, 1920, { fit: 'inside', withoutEnlargement: true })
          .flatten({ background: 'white' })
          .jpeg({ quality: 94 })
          .toFile(path.join(dir, 'media', row.id + '.jpg'))
      }
    }
    await writeFile(path.join(dir, 'project.json'), JSON.stringify(project))
    await promisify(execFile)(process.execPath, ['--experimental-strip-types', 'scripts/render-studio.mjs', dir], {
      timeout: 3600000,
    })
    const mp4 = await readFile(path.join(dir, 'film.mp4'))
    return new Response(new Uint8Array(mp4), { headers: { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('Studio', error instanceof Error ? error.message.slice(0, 300) : 'failed')
    return new Response(
      action === 'speech' ? '配音失败，请检查系统语音' : '导出失败，请检查本地 Chrome、语音与素材连接',
      { status: 500 },
    )
  } finally {
    if (action === 'export') rendering = false
    if (dir) await rm(dir, { force: true, recursive: true })
  }
}
