import type { AnnotationStyle, AspectRatio, BlockType, CameraMotion, SceneBlock } from './schema'

export type MotionRegistryEntry = {
  type: BlockType
  name: string
  short: string
  category: 'opening' | 'vector' | 'media' | 'closing'
  description: string
  /** Detailed description of what Remotion actually renders on screen */
  visualAppearance: string
  /** Semantic situations where the multimodal director should select this block */
  whenToUse: string
  /** Concrete anti-patterns so the model avoids awkward mismatches */
  avoidWhen: string
  /** Built-in animation behavior shown in UI & prompt */
  animationStyle: string
  /** Fields the AI must populate for this block to look rich */
  requiredFields: string[]
  supportsAsset: boolean
  supportsVideo: boolean
  landscapeScore: number
  portraitScore: number
  allowCameraZoom: boolean
}

export type CameraActionSpec = {
  motion: CameraMotion
  annotation: AnnotationStyle
  name: string
  visualEffect: string
  bestFor: string
  avoidFor: string
}

/**
 * Explicit visual dictionary of image/video camera & annotation actions.
 * Written specifically so multimodal models know the EXACT pixels Remotion will render
 * (including dimming, cropping, boxes, zoom level) and can judge visually from the actual image.
 */
export const CAMERA_ACTION_DICTIONARY: CameraActionSpec[] = [
  {
    motion: 'none',
    annotation: 'none',
    name: '稳态全景（L0）',
    visualEffect: '图片 100% 完整静止展示，边缘完全不裁切、不压暗、不缩放；宽高比与画框不同时自动垫同图柔和模糊暗底。',
    bestFor: '多模块架构图、四象限全景海报、信息丰富的总览图、双语图表，以及口播在讲“整体结构/全局概念”的镜头。',
    avoidFor: '画幅里元素极小且口播只盯着角落某个按钮/某一行报错讲的情况。',
  },
  {
    motion: 'none',
    annotation: 'callout',
    name: '全景轻标注框（L1）',
    visualEffect:
      '图片保持 100% 完整清晰、不放大不裁切、四周不涂黑；仅在目标坐标 (focusX%, focusY%) 处弹出一个简洁的发光矩形高亮框（半径 focusRadius%）并附带小文字标签 calloutLabel。',
    bestFor:
      '架构图/流程图中讲到其中某一个核心模块（如右侧 MTP 解码模块）、数据表中指出某一行关键结果、海报中指向某个象限——既让观众一眼锁定重点，又保留完整上下文不割裂画面。',
    avoidFor: '画面本身不需要指认具体位置，或目标区域太小看不清文字（此时改用 L3）。',
  },
  {
    motion: 'zoom-in',
    annotation: 'none',
    name: '缓慢推进（L2）',
    visualEffect: '整图在镜头时长内平滑推进 1.0x → ~1.12x，不压暗、无遮罩，带来轻微电影呼吸感。',
    bestFor: '成品效果图、摄影/渲染图、UI 主视觉展示等边缘允许轻微裁切、需要氛围感的镜头。',
    avoidFor: '四周贴边都是文字或图例的技术架构图/代码截图（推进会把边缘文字裁出画框）。',
  },
  {
    motion: 'zoom-out',
    annotation: 'none',
    name: '缓慢拉远（L2）',
    visualEffect: '整图从 ~1.12x 平滑拉远回到 1.0x 完整全景，适合由细节引出全貌的过渡。',
    bestFor: '成果展示、实拍/生成图对比、情绪收尾或揭晓全貌。',
    avoidFor: '需要从第 1 秒就完整阅读四周文字的密集架构图。',
  },
  {
    motion: 'pan',
    annotation: 'none',
    name: '横向摇镜（L2）',
    visualEffect: '放大到 1.14x 后从左向右平滑横向移动扫描画面。',
    bestFor: '超宽时间轴图、从左到右阅读的长流程图、全景横幅。',
    avoidFor: '上下布局或需要同时对比左右两侧信息的画面。',
  },
  {
    motion: 'focus-zoom',
    annotation: 'callout',
    name: '局部推镜 + 发光框（L3-轻）',
    visualEffect:
      '前 0.25s 展示全景，随后平滑推镜放大 focusZoom（1.25x~1.8x）到坐标 (focusX%, focusY%) 并叠加发光矩形框和标签，四周不涂黑。',
    bestFor: '高分辨率软件 UI 截屏中，口播明确指认某个具体设置项、输入框、开关或单行日志，需要放大才能让观众看清细节。',
    avoidFor: '四象限总览海报、需要看清上下游连接关系的完整架构图、低分辨率截图（放大会糊且把四周裁碎）。',
  },
  {
    motion: 'focus-zoom',
    annotation: 'spotlight',
    name: '聚光灯压暗挖洞 + 放大（L3-重）',
    visualEffect:
      '将图片四周压暗 48% 黑色半透明遮罩，只在 (focusX%, focusY%) 处挖出一个发光椭圆聚光洞并推镜放大 focusZoom 倍。视觉侵略性最强。',
    bestFor: '仅限极少数场景：满屏杂乱网页/表格里，要强烈隔离出唯独那 1 个数字、1 个按钮或 1 句报错，且四周内容完全无关紧要。',
    avoidFor: '绝大多数架构图、教学海报、流程总览图、双列对比图——压暗挖洞会显得突兀且割裂上下文！拿不准时优先用 L0 或 L1。',
  },
]

/**
 * Single source of truth for all Remotion scene blocks ("animation library").
 * Both the multimodal director prompt and Step 2 UI read from here.
 */
export const MOTION_REGISTRY: Record<BlockType, MotionRegistryEntry> = {
  hook: {
    type: 'hook',
    name: '高能钩子卡',
    short: 'Hook',
    category: 'opening',
    description: '前 3 秒大字暴击 + 核心卖点徽章，横屏支持左文右图。',
    visualAppearance: '超大主标题 + 醒目荧光高亮徽章 + 副标题；16:9 横屏绑定图片时呈左文右图分栏，未绑定图片时为居中/左对齐冲击排版。',
    whenToUse: '第 1 块开场，用一句话抛核心收益或反常识结论（若开场同时抛 3~4 个硬核数字，优先选 stat-grid）。',
    avoidWhen: '开场只有高密度英文小字架构图时，不要硬挂图片在 Hook 里，改用不挂图 Hook 或 stat-grid。',
    animationStyle: '角标→主标题→高亮徽章错峰弹入。',
    requiredFields: ['kicker', 'headline', 'emphasis', 'note'],
    supportsAsset: true,
    supportsVideo: true,
    landscapeScore: 5,
    portraitScore: 5,
    allowCameraZoom: true,
  },
  'stat-grid': {
    type: 'stat-grid',
    name: '指标暴击卡片墙',
    short: '指标墙',
    category: 'vector',
    description: '3~4 张大字核心指标卡依次弹入并随口播节奏轮流点亮。',
    visualAppearance: '16:9 横屏并排展示 3~4 张深色玻璃卡片（大号数字 + 指标标签 + 一句话解释），随时间进度依次扫光放大当前指标卡。',
    whenToUse: '开场或中段同时抛出 3~4 个不同维度的硬核卖点（如“3秒克隆 / 97ms / 6~8GB / 开源免费”）。',
    avoidWhen: '只有单个数字或需要按比例比较同一量纲大小时（同量纲对比请选 benchmark）。',
    animationStyle: '卡片依次弹入 + 数值滚动 + 跟随口播进度轮流高亮当前指标卡。',
    requiredFields: ['headline', 'stats(3~4项)'],
    supportsAsset: false,
    supportsVideo: false,
    landscapeScore: 5,
    portraitScore: 5,
    allowCameraZoom: false,
  },
  pipeline: {
    type: 'pipeline',
    name: '动态原理流程图',
    short: '流程图',
    category: 'vector',
    description: '3~4 个步骤节点 + 箭头连接，随口播进度逐节点点亮推进。',
    visualAppearance: '16:9 横向排列 3~4 个带编号（01→02→03→04）的步骤卡片与箭头，当前讲到的步骤卡片高亮发光，已讲过的步骤保持点亮，未讲到的柔和降暗。',
    whenToUse: '讲解操作步骤、下载部署链路、模型工作流（如“装工具 → 下权重 → 缓存特征 → 批量合成”），或用中文重绘难以看清英文小字的流程图。',
    avoidWhen: '没有先后顺序的并列要点（无顺序要点请选 checklist）。',
    animationStyle: '节点逐个弹入 + 随口播进度逐节点点亮推进。',
    requiredFields: ['headline', 'steps(3~4步)'],
    supportsAsset: false,
    supportsVideo: false,
    landscapeScore: 5,
    portraitScore: 5,
    allowCameraZoom: false,
  },
  checklist: {
    type: 'checklist',
    name: '选型 / 避坑清单卡',
    short: '清单',
    category: 'vector',
    description: '多条要点随口播逐条滑入高亮，支持 ✓ 推荐 / i 说明 / ! 提醒 / ✕ 避坑 徽章。',
    visualAppearance: '纵向 3~4 条宽幅圆角卡片，左侧带彩色语义徽章图标，随口播进度逐条点亮当前条目。',
    whenToUse: '讲“几个模型怎么选”“实操避坑点”“合规红线”“核心特性盘点”等并列条目。',
    avoidWhen: '只有 1 条结论时不要硬拆成清单（单句核心结论选 waveform 或 outro）。',
    animationStyle: '列表项依次滑入 + 随口播节拍逐条发光聚焦。',
    requiredFields: ['headline', 'checklist(3~4条)'],
    supportsAsset: false,
    supportsVideo: false,
    landscapeScore: 5,
    portraitScore: 5,
    allowCameraZoom: false,
  },
  waveform: {
    type: 'waveform',
    name: '声波金句卡',
    short: '声波',
    category: 'vector',
    description: '实时律动音频频谱柱 + 核心结论大字卡，极具音频/语音主题氛围。',
    visualAppearance: '居中深色卡片内上方为 44 根渐变色实时律动声波柱，下方是大字核心金句 + 荧光重点徽章 + 简短说明。',
    whenToUse: '音频/TTS/播客主题中强调听感、声音玩法（如“先捏音色再克隆”“97ms 张嘴出声”）或强观点转折。',
    avoidWhen: '需要展示具体命令行或密集数值对比时。',
    animationStyle: '动态律动频谱声波 + 核心结论卡片弹出。',
    requiredFields: ['headline', 'emphasis', 'note'],
    supportsAsset: false,
    supportsVideo: false,
    landscapeScore: 5,
    portraitScore: 5,
    allowCameraZoom: false,
  },
  prompt: {
    type: 'prompt',
    name: '终端 / 代码高亮卡',
    short: '代码',
    category: 'vector',
    description: '终端/编辑器窗口 + 打字机敲入 + 按行号聚焦高亮，4K 级清晰可读。',
    visualAppearance: 'macOS 风格深黑代码终端，带行号与语法配色；前半段逐字敲出命令/代码，后半段随口播节奏依次高亮 highlightLines 指定的重点行（其余行柔暗）。',
    whenToUse: '展示必须让观众照抄的安装命令、下载命令、Python 调用代码或核心 Prompt。',
    avoidWhen: '不要连续 2 块以上都是 prompt！多段命令行之间请穿插 pipeline / spotlight / waveform 调节视觉节奏。',
    animationStyle: '代码逐字敲入 + 随口播进度自动按行聚焦高亮。',
    requiredFields: ['headline', 'codeTitle', 'code', 'highlightLines'],
    supportsAsset: false,
    supportsVideo: false,
    landscapeScore: 5,
    portraitScore: 4,
    allowCameraZoom: false,
  },
  benchmark: {
    type: 'benchmark',
    name: '数据横评柱状图',
    short: '柱状图',
    category: 'vector',
    description: '同量纲数值的动态增长柱状图 + 数字滚动 count-up。',
    visualAppearance: '深色卡片内 2~5 条横向进度柱，冠军项用渐变荧光高亮，柱宽弹性生长同时右侧数字平滑滚动递增。',
    whenToUse: '对比同一单位/量纲的数值（例如各模型显存 GB 对比、各方案推理耗时对比、评测分数对比）。',
    avoidWhen: '切忌把不同量纲的数（如 8GB 显存和 97ms 延迟）混在同一张柱状图里！跨量纲参数请用 stat-grid。',
    animationStyle: '柱条错峰弹性生长 + 数值平滑滚动递增。',
    requiredFields: ['headline', 'benchmarkUnit', 'benchmarks(2~5行同量纲)'],
    supportsAsset: false,
    supportsVideo: false,
    landscapeScore: 5,
    portraitScore: 5,
    allowCameraZoom: false,
  },
  compare: {
    type: 'compare',
    name: '前后效果对比卡',
    short: '对比',
    category: 'vector',
    description: '传统做法 vs 新方案双卡片错峰弹出，直观呈现反差。',
    visualAppearance: '16:9 左右双卡并排：左卡灰暗边框标注 ✕ 旧痛点先出现，右卡荧光发光边框标注 ✦ 新优势延迟弹入。',
    whenToUse: '交代痛点反差、旧做法 vs 新玩法、云端 vs 本地对比。',
    avoidWhen: '有 3 个以上并列方案对比时（选 checklist 或 benchmark）。',
    animationStyle: '左卡先入场 + 右卡错峰发光弹入。',
    requiredFields: ['headline', 'beforeLabel', 'beforeText', 'afterLabel', 'afterText'],
    supportsAsset: true,
    supportsVideo: false,
    landscapeScore: 5,
    portraitScore: 5,
    allowCameraZoom: false,
  },
  spotlight: {
    type: 'spotlight',
    name: '大图图解卡',
    short: '图解',
    category: 'media',
    description: '高清展示上传的截图或架构图，支持 L0 稳态全景 / L1 轻标注框 / L2 温和推镜 / L3 局部聚焦。',
    visualAppearance: '16:9 为左侧大标题与要点 + 右侧大画幅图片框；9:16 为上文下图。图片动作完全由 cameraMotion + annotationStyle 决定。',
    whenToUse: '需要展示上传的真实图片素材（架构图、软件界面截图、评测原图）且亲眼看过该图片确实适合当前画幅时。',
    avoidWhen: '没有合适图片素材时不要选；在 9:16 竖屏里遇到字极小的超宽架构图时，优先改用 pipeline 原生中文重绘。',
    animationStyle: '根据多模态导演选定的 L0/L1/L2/L3 动作执行（架构图首选 L0 全景或 L1 轻标注框，慎用 L3 聚光灯压暗）。',
    requiredFields: ['headline', 'assetId', 'cameraMotion', 'annotationStyle', 'motionReason'],
    supportsAsset: true,
    supportsVideo: false,
    landscapeScore: 5,
    portraitScore: 3,
    allowCameraZoom: true,
  },
  screencast: {
    type: 'screencast',
    name: '录屏演示卡',
    short: '录屏',
    category: 'media',
    description: '播放本地 MP4/MOV 实操录屏，支持起始裁剪与倍速快进。',
    visualAppearance: '大画幅视频播放框 + 右上角 REC 倍速徽章。',
    whenToUse: '素材池里确实上传了视频录屏（kind="video"）时使用。',
    avoidWhen: '没有上传视频素材时不要选。',
    animationStyle: '稳态清晰播放录屏。',
    requiredFields: ['headline', 'assetId'],
    supportsAsset: true,
    supportsVideo: true,
    landscapeScore: 5,
    portraitScore: 4,
    allowCameraZoom: false,
  },
  dialogue: {
    type: 'dialogue',
    name: '双人对谈气泡',
    short: '对谈',
    category: 'vector',
    description: '左右双角色交替亮起发声，适合双人播客与嘴替问答。',
    visualAppearance: '上方双角色头像（发言方放大发光、另一方降暗），中间弹出带角色色边框的大字对话气泡。',
    whenToUse: '双人吐槽对谈模板中交替问答。',
    avoidWhen: '单人硬核教程模板。',
    animationStyle: '发言方头像高亮放大 + 对话气泡弹性弹出。',
    requiredFields: ['headline', 'speakerSide'],
    supportsAsset: true,
    supportsVideo: false,
    landscapeScore: 4,
    portraitScore: 5,
    allowCameraZoom: false,
  },
  outro: {
    type: 'outro',
    name: '结尾总结互动卡',
    short: '结尾',
    category: 'closing',
    description: '居中大字收尾 + 行动号召徽章 + 评论区互动提问。',
    visualAppearance: '居中排版：角标 + 大字总结标题 + 荧光框重点词 + 补充提示。',
    whenToUse: '最后 1 块做纯金句收尾（如果结尾包含 3 条避坑/红线清单，也可以选 checklist 收尾）。',
    avoidWhen: '结尾有 3 条以上结构化要点时，checklist 视觉效果更丰富。',
    animationStyle: '角标→主标题→金句徽章居中错峰弹出。',
    requiredFields: ['kicker', 'headline', 'emphasis', 'note'],
    supportsAsset: false,
    supportsVideo: false,
    landscapeScore: 5,
    portraitScore: 5,
    allowCameraZoom: false,
  },
}

/**
 * Build a rich, visual-first director handbook for multimodal models.
 * Describes exact rendered visuals, anti-patterns, and the L0-L3 camera/annotation ladder.
 */
export function buildMotionManualPrompt(allowed: BlockType[], aspect: AspectRatio): string {
  const isLandscape = aspect === '16:9'
  const blockLines = allowed.map((t) => {
    const m = MOTION_REGISTRY[t]
    return [
      `- "${m.type}"（${m.name}）`,
      `  画面长相：${m.visualAppearance}`,
      `  何时选用：${m.whenToUse}`,
      `  避坑反例：${m.avoidWhen}`,
      `  必填字段：${m.requiredFields.join(', ')}`,
    ].join('\n')
  })

  const actionLines = CAMERA_ACTION_DICTIONARY.map(
    (a) =>
      `- cameraMotion="${a.motion}" + annotationStyle="${a.annotation}"【${a.name}】\n` +
      `  渲染实景：${a.visualEffect}\n` +
      `  适合场景：${a.bestFor}\n` +
      `  不适合：${a.avoidFor}`,
  )

  return `【一、原生视觉积木库（当前目标画幅：${aspect}，${isLandscape ? '16:9 横屏宽视野，适合左文右图、横向流程图、4列指标墙与清晰代码窗口' : '9:16 竖屏窄视野，优先大字矢量组件，高密度超宽小字图慎用全图展示'}）】
${blockLines.join('\n')}

【二、图片/视频镜头动作梯队（你直接看到了上传的原图，请根据“原图构图密度 + 当前口播意图”自主选择最克制、最舒服的动作）】
${actionLines.join('\n')}

【三、多模态导演编排原则】
1. 看图决策，不盲选：请真实观察随请求附带的每一张图片（它的构图、文字大小、模块布局）再决定：它适合放在哪一块？在 9:16 竖屏下，如果是左右对比类 16:9 宽图且文字密集，优先改用原生 compare / pipeline 矢量积木来画（清晰度高出很多），不必强塞两张宽图；若确实要展示 16:9 图解，请把该块口播压短在 20~30 字以内，并优先使用 L1 全景轻标注框（给出精确到目标模块边缘的 focusX/focusY 与 focusWidth/focusHeight 百分比宽高，避免跨列误框），或在字极小时用 L3-轻推镜放大。
2. 动作要服务于台词，切忌“为了动而动”：如果口播在讲整体架构或四象限全貌，选 L0 稳态全景最舒服；如果口播在讲图里某个具体模块（例如架构图右侧的流式解码模块），用 L1 全景轻标注框（不压暗、不裁切）通常远比 L3 聚光灯压暗挖洞更高级；只有当文字太小不放大根本看不清时，才用 L3 推镜放大。
3. 节奏穿插与去重：避免连续 2 块使用同一种积木（尤其是避免连续出现多块 prompt 或连续多块 spotlight 静图），让全片在指标墙、对比卡、图解、代码、流程图、声波、柱状图、清单之间自然交替；相邻块不得重复讲解同一个要点。
4. 写明选型理由：每块必须填写一句简短中文 \`motionReason\`（例如：“四象限海报文字密集，用 L0 稳态全景完整展示，避免裁切” 或 “口播讲右侧 MTP 流式解码，用 L1 轻标注框指出右侧区域同时保留完整链路”），方便人工复盘与微调。`
}

/**
 * Minimal structural sanity check only — does NOT override the multimodal director's aesthetic choices!
 * Only normalizes out-of-range coordinates, strips invalid asset references, and keeps vector blocks camera-neutral.
 */
export function sanitizeChoreographyBlocks(
  blocks: SceneBlock[],
  validAssetIds: Set<string>,
): SceneBlock[] {
  return blocks.map((block) => {
    const next = { ...block }
    const reg = MOTION_REGISTRY[next.type]

    if (next.assetId && !validAssetIds.has(next.assetId)) {
      next.assetId = ''
    }
    if (!next.assetId || (reg && !reg.allowCameraZoom)) {
      next.cameraMotion = 'none'
      next.annotationStyle = 'none'
      next.showPointer = false
    } else {
      // Keep legacy showPointer flag synchronized with annotationStyle
      if (next.annotationStyle === 'none' && next.showPointer) {
        next.annotationStyle = 'callout'
      } else if (next.annotationStyle !== 'none') {
        next.showPointer = true
      }
      next.focusX = Math.max(0, Math.min(100, Math.round(next.focusX)))
      next.focusY = Math.max(0, Math.min(100, Math.round(next.focusY)))
      next.focusRadius = Math.max(8, Math.min(45, Math.round(next.focusRadius)))
      if (typeof next.focusWidth === 'number') {
        next.focusWidth = Math.max(8, Math.min(96, Math.round(next.focusWidth)))
      }
      if (typeof next.focusHeight === 'number') {
        next.focusHeight = Math.max(8, Math.min(96, Math.round(next.focusHeight)))
      }
      next.focusZoom = Math.max(1, Math.min(2.4, Number(next.focusZoom.toFixed(2))))
    }

    return next
  })
}
