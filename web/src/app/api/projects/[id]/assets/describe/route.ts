import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { editorAccess } from '@/lib/access'
import { describeImageWithAi, extractJsonObject } from '@/lib/workspace/ai'
import { assetAnalysisSchema, type AssetAnalysis } from '@/lib/workspace/schema'
import { getProject, projectFilePath, updateProject } from '@/lib/workspace/store'

type Params = { params: Promise<{ id: string }> }

const bodySchema = z.object({
  assetId: z.string().min(1),
  providerId: z.string().optional(),
})

const vlmResponseSchema = z.object({
  summary: z.string().max(240),
  contentType: assetAnalysisSchema.shape.contentType.optional(),
  mobileReadable: assetAnalysisSchema.shape.mobileReadable.optional(),
  recommendedMotion: assetAnalysisSchema.shape.recommendedMotion.optional(),
  hotspots: assetAnalysisSchema.shape.hotspots.optional(),
})

export async function POST(request: Request, { params }: Params) {
  await editorAccess()
  const { id } = await params
  const project = await getProject(id)
  if (!project) return Response.json({ error: '项目不存在' }, { status: 404 })

  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: '参数无效' }, { status: 400 })

  const asset = project.assets.find((a) => a.id === parsed.data.assetId)
  if (!asset) return Response.json({ error: '素材不存在' }, { status: 404 })
  if (asset.kind !== 'image') return Response.json({ error: '仅支持对图片截图进行 AI 识图' }, { status: 400 })

  try {
    const filePath = projectFilePath(id, 'assets', asset.filename)
    const buf = await readFile(filePath)
    const mime = asset.mimeType.startsWith('image/') ? asset.mimeType : 'image/png'
    const dataUrl = `data:${mime};base64,${buf.toString('base64')}`
    const raw = await describeImageWithAi({
      providerId: parsed.data.providerId,
      imageDataUrl: dataUrl,
      system:
        '你是短视频视觉导演的素材体检助手。你只返回严格合法的单个 JSON 对象，不要输出 Markdown 转义符或额外解释。',
      instruction: `请分析这张图片并返回严格 JSON（不要输出多余文字）：
{
  "summary": "45字以内中文，概括画面主题、关键数字和适合配什么口播",
  "contentType": "architecture | ui-screenshot | chart-table | code-terminal | photo-demo | other",
  "mobileReadable": "high | medium | low（判断在手机小图里文字是否依然清晰可读；密集英文小字或宽海报填 low）",
  "recommendedMotion": "none | zoom-in | focus-zoom（绝大多数架构图、总览海报、图表都应填 none 保持全景清晰；只有软件设置界面里某个极小按钮/开关必须放大才填 focus-zoom）",
  "hotspots": [
    { "label": "局部区域中文名（如左上角Clone区/核心模块/关键数字）", "x": 0到100水平百分比, "y": 0到100垂直百分比, "radius": 14到28 }
  ]
}
注意：hotspots 最多给 3 个最值得在讲解时聚焦的区域，坐标必须是你真实看到的像素位置。`,
    })

    let summary = ''
    let analysis: AssetAnalysis | undefined
    try {
      const structured = vlmResponseSchema.parse(extractJsonObject(raw))
      summary = structured.summary.replace(/\s+/g, ' ').trim().slice(0, 200)
      analysis = assetAnalysisSchema.parse({
        contentType: structured.contentType,
        mobileReadable: structured.mobileReadable,
        recommendedMotion: structured.recommendedMotion,
        hotspots: structured.hotspots ?? [],
      })
    } catch {
      // Fallback gracefully if a non-JSON vision model replied in plain text
      summary = raw.replace(/\s+/g, ' ').trim().slice(0, 200)
    }

    const updated = await updateProject(id, (current) => ({
      ...current,
      assets: current.assets.map((a) => (a.id === asset.id ? { ...a, summary, ...(analysis ? { analysis } : {}) } : a)),
    }))
    if (!updated) return Response.json({ error: '项目不存在' }, { status: 404 })
    return Response.json({ project: updated, summary, analysis })
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'AI 识图失败，请检查识图连接器配置' },
      { status: 500 },
    )
  }
}
