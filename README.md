# CAB Video

本地视频工作台。主力管线是 **workspace 工作区**：喂素材 → AI 分镜 → 分镜审校 → 人物配音 → Remotion 预览 → 导出 MP4（附封面与 SRT）。资讯播报、图文成片、套图转视频是辅助管线，共享同一套配音、时间轴、字幕与导出任务基础设施。

![工作台首页](docs/images/home.png)

## 本机启动

在本目录运行 `pnpm dev`，打开 [视频工作台](http://127.0.0.1:3100) 和 [音色工作台](http://127.0.0.1:3100/voice/desk)。只启动一个 Next.js 服务（127.0.0.1:3100）。首次打开音色工作台时按需加载 Python 工作进程，通过标准输入和输出管道交互，无额外 HTTP 端口。按 Ctrl+C 停止。默认是**本地模式**：只监听本机、免登录，不能使用 CAB 的在线数据源和 Muse 服务；AI 写稿走本机配置的连接器（见下文双模式）。

## 主力管线：workspace 工作区

首页即工作区入口。新建项目时选一个工作流模板，之后在 `/projects/[id]` 编辑：

| 工作流 | 适合 | 默认画幅/主题 |
| --- | --- | --- |
| AI 骚操作实战（ai-hack） | AI 工具玩法、Agent 自动化、录屏/Prompt 实操 | 16:9 · 极客霓虹 |
| AI 热点快报（ai-news） | 每天 1~3 条 AI 动态、截图聚光灯、数据横评 | 16:9 · 暖纸早报 |
| AI 双人吐槽对谈（ai-dialogue） | 双人音色对谈、主讲 + 吐槽位 | 16:9 · 终端黑客 |

制作流程：

1. **喂素材**：粘贴原文/链接（自动抓取标题与正文），上传截图、录屏；素材可经视觉模型自动标注内容与焦点。
2. **AI 分镜**：文本/多模态连接器按工作流蓝图生成分镜块（12 种 block：hook、stat-grid、pipeline、checklist、waveform、screencast、prompt、spotlight、compare、benchmark、dialogue、outro）。模型 JSON 有本地修复 + 一次自动修复重试。
3. **分镜审校**：生成结果先进入审校表（口播/强调/画面/预估时长），确认后才替换当前分镜，不直接覆盖。单块可重写、编排运镜与标注、调整包装（标题/封面）。
4. **配音**：Voice Studio 人物（`qwen:<id>`）或 macOS 系统语音。全片统一 mood/tempo/seed，短块与相邻块合并合成再切分，响度对齐并裁静音；字幕按朗读文本加权分段。合成结果落盘复用，预览与导出是同一份 WAV；人物重训或换模型后缓存自动失效（见 [voice-studio 同步规矩](docs/voice-studio-sync.md)）。
5. **预览与导出**：Remotion Player 实时预览（30fps，9:16 / 16:9）；导出是可取消的异步 job，产出 MP4 + 封面 PNG + SRT 字幕。缺素材/缺配音时导出明确报错并定位到块，不会产出静默坏片。

项目自动保存到本机文件（带 revision 校验与原子写），在 `projects/<project-id>/` 下：`project.json`、`assets/`、`voice/`、`exports/`。可用 `CAB_PROJECTS_DIR` 改位置。

## 辅助管线

以下入口不在首页导航里，直接访问路由（24fps，草稿手动保存到浏览器 IndexedDB，同一账号每个编辑器一个草稿位，换域名/端口不带入）：

| 管线 | 风格 | 入口 |
| --- | --- | --- |
| 资讯播报（news） | 橘子早报：主持人 + 截图标注；数据夜报：深色全屏信息画面 | [/news?style=brief](http://127.0.0.1:3100/news?style=brief) · [/news?style=signal](http://127.0.0.1:3100/news?style=signal) |
| 图文成片（studio） | 电影叙事：慢推与转场；写真画册：白边照片与题注 | [/studio?style=story](http://127.0.0.1:3100/studio?style=story) · [/studio?style=album](http://127.0.0.1:3100/studio?style=album) |
| 套图转视频（muse） | 分镜微动：选 CAB 套图，提交给外部 Muse 执行器 | [/muse](http://127.0.0.1:3100/muse) |

三条辅助管线与 workspace 共用：配音桥接与组级缓存（预览音频 = 导出音频）、统一导出 job（持久化、可取消、错误透传、真实阶段进度）、共享时间轴累积/字幕分段/letterbox 坐标修正（`web/src/lib/shared/`）。各自的数据模型与时长公式仍独立，见下文扩展设计。资讯流程细节见 [资讯工作室](docs/ai-news-studio.md)，Muse 任务接口见 [Muse 接口](docs/muse.md)。

## 本地 / 连接双模式

- **本地模式**（`pnpm dev`）：免登录，只监听 127.0.0.1。AI 连接器在本机配置（`/connectors` 页面），写稿、识图、配音、渲染全在本机。不要把免登录模式暴露到公网。
- **CAB 连接模式**（`pnpm dev:cab`）：默认读取相邻 CAB 仓库的 `.env.local`（可用 `CAB_ENV_FILE` 指定），登录后使用 CAB 数据源（Supabase/R2）与已配置的连接器，并可使用套图转视频。共用原有数据库和 R2，已有数据库无需重复执行历史迁移。

本地配音和渲染依赖运行服务的 Mac；Vercel 部署不能直接调用这台机器。迁移线上 Muse 前先将其任务接口地址指向可访问的 CAB Video 服务并核对令牌，见 [Muse 接口](docs/muse.md)。

## 安装与运行环境

- macOS、Node 22.15+、pnpm 10 和 Chrome。新环境先运行 `pnpm run setup` 安装 web 依赖。可用 `CAB_CHROME` 指定浏览器。
- [Voice Studio](voice-studio/README.md) 是独立仓库 joeywang310/voice-studio 的内嵌同步副本，**不要直接改 `voice-studio/` 里的代码**；同步流程、三份副本（独立仓库 / Mac mini 本机 / 内嵌）的规矩见 [docs/voice-studio-sync.md](docs/voice-studio-sync.md)。新机器需单独安装 Python 环境、模型和人物音频，这些本地资源不随 Git 分发；运行 `cd voice-studio && ./voice doctor --verify` 检查。未配置千问时可用 macOS 系统语音。可用 `CAB_VOICE_STUDIO_DIR` 指向别处的 voice-studio。
- 配音人物在音色工作台（`/voice/desk`）管理，修改后刷新视频编辑器即可选用。

## 缓存与任务目录

都在仓库根（已 gitignore，可用环境变量改位置）：

| 目录 | 内容 | 环境变量 |
| --- | --- | --- |
| `projects/` | workspace 项目（工程 JSON、素材、配音 WAV、导出成品） | `CAB_PROJECTS_DIR` |
| `.speech-cache/` | news/studio 配音组级缓存（7 天 TTL、512MB 上限，自动淘汰） | `CAB_SPEECH_CACHE_DIR` |
| `.cab-jobs/` | 导出 job 记录与临时产物（workspace 保留 24 小时，其余 1 小时） | `CAB_JOBS_DIR` |

渲染并发默认 1（`CAB_RENDER_CONCURRENCY` 可调，上限 4）；同一项目/编辑器同时只允许一个导出 job。

## 扩展设计

[目录定义](web/src/lib/catalog.ts) 登记全部工作流：workspace 三模板（蓝图细节在 [blueprints.ts](web/src/lib/workspace/blueprints.ts) 的 `WORKFLOWS`，含 AI 写稿 prompt、可用 block、主题）与 news/studio/muse 及其视觉 styles。共享纯逻辑在 [web/src/lib/shared/](web/src/lib/shared/)：时间轴累积、字幕分段与加权、letterbox 映射、SRT 生成、配音 signature、AI JSON 修复、job 状态判定——三条管线复用同一份，改一处三处生效，并有单测覆盖。

1. **新增 workspace 模板/主题**：在 `WORKFLOWS` 加蓝图（或在 `THEMES` 加主题），在 catalog 登记同名条目（单测会校验 ID 与 schema 一致），首页自动出现入口。
2. **新增 block 类型**：`schema.ts` 的 `blockTypeSchema` 加 ID，`motion-registry.ts` 登记元数据，`StudioMovie.tsx` 实现画面，蓝图 `allowedBlocks` 决定哪些模板可用。
3. **新增辅助风格**：在 catalog `styles` 登记稳定 ID 与所属工作流，加封面图，扩展相应 `model.ts` 校验、编辑器选项与 `movie.tsx` 画面组件；时间轴、配音、导出 job 直接复用。
4. **新增管线**：仅当输入结构根本不同才建独立数据模型与编辑页；时长公式可以自有，但帧累积、字幕、配音、job 必须走 shared 与 `lib/jobs.ts`，不要再复制一份。
5. **渲染脚本**在 `web/` 目录执行（[web/scripts](web/scripts)），bundle/渲染/进度协议共用 `render-common.mjs`；脚本通过 `--experimental-strip-types` 直接加载 TS 纯函数模块，被它们 import 的相对路径必须带 `.ts` 扩展名。

## 验证

```sh
pnpm lint
pnpm test    # 纯函数单测（node:test，零依赖）：时间轴/字幕/letterbox/signature/job/AI JSON
pnpm build
cd voice-studio
npm test
npm run test:studio
```

本机运行 `pnpm dev` 后，在另一个终端执行 `node --test test/voice.test.mjs` 可检查音色入口、音频分段读取与跨站限制。
