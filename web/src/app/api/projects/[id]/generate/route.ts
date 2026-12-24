import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { z } from 'zod'
import { editorAccess } from '@/lib/access'
import { extractJsonObject, generateAiMultimodal, generateAiText, looksTruncatedJson } from '@/lib/workspace/ai'
import { WORKFLOWS } from '@/lib/workspace/blueprints'
import { buildMotionManualPrompt, sanitizeChoreographyBlocks } from '@/lib/workspace/motion-registry'
import { reconcileSpokenText } from '@/lib/workspace/pronunciation'
import {
  annotationStyleSchema,
  benchmarkRowSchema,
  blockSchema,
  blockTypeSchema,
  cameraMotionSchema,
  checklistItemSchema,
  createBlock,
  mediaFitSchema,
  packagingSchema,
  pipelineStepSchema,
  sfxTypeSchema,
  statItemSchema,
  voiceMoodSchema,
  type ProjectAsset,
  type VoiceMood,
} from '@/lib/workspace/schema'
import { getProject, projectFilePath, updateProject } from '@/lib/workspace/store'

type Params = { params: Promise<{ id: string }> }

/**
 * Downscale project image assets to compact JPEGs (~1024px wide) so the multimodal director
 * can visually inspect every uploaded screenshot/diagram directly without bloating payload size.
 */
async function loadAssetImagesForDirector(
  projectId: string,
  assets: ProjectAsset[],
): Promise<Array<{ label: string; dataUrl: string }>> {
  const imageAssets = assets.filter((a) => a.kind === 'image').slice(0, 6)
  const results: Array<{ label: string; dataUrl: string }> = []
  for (const asset of imageAssets) {
    try {
      const buf = await readFile(projectFilePath(projectId, 'assets', asset.filename))
      const resized = await sharp(buf)
        .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 82 })
        .toBuffer()
      const ratio = asset.width && asset.height ? `${asset.width}x${asset.height} (宽高比 ${(asset.width / asset.height).toFixed(2)})` : ''
      results.push({
        label: `assetId="${asset.id}" | 文件名=${asset.name} ${ratio} | 已有描述=${asset.summary || '无'}`,
        dataUrl: `data:image/jpeg;base64,${resized.toString('base64')}`,
      })
    } catch {
      // skip unreadable asset
    }
  }
  return results
}

/**
 * Pause defaults by mood. Tempo/mood are NOT differentiated per block by
 * default (A1): narration uses the project defaults so adjacent blocks don't
 * jump in tone/speed; a block only deviates when explicitly marked
 * `voiceOverride: true`.
 */
const MOOD_PAUSE_DEFAULTS: Record<VoiceMood, number> = {
  spark: 170,
  natural: 220,
  wonder: 260,
  hush: 280,
  tender: 340,
}

const previewSchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  blocks: z.array(blockSchema).min(1).max(40),
  packaging: packagingSchema.optional(),
})

const requestSchema = z.object({
  mode: z.enum(['full', 'rewrite-block', 'packaging', 'choreograph', 'apply-preview']).default('full'),
  providerId: z.string().optional(),
  visionProviderId: z.string().optional(),
  blockId: z.string().optional(),
  instruction: z.string().max(400).optional(),
  preview: previewSchema.optional(),
})

const aiBlockSchema = z.object({
  id: z.string().max(64).optional(),
  type: blockTypeSchema,
  kicker: z.string().max(36).optional(),
  headline: z.string().max(60).optional(),
  emphasis: z.string().max(32).optional(),
  note: z.string().max(160).optional(),
  text: z.string().trim().min(1).max(240),
  spokenText: z.string().max(240).optional(),
  speakerSide: z.enum(['left', 'right']).optional(),
  mood: voiceMoodSchema.optional(),
  strength: z.number().min(0).max(2).optional(),
  tempo: z.number().min(0.8).max(1.2).optional(),
  voiceOverride: z.boolean().optional(),
  pauseMs: z.number().int().min(0).max(2500).optional(),
  assetId: z.string().optional(),
  focusX: z.number().min(0).max(100).optional(),
  focusY: z.number().min(0).max(100).optional(),
  focusRadius: z.number().min(8).max(45).optional(),
  focusWidth: z.number().min(8).max(96).optional(),
  focusHeight: z.number().min(8).max(96).optional(),
  showPointer: z.boolean().optional(),
  annotationStyle: annotationStyleSchema.optional(),
  calloutLabel: z.string().max(32).optional(),
  cameraMotion: cameraMotionSchema.optional(),
  focusZoom: z.number().min(1).max(2.4).optional(),
  mediaFit: mediaFitSchema.optional(),
  motionReason: z.string().max(200).optional(),
  codeTitle: z.string().max(60).optional(),
  code: z.string().max(2000).optional(),
  highlightLines: z.array(z.number().int().min(1).max(60)).max(12).optional(),
  beforeLabel: z.string().max(24).optional(),
  beforeText: z.string().max(160).optional(),
  afterLabel: z.string().max(24).optional(),
  afterText: z.string().max(160).optional(),
  benchmarkUnit: z.string().max(16).optional(),
  benchmarks: z.array(benchmarkRowSchema).max(6).optional(),
  stats: z.array(statItemSchema).max(4).optional(),
  steps: z.array(pipelineStepSchema).max(5).optional(),
  checklist: z.array(checklistItemSchema).max(5).optional(),
  sfx: sfxTypeSchema.optional(),
})

/** Single-block rewrite asks for an incremental patch, not a full 30-field block. */
const aiBlockPatchSchema = aiBlockSchema
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, { message: 'patch 不能为空，至少返回一个要修改的字段' })

const choreographBlockSchema = z.object({
  id: z.string().min(1).max(64),
  type: blockTypeSchema,
  kicker: z.string().max(36).optional(),
  headline: z.string().max(60).optional(),
  emphasis: z.string().max(32).optional(),
  note: z.string().max(160).optional(),
  assetId: z.string().optional(),
  focusX: z.number().min(0).max(100).optional(),
  focusY: z.number().min(0).max(100).optional(),
  focusRadius: z.number().min(8).max(45).optional(),
  focusWidth: z.number().min(8).max(96).optional(),
  focusHeight: z.number().min(8).max(96).optional(),
  showPointer: z.boolean().optional(),
  annotationStyle: annotationStyleSchema.optional(),
  calloutLabel: z.string().max(32).optional(),
  cameraMotion: cameraMotionSchema.optional(),
  focusZoom: z.number().min(1).max(2.4).optional(),
  mediaFit: mediaFitSchema.optional(),
  motionReason: z.string().max(200).optional(),
  codeTitle: z.string().max(60).optional(),
  code: z.string().max(2000).optional(),
  highlightLines: z.array(z.number().int().min(1).max(60)).max(12).optional(),
  beforeLabel: z.string().max(24).optional(),
  beforeText: z.string().max(160).optional(),
  afterLabel: z.string().max(24).optional(),
  afterText: z.string().max(160).optional(),
  benchmarkUnit: z.string().max(16).optional(),
  benchmarks: z.array(benchmarkRowSchema).max(6).optional(),
  stats: z.array(statItemSchema).max(4).optional(),
  steps: z.array(pipelineStepSchema).max(5).optional(),
  checklist: z.array(checklistItemSchema).max(5).optional(),
  sfx: sfxTypeSchema.optional(),
})

const choreographSchema = z.object({
  blocks: z.array(choreographBlockSchema).min(1).max(40),
})

const fullScriptSchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  blocks: z.array(aiBlockSchema).min(2).max(14),
  packaging: z
    .object({
      coverTitle: z.string().max(48).optional(),
      coverSubtitle: z.string().max(64).optional(),
      coverBadge: z.string().max(24).optional(),
      titleOptions: z.array(z.string().max(80)).max(6).optional(),
      hashtags: z.array(z.string().max(32)).max(12).optional(),
      description: z.string().max(1000).optional(),
    })
    .optional(),
})

/**
 * Parse + zod-validate model JSON with one automatic repair round (B4):
 * local repair first (fences/prose/trailing commas/control chars via
 * extractJsonObject), then — only if that still fails — the validation
 * errors are fed back to the model once to return corrected JSON.
 * Truncation (maxTokens) is called out explicitly in both the repair
 * prompt and the final error so it doesn't read as a generic parse failure.
 */
async function parseAiJsonWithRepair<T>(
  raw: string,
  schema: z.ZodType<T>,
  opts: { providerId?: string; label: string },
): Promise<T> {
  const attempt = (text: string): { ok: true; value: T } | { ok: false; problem: string } => {
    let json: unknown
    try {
      json = extractJsonObject(text)
    } catch (err) {
      return { ok: false, problem: err instanceof Error ? err.message : 'JSON 解析失败' }
    }
    const parsed = schema.safeParse(json)
    if (parsed.success) return { ok: true, value: parsed.data }
    const issues = parsed.error.issues
      .slice(0, 12)
      .map((issue) => `- ${issue.path.join('.') || '(根)'}: ${issue.message}`)
      .join('\n')
    return { ok: false, problem: `字段校验失败：\n${issues}` }
  }

  const first = attempt(raw)
  if (first.ok) return first.value

  const truncated = looksTruncatedJson(raw)
  let repairedRaw: string
  try {
    repairedRaw = await generateAiText({
      providerId: opts.providerId,
      system:
        '你是 JSON 修复器。用户会给你一段模型输出和它的校验错误。只返回修正后的完整 JSON 对象，不要任何解释、不要 markdown 代码块。' +
        '保留原内容意图，只修结构与字段问题：补齐缺失字段、修正类型与超限长度、删除不合法字段。' +
        (truncated
          ? '原输出疑似被长度上限截断：请补全未写完的部分，并适当压缩各字段长度（尤其是长文本字段），确保 JSON 完整闭合。'
          : ''),
      user: `校验错误：\n${first.problem}\n\n原始输出：\n${raw.slice(0, 12000)}`,
      maxTokens: 8192,
    })
  } catch {
    throw new Error(
      `${opts.label}失败：${first.problem}` +
        (truncated ? '（输出疑似被 maxTokens 截断，请减少素材或分镜数量后重试）' : ''),
    )
  }
  const second = attempt(repairedRaw)
  if (second.ok) return second.value
  throw new Error(
    `${opts.label}失败（自动修复重试后仍不通过）：${second.problem}` +
      (truncated ? '。原输出疑似被 maxTokens 截断，请减少素材长度或分镜数量后重试' : '。请重试或更换模型'),
  )
}

export async function POST(request: Request, { params }: Params) {
  await editorAccess()
  const { id } = await params
  const project = await getProject(id)
  if (!project) return Response.json({ error: '项目不存在' }, { status: 404 })

  const parsedReq = requestSchema.safeParse(await request.json().catch(() => ({})))
  if (!parsedReq.success) return Response.json({ error: '生成请求参数无效' }, { status: 400 })
  const { mode, providerId, visionProviderId, blockId, instruction, preview } = parsedReq.data
  const blueprint = WORKFLOWS[project.workflow]
  const validAssetIds = new Set(project.assets.map((a) => a.id))
  const motionManual = buildMotionManualPrompt(blueprint.allowedBlocks, project.aspect)
  const assetInventory = project.assets.map((a) => ({
    assetId: a.id,
    kind: a.kind,
    name: a.name,
    width: a.width,
    height: a.height,
    aspectRatio: a.width && a.height ? Number((a.width / a.height).toFixed(2)) : undefined,
    summary: a.summary || a.name,
    analysis: a.analysis,
  }))

  try {
    if (mode === 'apply-preview') {
      // Storyboard review gate (B4): a full generation first returns a
      // preview for the user to inspect; only this explicit apply persists
      // it. Re-validate/clamp everything server-side — the preview round
      // -tripped through the client and is not trusted.
      if (!preview) return Response.json({ error: '缺少待确认的分镜预览' }, { status: 400 })
      const clamped = preview.blocks.map((b) => ({
        ...b,
        type: blueprint.allowedBlocks.includes(b.type) ? b.type : ('spotlight' as const),
        assetId: b.assetId && validAssetIds.has(b.assetId) ? b.assetId : '',
        audio: undefined,
      }))
      const sanitized = sanitizeChoreographyBlocks(clamped, validAssetIds)
      const updated = await updateProject(id, (current) => ({
        ...current,
        title: preview.title || current.title,
        blocks: sanitized,
        packaging: preview.packaging
          ? {
              ...preview.packaging,
              coverAssetId:
                preview.packaging.coverAssetId && validAssetIds.has(preview.packaging.coverAssetId)
                  ? preview.packaging.coverAssetId
                  : current.packaging.coverAssetId || current.assets.find((a) => a.kind === 'image')?.id || '',
            }
          : current.packaging,
      }))
      if (!updated) return Response.json({ error: '项目不存在' }, { status: 404 })
      return Response.json({ project: updated })
    }

    if (mode === 'choreograph') {
      // Multimodal visual director pass: sees BOTH all uploaded images AND the motion dictionary,
      // then selects the exact block type, visual payload, camera motion, annotation style & rationale
      // WITHOUT altering narration text/spokenText/audio so existing TTS takes stay 100% intact!
      const directorImages = await loadAssetImagesForDirector(project.id, project.assets)
      const { text: raw, usedMultimodal, modelUsed } = await generateAiMultimodal({
        visionProviderId,
        textProviderId: providerId,
        images: directorImages,
        system: `你是顶级科技教程视频的**多模态视觉导演**。你已经亲眼看到了用户上传的所有图片素材。
请在不修改任何口播文案与配音的前提下，逐块审查台词语义与图片画面，为已有分镜编排最恰当的「视觉积木类型、结构化数据、镜头动作（cameraMotion）与标注样式（annotationStyle）」，并为每一块写出简短的选型理由（motionReason）。

${motionManual}

严格返回 JSON：
{
  "blocks": [
    {
      "id": "原 block id（必须一一对应）",
      "type": "从手册允许的积木类型中选择",
      "kicker": "短角标",
      "headline": "精炼画面大标题（22字内）",
      "emphasis": "核心数字或关键词（14字内）",
      "note": "补充说明（45字内）",
      "assetId": "需要展示图片/录屏时填有效 assetId，否则留空字符串",
      "cameraMotion": "none | zoom-in | zoom-out | focus-zoom | pan",
      "annotationStyle": "none | callout | spotlight",
      "calloutLabel": "annotationStyle 为 callout 时显示在发光框旁的 2~10 字小标签",
      "focusZoom": 1.32,
      "focusX": 50,
      "focusY": 50,
      "focusRadius": 18,
      "focusWidth": 32,
      "focusHeight": 58,
      "mediaFit": "auto | contain | cover",
      "motionReason": "必填！20~60字中文，说明你看到画面后为何选这个积木与镜头动作",
      "stats": [{"label":"指标名","value":"3 秒","detail":"极简说明","accent":true}],
      "steps": [{"title":"步骤名","detail":"简短说明","badge":"STEP"}],
      "checklist": [{"title":"要点名","detail":"简短说明","tone":"good | warn | bad | info"}],
      "codeTitle": "prompt 类型保留或优化文件名",
      "code": "prompt 类型保留或优化清晰代码",
      "highlightLines": [1, 3],
      "beforeLabel": "compare 类型",
      "beforeText": "compare 类型",
      "afterLabel": "compare 类型",
      "afterText": "compare 类型",
      "benchmarkUnit": "benchmark 类型统一单位",
      "benchmarks": [{"label":"项目","value":8,"displayValue":"6~8GB","highlight":true}],
      "sfx": "none | pop | whoosh | ding | type | glitch"
    }
  ]
}`,
        userText: JSON.stringify({
          projectTitle: project.title,
          aspect: project.aspect,
          uploadedAssets: assetInventory,
          existingBlocks: project.blocks.map((b) => ({
            id: b.id,
            type: b.type,
            kicker: b.kicker,
            headline: b.headline,
            emphasis: b.emphasis,
            note: b.note,
            text: b.text,
            assetId: b.assetId,
            codeTitle: b.codeTitle,
            code: b.code,
            beforeLabel: b.beforeLabel,
            beforeText: b.beforeText,
            afterLabel: b.afterLabel,
            afterText: b.afterText,
            benchmarkUnit: b.benchmarkUnit,
            benchmarks: b.benchmarks,
          })),
          extraInstruction:
            instruction ||
            '请仔细看附带的每张图片原图，结合台词语义自主判断最自然、克制的视觉积木与镜头动作，并写明每一块的 motionReason。',
        }),
        maxTokens: 8192,
      })

      const planned = await parseAiJsonWithRepair(raw, choreographSchema, { providerId, label: 'AI 视觉编排' })
      const planMap = new Map(planned.blocks.map((b) => [b.id, b]))
      const merged = project.blocks.map((orig) => {
        const plan = planMap.get(orig.id)
        if (!plan) return orig
        const resolvedType = blueprint.allowedBlocks.includes(plan.type) ? plan.type : orig.type
        const resolvedAssetId =
          plan.assetId !== undefined
            ? plan.assetId && validAssetIds.has(plan.assetId)
              ? plan.assetId
              : ''
            : orig.assetId
        const resolvedAnnotation = plan.annotationStyle ?? (plan.showPointer ? 'callout' : 'none')
        return {
          ...orig,
          ...plan,
          id: orig.id,
          type: resolvedType,
          assetId: resolvedAssetId,
          annotationStyle: resolvedAnnotation,
          showPointer: resolvedAnnotation !== 'none',
          // Preserve text, spokenText, voice director settings, and cached audio!
          text: orig.text,
          spokenText: orig.spokenText,
          voice: orig.voice,
          mood: orig.mood,
          strength: orig.strength,
          tempo: orig.tempo,
          voiceOverride: orig.voiceOverride,
          pauseMs: orig.pauseMs,
          seed: orig.seed,
          audio: orig.audio,
        }
      })

      const sanitized = sanitizeChoreographyBlocks(merged, validAssetIds)
      const updated = await updateProject(id, (current) => ({ ...current, blocks: sanitized }))
      if (!updated) return Response.json({ error: '项目不存在' }, { status: 404 })
      return Response.json({ project: updated, director: { usedMultimodal, modelUsed } })
    }

    if (mode === 'packaging') {
      const scriptSummary = project.blocks.map((b, i) => `${i + 1}. [${b.type}] ${b.headline}：${b.text}`).join('\n')
      const raw = await generateAiText({
        providerId,
        system: `你是爆款科技短视频运营总监。根据完整分镜脚本，生成高点击率封面文案与发布信息包。严守事实，禁止反向夸大（例如原文强调“本地离线/零上云”时，标题不得出现“上云”）。
严格返回 JSON：
{
  "coverTitle": "14字内大字封面主标题，有冲击力",
  "coverSubtitle": "18字内副标题或数字卖点",
  "coverBadge": "6字内角标如 AI实测",
  "titleOptions": ["抖音/小红书爆款标题1", "B站干货标题2", "悬念反常识标题3"],
  "hashtags": ["#AI骚操作", "#人工智能", "#效率工具", "#科技前沿"],
  "description": "120字以内的视频简介，适合直接发布"
}`,
        user: `视频标题：${project.title}\n脚本内容：\n${scriptSummary}`,
        maxTokens: 1200,
      })
      const pkgSchema = fullScriptSchema.shape.packaging.unwrap()
      const pkg = await parseAiJsonWithRepair(raw, pkgSchema, { providerId, label: 'AI 封面文案生成' })
      const updated = await updateProject(id, (current) => ({
        ...current,
        packaging: {
          ...current.packaging,
          ...pkg,
        },
      }))
      if (!updated) return Response.json({ error: '项目不存在' }, { status: 404 })
      return Response.json({ project: updated })
    }

    if (mode === 'rewrite-block' && blockId) {
      const target = project.blocks.find((b) => b.id === blockId)
      if (!target) return Response.json({ error: '未找到目标分镜块' }, { status: 404 })
      const directorImages = await loadAssetImagesForDirector(project.id, project.assets)
      const { text: raw, usedMultimodal, modelUsed } = await generateAiMultimodal({
        visionProviderId,
        textProviderId: providerId,
        images: directorImages,
        system: `${blueprint.scriptSystemPrompt}

${motionManual}

现在请只重写指定的一块分镜，保持上下文连贯。严格返回增量 patch JSON 对象：只包含需要修改的字段，未修改的字段不要返回（可用字段：type, kicker, headline, emphasis, note, text, spokenText, speakerSide, mood, strength, tempo, pauseMs, assetId, cameraMotion, annotationStyle, calloutLabel, focusZoom, focusX, focusY, focusRadius, focusWidth, focusHeight, mediaFit, motionReason, stats, steps, checklist, codeTitle, code, highlightLines, beforeLabel, beforeText, afterLabel, afterText, benchmarkUnit, benchmarks, sfx）。改口播时必须同时返回 text 与 spokenText，spokenText 只允许替换数字/小数/英文缩写读法，严禁增删汉字或改写标点结构。mood/tempo 默认全片统一（不要逐块差异化语速，逐块跳变会让配音像拼接）；只有该块确实需要情绪/语速变化时才填 voiceOverride: true 并给出 mood/tempo，其余块不要填 voiceOverride。`,
        userText: JSON.stringify({
          projectTitle: project.title,
          aspect: project.aspect,
          uploadedAssets: assetInventory,
          rawMaterial: project.source.rawText.slice(0, 3000),
          currentBlock: target,
          userInstruction: instruction || '优化表达与动效积木选型，更有网感、信息密度更高、适合口播。',
          allowedTypes: blueprint.allowedBlocks,
        }),
        maxTokens: 4096,
      })
      const rewritten = await parseAiJsonWithRepair(raw, aiBlockPatchSchema, { providerId, label: 'AI 单块重写' })
      const nextBlocks = sanitizeChoreographyBlocks(
        project.blocks.map((b) => {
          if (b.id !== blockId) return b
          const resolvedMood = rewritten.mood ?? b.mood
          const resolvedAnnotation = rewritten.annotationStyle ?? (rewritten.showPointer ? 'callout' : b.annotationStyle)
          return {
            ...b,
            ...rewritten,
            id: b.id,
            annotationStyle: resolvedAnnotation,
            showPointer: resolvedAnnotation !== 'none',
            tempo: rewritten.tempo ?? b.tempo,
            voiceOverride: rewritten.voiceOverride ?? b.voiceOverride,
            pauseMs: rewritten.pauseMs ?? MOOD_PAUSE_DEFAULTS[resolvedMood] ?? b.pauseMs,
            spokenText: rewritten.text
              ? reconcileSpokenText(rewritten.text, rewritten.spokenText, project.voiceConfig.autoPronunciation)
              : rewritten.spokenText
                ? reconcileSpokenText(b.text, rewritten.spokenText, project.voiceConfig.autoPronunciation)
                : b.spokenText,
            assetId:
              rewritten.assetId === undefined
                ? b.assetId
                : rewritten.assetId && validAssetIds.has(rewritten.assetId)
                  ? rewritten.assetId
                  : '',
            // Clear stale audio only when narration actually changed.
            audio: rewritten.text && rewritten.text !== b.text ? undefined : b.audio,
          }
        }),
        validAssetIds,
      )
      const updated = await updateProject(id, (current) => ({ ...current, blocks: nextBlocks }))
      if (!updated) return Response.json({ error: '项目不存在' }, { status: 404 })
      return Response.json({ project: updated, director: { usedMultimodal, modelUsed } })
    }

    // Full script generation from source material + uploaded assets (multimodal when images exist!)
    if (!project.source.rawText.trim()) {
      return Response.json({ error: '请先在 Step 1 粘贴素材正文或抓取链接内容' }, { status: 400 })
    }

    const directorImages = await loadAssetImagesForDirector(project.id, project.assets)
    const { text: raw, usedMultimodal, modelUsed } = await generateAiMultimodal({
      visionProviderId,
      textProviderId: providerId,
      images: directorImages,
      system: `${blueprint.scriptSystemPrompt}

${motionManual}

严格返回如下 JSON 结构，不要输出多余说明：
{
  "title": "吸引人的视频标题（30字内）",
  "blocks": [
    {
      "type": "从手册允许的类型中选择，避免连续重复同一类型",
      "kicker": "短角标",
      "headline": "画面大标题（22字内）",
      "emphasis": "核心数字或关键词（14字内）",
      "note": "补充说明（45字内）",
      "text": "画面字幕口播（9:16竖屏严格18~34字，16:9横屏24~44字）",
      "spokenText": "必填！与text逐句严格一致，只替换数字/小数/百分比与英文缩写读法，严禁增删汉字或改写标点",
      "speakerSide": "left 或 right",
      "mood": "natural | wonder | spark | hush | tender",
      "strength": 0.75,
      "tempo": 1.04,
      "voiceOverride": false,
      "pauseMs": 220,
      "assetId": "如果匹配到用户上传的素材就填对应 assetId，否则留空字符串",
      "cameraMotion": "none | zoom-in | zoom-out | focus-zoom | pan",
      "annotationStyle": "none | callout | spotlight",
      "calloutLabel": "annotationStyle 为 callout 时显示在发光框旁的 2~10 字标签",
      "focusZoom": 1.32,
      "focusX": 50,
      "focusY": 50,
      "focusRadius": 18,
      "focusWidth": 32,
      "focusHeight": 58,
      "mediaFit": "auto | contain | cover",
      "motionReason": "必填！简短说明为何选择此积木与镜头动作",
      "stats": [{"label":"指标名","value":"3 秒","detail":"简短说明","accent":true}],
      "steps": [{"title":"步骤名","detail":"简短说明","badge":"STEP"}],
      "checklist": [{"title":"要点名","detail":"简短说明","tone":"good | warn | bad | info"}],
      "codeTitle": "prompt 类型时填文件名",
      "code": "prompt 类型时填提示词或命令",
      "highlightLines": [1, 3],
      "beforeLabel": "compare 类型时填",
      "beforeText": "compare 类型时填",
      "afterLabel": "compare 类型时填",
      "afterText": "compare 类型时填",
      "benchmarkUnit": "benchmark 类型统一量纲单位如 GB / ms",
      "benchmarks": [{"label":"项目","value":8,"displayValue":"6~8GB","highlight":true}],
      "sfx": "none | pop | whoosh | ding | type | glitch"
    }
  ],
  "packaging": {
    "coverTitle": "14字内封面大字（严守原文事实）",
    "coverSubtitle": "18字内卖点副标",
    "coverBadge": "6字内角标",
    "titleOptions": ["备选标题1（严守事实不反向夸大）", "备选标题2", "备选标题3"],
    "hashtags": ["#AI骚操作", "#人工智能", "#效率工具"],
    "description": "100字内发布简介"
  }
}`,
      userText: JSON.stringify({
        workflow: blueprint.name,
        aspect: project.aspect,
        sourceTitle: project.source.fetchedTitle || project.title,
        sourceAuthor: project.source.sourceAuthor,
        rawText: project.source.rawText.slice(0, 12000),
        uploadedAssets: assetInventory,
        extraInstruction: instruction || '',
      }),
      maxTokens: 8192,
    })

    const output = await parseAiJsonWithRepair(raw, fullScriptSchema, { providerId, label: 'AI 分镜生成' })
    const rawBlocks = output.blocks.map((item) => {
      const resolvedMood: VoiceMood = item.mood ?? (item.type === 'hook' ? 'spark' : 'natural')
      const resolvedAssetId = item.assetId && validAssetIds.has(item.assetId) ? item.assetId : ''
      const resolvedType = blueprint.allowedBlocks.includes(item.type) ? item.type : 'spotlight'
      const resolvedAnnotation = item.annotationStyle ?? (item.showPointer ? 'callout' : 'none')
      const spokenText = reconcileSpokenText(item.text, item.spokenText, project.voiceConfig.autoPronunciation)
      return createBlock({
        ...item,
        type: resolvedType,
        mood: resolvedMood,
        assetId: resolvedAssetId,
        spokenText,
        speakerLabel:
          item.speakerSide === 'right' ? project.voiceConfig.secondaryName : project.voiceConfig.primaryName,
        seed: 42,
        tempo: item.tempo ?? project.voiceConfig.defaultTempo,
        voiceOverride: item.voiceOverride ?? false,
        pauseMs: item.pauseMs ?? MOOD_PAUSE_DEFAULTS[resolvedMood] ?? 220,
        cameraMotion: item.cameraMotion ?? 'none',
        annotationStyle: resolvedAnnotation,
        focusZoom: item.focusZoom ?? 1.32,
        showPointer: resolvedAnnotation !== 'none',
      })
    })
    const newBlocks = sanitizeChoreographyBlocks(rawBlocks, validAssetIds)

    // Storyboard review gate: return the generated storyboard as a preview
    // (口播/强调/画面/预估时长 in the workbench) without overwriting the
    // project. The user confirms via mode=apply-preview, or discards it.
    return Response.json({
      preview: {
        title: output.title || project.title,
        blocks: newBlocks,
        packaging: {
          ...project.packaging,
          ...(output.packaging ?? {}),
          coverAssetId:
            project.packaging.coverAssetId || project.assets.find((a) => a.kind === 'image')?.id || '',
        },
      },
      director: { usedMultimodal, modelUsed },
    })
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'AI 编剧生成失败，请检查模型配置后重试' },
      { status: 500 },
    )
  }
}
