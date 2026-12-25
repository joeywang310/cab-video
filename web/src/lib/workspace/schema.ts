import { z } from 'zod'
// Explicit `.ts` extension: this module is also loaded directly by Node
// (render scripts, unit tests) under --experimental-strip-types, which
// cannot resolve extensionless relative imports.
import { buildSequentialTimeline } from '../shared/timeline.ts'

export const FPS = 30

export const workflowIdSchema = z.enum(['ai-hack', 'ai-news', 'ai-dialogue', 'linux-daily'])
export type WorkflowId = z.infer<typeof workflowIdSchema>

export const aspectRatioSchema = z.enum(['9:16', '16:9'])
export type AspectRatio = z.infer<typeof aspectRatioSchema>

export const themeIdSchema = z.enum(['cyber', 'editorial', 'terminal', 'linux'])
export type ThemeId = z.infer<typeof themeIdSchema>

export const voiceMoodSchema = z.enum(['natural', 'wonder', 'spark', 'hush', 'tender'])
export type VoiceMood = z.infer<typeof voiceMoodSchema>

export const blockTypeSchema = z.enum([
  'hook',
  'stat-grid',
  'pipeline',
  'checklist',
  'waveform',
  'screencast',
  'prompt',
  'spotlight',
  'compare',
  'benchmark',
  'dialogue',
  'outro',
])
export type BlockType = z.infer<typeof blockTypeSchema>

export const sfxTypeSchema = z.enum(['none', 'pop', 'whoosh', 'ding', 'type', 'glitch'])
export type SfxType = z.infer<typeof sfxTypeSchema>

/** 镜头运镜：针对带图/录屏的分镜，决定画面是静止还是推进/拉远/局部特写放大 */
export const cameraMotionSchema = z.enum([
  'auto',
  'none',
  'zoom-in',
  'zoom-out',
  'focus-zoom',
  'pan',
])
export type CameraMotion = z.infer<typeof cameraMotionSchema>

/** 画面填充策略：auto 会按素材与画框比例差异，自动选择铺满或"完整显示+模糊暗底" */
export const mediaFitSchema = z.enum(['auto', 'contain', 'cover'])
export type MediaFit = z.infer<typeof mediaFitSchema>

/** 图片标注样式：none 无标注 | callout 轻发光框+标签（不压暗不放大）| spotlight 聚光灯压暗挖洞 */
export const annotationStyleSchema = z.enum(['none', 'callout', 'spotlight'])
export type AnnotationStyle = z.infer<typeof annotationStyleSchema>

export const assetKindSchema = z.enum(['image', 'video'])
export type AssetKind = z.infer<typeof assetKindSchema>

export const assetHotspotSchema = z.object({
  label: z.string().max(40),
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  radius: z.number().min(8).max(45).default(18),
})
export type AssetHotspot = z.infer<typeof assetHotspotSchema>

export const assetAnalysisSchema = z.object({
  contentType: z
    .enum(['architecture', 'ui-screenshot', 'chart-table', 'code-terminal', 'photo-demo', 'other'])
    .default('other'),
  mobileReadable: z.enum(['high', 'medium', 'low']).default('medium'),
  recommendedMotion: cameraMotionSchema.default('none'),
  hotspots: z.array(assetHotspotSchema).max(4).default([]),
})
export type AssetAnalysis = z.infer<typeof assetAnalysisSchema>

export const assetSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().max(160),
  kind: assetKindSchema,
  mimeType: z.string().max(80),
  filename: z.string().max(180),
  size: z.number().int().nonnegative(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  durationSec: z.number().positive().optional(),
  /** VLM or user description for automatic scene matching */
  summary: z.string().max(400).default(''),
  /** Structured VLM inspection metadata (readability & clickable focus hotspots) */
  analysis: assetAnalysisSchema.optional(),
  tags: z.array(z.string().max(32)).max(10).default([]),
  createdAt: z.string(),
})
export type ProjectAsset = z.infer<typeof assetSchema>

export const captionSegmentSchema = z.object({
  text: z.string(),
  startMs: z.number().nonnegative(),
  endMs: z.number().nonnegative(),
})
export type CaptionSegment = z.infer<typeof captionSegmentSchema>

export const blockAudioSchema = z.object({
  /** Stable cache hash of voice+spokenText+mood+strength+tempo+seed */
  signature: z.string(),
  /** Relative filename under project voice/ folder, e.g. "seg-xxx.wav" */
  file: z.string(),
  durationSec: z.number().positive(),
  /** Millisecond offsets relative to segment start */
  captions: z.array(captionSegmentSchema).default([]),
  updatedAt: z.string(),
})
export type BlockAudio = z.infer<typeof blockAudioSchema>

export const benchmarkRowSchema = z.object({
  label: z.string().max(40),
  value: z.number(),
  displayValue: z.string().max(24).optional(),
  highlight: z.boolean().default(false),
})

export const statItemSchema = z.object({
  label: z.string().max(28),
  value: z.string().max(24),
  detail: z.string().max(60).default(''),
  accent: z.boolean().default(false),
})
export type StatItem = z.infer<typeof statItemSchema>

export const pipelineStepSchema = z.object({
  title: z.string().max(32),
  detail: z.string().max(80).default(''),
  badge: z.string().max(20).default(''),
})
export type PipelineStep = z.infer<typeof pipelineStepSchema>

export const checklistItemSchema = z.object({
  title: z.string().max(40),
  detail: z.string().max(90).default(''),
  tone: z.enum(['good', 'warn', 'bad', 'info']).default('good'),
})
export type ChecklistItem = z.infer<typeof checklistItemSchema>

const forumVisualSchema = z.object({
  assetId: z.string().min(1).max(64),
  label: z.string().max(48),
  // Fraction of narration elapsed. Without a cue, divide the display time evenly.
  at: z.number().min(0).max(0.98).optional(),
  zoom: z.number().min(1).max(4).optional(),
  x: z.number().min(0).max(1).optional(),
  y: z.number().min(0).max(1).optional(),
})
export type ForumVisual = z.infer<typeof forumVisualSchema>
const forumVisuals = z.array(forumVisualSchema).max(6).optional()

export const blockSchema = z.object({
  forumVisuals,
  id: z.string().min(1).max(64),
  type: blockTypeSchema,
  /** Short badge / section tag, e.g. "STEP 01" / "实测效果" */
  kicker: z.string().max(36).default(''),
  /** Main display title on screen */
  headline: z.string().max(60).default(''),
  /** Big callout number or keyword */
  emphasis: z.string().max(32).default(''),
  /** Subtitle / explanation card copy */
  note: z.string().max(160).default(''),

  /** Narration subtitle text shown on screen */
  text: z.string().max(240).default(''),
  /** Optional pronunciation override passed to CAB Voice spokenText */
  spokenText: z.string().max(240).default(''),

  /** Voice director controls */
  voice: z.string().max(100).default(''),
  speakerLabel: z.string().max(24).default(''),
  speakerSide: z.enum(['left', 'right']).default('left'),
  mood: voiceMoodSchema.default('natural'),
  strength: z.number().min(0).max(2).default(0.75),
  tempo: z.number().min(0.8).max(1.2).default(1.04),
  /**
   * Explicit per-block voice direction. Unless true, synthesis ignores this
   * block's mood/strength/tempo and uses the project defaults, so adjacent
   * blocks don't jump in tone/speed (A1). Set by manual edits in the
   * workbench or by AI only for blocks that truly need a change.
   */
  voiceOverride: z.boolean().optional(),
  pauseMs: z.number().int().min(0).max(2500).default(240),
  seed: z.number().int().min(0).max(2147483647).default(42),

  /** Visual payload */
  assetId: z.string().max(64).default(''),
  secondaryAssetId: z.string().max(64).default(''),
  /** Spotlight / Callout focus point (percentage 0-100) and box size */
  focusX: z.number().min(0).max(100).default(50),
  focusY: z.number().min(0).max(100).default(50),
  focusRadius: z.number().min(8).max(45).default(18),
  /** Optional explicit callout box width/height in image-space percent (overrides focusRadius aspect) */
  focusWidth: z.number().min(8).max(96).optional(),
  focusHeight: z.number().min(8).max(96).optional(),
  showPointer: z.boolean().default(false),
  annotationStyle: annotationStyleSchema.default('none'),
  calloutLabel: z.string().max(32).default(''),
  /** Camera motion & zoom factor for image/screencast frames */
  cameraMotion: cameraMotionSchema.default('none'),
  focusZoom: z.number().min(1).max(2.4).default(1.32),
  mediaFit: mediaFitSchema.default('auto'),
  /** Director's rationale for choosing this block type, camera motion & annotation */
  motionReason: z.string().max(200).default(''),

  /** Screencast playback controls */
  trimStartSec: z.number().min(0).max(600).default(0),
  playbackRate: z.number().min(0.5).max(4).default(1.5),

  /** Prompt / terminal / code block */
  codeTitle: z.string().max(60).default('prompt.txt'),
  code: z.string().max(2000).default(''),

  /** Before / After comparison */
  beforeLabel: z.string().max(24).default('传统做法'),
  beforeText: z.string().max(160).default(''),
  afterLabel: z.string().max(24).default('AI 骚操作'),
  afterText: z.string().max(160).default(''),

  /** Benchmark bars */
  benchmarkUnit: z.string().max(16).default(''),
  benchmarks: z.array(benchmarkRowSchema).max(6).default([]),

  /** KPI stat cards (`stat-grid`) */
  stats: z.array(statItemSchema).max(4).default([]),
  /** Step-by-step architecture / workflow (`pipeline`) */
  steps: z.array(pipelineStepSchema).max(5).default([]),
  /** Selection / tips / pitfall items (`checklist`) */
  checklist: z.array(checklistItemSchema).max(5).default([]),
  /** Optional 1-based line numbers to emphasize in `prompt` code card */
  highlightLines: z.array(z.number().int().min(1).max(60)).max(12).default([]),

  /** Sound effect played at block entry */
  sfx: sfxTypeSchema.default('none'),
  /** Minimum display duration when audio is off or shorter */
  minDurationSec: z.number().min(1).max(20).default(2.4),

  /** Synthesized audio metadata */
  audio: blockAudioSchema.optional(),
})
export type SceneBlock = z.infer<typeof blockSchema>

export const sourceMaterialSchema = z.object({
  url: z.string().max(1000).default(''),
  sourceAuthor: z.string().max(80).default(''),
  rawText: z.string().max(20000).default(''),
  fetchedTitle: z.string().max(160).default(''),
  fetchedAt: z.string().optional(),
})
export type SourceMaterial = z.infer<typeof sourceMaterialSchema>

export const voiceConfigSchema = z.object({
  /** Primary voice id: "qwen:yuzu" | "mac:Tingting" | "off" */
  primaryVoice: z.string().max(100).default('qwen:yuzu'),
  /** Secondary voice id for ai-dialogue workflow */
  secondaryVoice: z.string().max(100).default('qwen:peach'),
  primaryName: z.string().max(24).default('小柚'),
  secondaryName: z.string().max(24).default('阿桃'),
  defaultTempo: z.number().min(0.8).max(1.2).default(1.05),
  /** Project-wide narration mood/strength; per-block values apply only with voiceOverride. */
  defaultMood: voiceMoodSchema.optional(),
  defaultStrength: z.number().min(0).max(2).optional(),
  bgmEnabled: z.boolean().default(true),
  bgmVolume: z.number().min(0).max(0.5).default(0.14),
  sfxEnabled: z.boolean().default(true),
  /** Automatically apply built-in + custom AI pronunciation dictionary */
  autoPronunciation: z.boolean().default(true),
})
export type VoiceConfig = z.infer<typeof voiceConfigSchema>

export const packagingSchema = z.object({
  coverTitle: z.string().max(48).default(''),
  coverSubtitle: z.string().max(64).default(''),
  coverBadge: z.string().max(24).default('AI 实测'),
  coverAssetId: z.string().max(64).default(''),
  titleOptions: z.array(z.string().max(80)).max(6).default([]),
  hashtags: z.array(z.string().max(32)).max(12).default([]),
  description: z.string().max(1000).default(''),
})
export type PackagingInfo = z.infer<typeof packagingSchema>

export const exportRecordSchema = z.object({
  id: z.string(),
  aspect: aspectRatioSchema,
  videoFile: z.string(),
  coverFile: z.string().optional(),
  srtFile: z.string().optional(),
  durationSec: z.number().nonnegative(),
  createdAt: z.string(),
})
export type ExportRecord = z.infer<typeof exportRecordSchema>

export const forumShotSchema = z.object({
  forumVisuals,
  assetId: z.string().max(64).default(''),
  text: z.string().max(180).default(''),
  floor: z.number().int().positive().optional(),
  likes: z.number().int().nonnegative().optional(),
})
export const forumTopicSchema = z.object({
  selectionReason: z.string().max(150).optional(),
  url: z.string().max(1000).default(''),
  title: z.string().max(60).default(''),
  shots: z.array(forumShotSchema).min(2).max(3),
})
export type ForumTopic = z.infer<typeof forumTopicSchema>

export const projectSchema = z.object({
  version: z.literal(2).default(2),
  id: z.string().regex(/^[a-z0-9][a-z0-9-_]{1,63}$/),
  title: z.string().trim().min(1).max(80),
  workflow: workflowIdSchema,
  forumTopics: z.array(forumTopicSchema).max(5).optional(),
  theme: themeIdSchema.default('cyber'),
  aspect: aspectRatioSchema.default('9:16'),
  seriesName: z.string().max(32).default('AI 骚操作实验室'),
  dateLabel: z.string().max(24).default(''),
  source: sourceMaterialSchema.default({
    url: '',
    sourceAuthor: '',
    rawText: '',
    fetchedTitle: '',
  }),
  voiceConfig: voiceConfigSchema.default({
    primaryVoice: 'qwen:yuzu',
    secondaryVoice: 'qwen:peach',
    primaryName: '小柚',
    secondaryName: '阿桃',
    defaultTempo: 1.05,
    bgmEnabled: true,
    bgmVolume: 0.14,
    sfxEnabled: true,
    autoPronunciation: true,
  }),
  assets: z.array(assetSchema).default([]),
  blocks: z.array(blockSchema).min(1).max(40),
  packaging: packagingSchema.default({
    coverTitle: '',
    coverSubtitle: '',
    coverBadge: 'AI 实测',
    coverAssetId: '',
    titleOptions: [],
    hashtags: [],
    description: '',
  }),
  exports: z.array(exportRecordSchema).default([]),
  /** Monotonic save revision for optimistic-concurrency checks (autosave vs export write-back). */
  revision: z.number().int().min(0).default(0),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type VideoProject = z.infer<typeof projectSchema>

export type ProjectSummary = {
  id: string
  title: string
  workflow: WorkflowId
  theme: ThemeId
  aspect: AspectRatio
  blockCount: number
  assetCount: number
  voicedCount: number
  exportCount: number
  estimatedSec: number
  updatedAt: string
}

export type TimelineEntry = {
  block: SceneBlock
  index: number
  startFrame: number
  durationFrames: number
  durationSec: number
  audioOffsetFrames: number
  hasAudio: boolean
}

export function estimateSpeechSec(text: string, tempo = 1.04) {
  const clean = text.replace(/\s+/g, '')
  if (!clean.length) return 2.2
  // Chinese spoken rate ~4.6 chars/sec at tempo 1.0
  return Math.max(1.6, clean.length / (4.6 * Math.max(0.8, tempo)))
}

/** Breathing room before narration starts inside a scene (~133ms at 30fps). Scene crossfade must not exceed this. */
export const AUDIO_OFFSET_FRAMES = 4

/** Block types whose visual payload needs dwell time to read (data/charts/steps), so minDurationSec applies in full. */
const DWELL_BLOCK_TYPES: ReadonlySet<BlockType> = new Set([
  'stat-grid',
  'benchmark',
  'checklist',
  'pipeline',
  'compare',
  'screencast',
])

export type TimelineOptions = {
  /** Frames before narration starts in each scene. */
  audioOffsetFrames?: number
  /** Multiplier on each block's pauseMs before length scaling. */
  pauseScale?: number
  /** Floor for the scaled minimum duration of non-dwell blocks, seconds. */
  minDurationFloorSec?: number
}

/**
 * Scene durations are driven by narration length. Padding scales with
 * sentence length so short lines don't drag a silent tail: the 2.4s minimum
 * only applies in full to dwell blocks (reading data/charts), and the
 * trailing pause shrinks for short sentences.
 */
export function computeTimeline(
  project: VideoProject,
  options: TimelineOptions = {},
): {
  entries: TimelineEntry[]
  totalFrames: number
  totalSec: number
  width: number
  height: number
} {
  const audioOffsetFrames = options.audioOffsetFrames ?? AUDIO_OFFSET_FRAMES
  const pauseScale = options.pauseScale ?? 1
  const minDurationFloorSec = options.minDurationFloorSec ?? 1.2
  // Per-block duration formula is workspace-specific; frame accumulation is
  // shared with news/studio (lib/shared/timeline).
  const measured = project.blocks.map((block) => {
    const voiceOff = project.voiceConfig.primaryVoice === 'off' && !block.voice
    const hasAudio = !voiceOff && Boolean(block.audio?.file && block.audio.durationSec > 0)
    const spokenSec = hasAudio
      ? block.audio!.durationSec
      : estimateSpeechSec(block.spokenText || block.text, block.tempo || project.voiceConfig.defaultTempo)
    const pauseLengthFactor = spokenSec < 1.5 ? 0.6 : spokenSec < 3 ? 0.85 : 1
    const pauseSec = Math.max(0.08, (block.pauseMs / 1000) * pauseScale * pauseLengthFactor)
    const effectiveMinDurationSec = DWELL_BLOCK_TYPES.has(block.type)
      ? block.minDurationSec
      : Math.min(block.minDurationSec, Math.max(minDurationFloorSec, minDurationFloorSec + spokenSec * 0.15))
    const durationSec = Math.max(effectiveMinDurationSec, spokenSec + pauseSec + audioOffsetFrames / FPS)
    return { block, hasAudio, durationFrames: Math.max(24, Math.ceil(durationSec * FPS)) }
  })
  const laid = buildSequentialTimeline(measured, (m) => m.durationFrames)
  const entries: TimelineEntry[] = laid.entries.map((entry) => ({
    block: entry.item.block,
    index: entry.index,
    startFrame: entry.startFrame,
    durationFrames: entry.durationFrames,
    durationSec: entry.durationFrames / FPS,
    audioOffsetFrames,
    hasAudio: entry.item.hasAudio,
  }))

  const totalFrames = Math.max(30, laid.totalFrames)
  const width = project.aspect === '9:16' ? 1080 : 1920
  const height = project.aspect === '9:16' ? 1920 : 1080
  return { entries, totalFrames, totalSec: totalFrames / FPS, width, height }
}

export function resolveBlockVoice(project: VideoProject, block: SceneBlock): string {
  if (block.voice) return block.voice
  if (block.type === 'dialogue' && block.speakerSide === 'right') {
    return project.voiceConfig.secondaryVoice || project.voiceConfig.primaryVoice
  }
  return project.voiceConfig.primaryVoice
}

export function createBlock(partial: Partial<SceneBlock> & { type: BlockType }): SceneBlock {
  return blockSchema.parse({
    id: partial.id || `blk_${Math.random().toString(36).slice(2, 10)}`,
    ...partial,
  })
}
