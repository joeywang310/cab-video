import { z } from 'zod'
import { editorAccess } from '@/lib/access'
import { getProject, saveProjectAsset } from '@/lib/workspace/store'
import { captureForum } from '@/lib/workspace/forum-capture'
import { generateAiText, extractJsonObject } from '@/lib/workspace/ai'
import { forumSelectionPrompt } from '@/lib/workspace/forum-selection'
import { imageSize } from 'image-size'

const schema = z.object({ urls: z.array(z.string().max(1000)).max(5), interactive: z.boolean() })
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await editorAccess()
  const { id } = await params
  const project = await getProject(id)
  if (project?.workflow !== 'linux-daily' || process.env.VERCEL)
    return Response.json({ error: '仅限本机热帖项目' }, { status: 400 })
  const input = schema.safeParse(await request.json().catch(() => null))
  if (!input.success) return Response.json({ error: '一次最多采集 5 个帖子链接' }, { status: 400 })
  try {
    const { topics, errors } = await captureForum(input.data.urls, input.data.interactive, async (user) =>
      extractJsonObject(await generateAiText({ system: forumSelectionPrompt, user, maxTokens: 1200 })),
    )
    const drafts = []
    for (const { url, title, shots, selectionReason } of topics) {
      const items = []
      for (const { bytes, pictures, ...shot } of shots) {
        const { width, height } = imageSize(bytes)
        const { asset } = await saveProjectAsset(id, {
          name: url.split('/').pop() + '-' + shot.floor + '.jpg',
          bytes,
          mimeType: 'image/jpeg',
          width,
          height,
        })
        const forumVisuals = []
        for (const picture of pictures) {
          const dims = imageSize(picture.bytes)
          const saved = await saveProjectAsset(id, {
            name: asset.id + '-figure-' + (forumVisuals.length + 1) + '.jpg',
            mimeType: 'image/jpeg',
            bytes: picture.bytes,
            width: dims.width,
            height: dims.height,
          })
          forumVisuals.push({ assetId: saved.asset.id, label: picture.label })
        }
        items.push({ ...shot, assetId: asset.id, forumVisuals })
      }
      drafts.push({ url, title, shots: items, selectionReason })
    }
    return Response.json({ project: await getProject(id), topics: drafts, errors })
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message.slice(0, 360) : '采集失败' }, { status: 400 })
  }
}
