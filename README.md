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
| linux.do每日热帖（linux-daily） | 日榜或指定帖子、主楼与高赞评论截图、固定分镜 | 16:9 · 墨黑琥珀 |

### linux.do每日热帖

每天新建一期，日期取本机日期。点击「采集今日日榜」从最多 30 条非置顶话题中初筛，读取最多 8 个候选的主楼和回复，用默认文本模型按真实争议、吸睛看点或硬核技术选出最多 3 条。模型不可用时用本地规则筛选。选题提示词见 `web/src/lib/workspace/forum-selection.ts`。也可每行粘贴一个原帖链接（最多五个）。独立 Chrome 使用本机 `~/.cab-video/linux-do-browser` 保存站点状态，遇到验证请在窗口内完成，勿登录含私密内容的账号。采集受站点访问条件影响，也可以点击「手动添加帖子」并上传截图。

核对每帖标题、链接、主楼和一到两条热评。采集器会尝试从每层正文提取最多 3 张配图，跳过头像、表情和引用。选帖页可以为主楼和回复分别添加讲解截图，每层至多 6 个镜头。展开配图可以修改说明、出现时间（按所在分镜时长的百分比）、放大倍数和水平、垂直焦点。长图默认展示顶部，复制为局部特写后可移动焦点展示不同位置。已生成分镜时，同一楼层截图对应的配图调整会同步到预览，无需重新生成口播。

自动采集仅比较已加载的前 20 个楼层，可见赞数相同时优先靠前的回复。长帖取上部截图，初稿取前 100 字，遇到免责声明、长代码、截断或敏感信息需要编辑摘录或替换截图。生成分镜后逐段核对口播，选择声音并预览，再导出 MP4、封面和字幕。热帖模板使用本机 CAB Voice 人物，默认优先小柚。每期按约 150 秒分配口播，主楼比评论多分配一半篇幅，原始摘录保留在选帖页。合成后以音轨和停顿为准，超出 120～180 秒会提示补充或删减内容，调整后可重新导出。发布简介可以复制按当前时间轴生成的章节和原帖链接。重新生成会替换手改口播，建议每期单建工程。目前由用户每天触发，未配置定时任务。

### 通用制作流程


1. **喂素材**：粘贴原文/链接（自动抓取标题与正文），上传截图、录屏；素材可经视觉模型自动标注内容与焦点。
2. **AI 分镜**：文本/多模态连接器按工作流蓝图生成分镜块（12 种 block：hook、stat-grid、pipeline、checklist、waveform、screencast、prompt、spotlight、compare、benchmark、dialogue、outro）。模型 JSON 有本地修复 + 一次自动修复重试。
3. **分镜审校**：生成结果先进入审校表（口播/强调/画面/预估时长），确认后才替换当前分镜，不直接覆盖。单块可重写、编排运镜与标注、调整包装（标题/封面）。
4. **配音**：CAB Voice 人物（`qwen:<id>`）或 macOS 系统语音。全片统一 mood/tempo/seed，短块与相邻块合并合成再切分，响度对齐并裁静音；字幕按朗读文本加权分段。合成结果落盘复用，预览与导出是同一份 WAV；人物重训或换模型后缓存自动失效。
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
- CAB Voice 是本项目的本地配音模块。Python 合成和人物训练在 [voice/](voice/)，音色工作台页面在 [web/voice/](web/voice/)。两者由 CAB Video 统一启动，无需单独启动配音服务。
- 本地千问配音需要 Apple Silicon 和 Python 3.12。模型、人物和参考音频不随 Git 分发。新机先从备份恢复 `voice/audio/`（包括 references、yuzu、offline、characters 和 video）及 `voice/models/`。未配置时可使用 macOS 系统语音。
- 配音人物在音色工作台（`/voice/desk`）管理，修改后刷新视频编辑器即可选用。

在仓库根目录用 uv 安装本地配音环境并检查资源。

```sh
uv venv --python 3.12 voice/.venv
uv pip install --python voice/.venv/bin/python -r voice/requirements-mac.txt
pnpm voice doctor --verify
pnpm voice voices
```

若缺少模型，可执行 `voice/.venv/bin/python voice/restore_model.py` 恢复基础模型，加 `--design` 恢复声音设计模型。替换合成算法时更新 `voice/version.json` 以刷新配音缓存。

## 缓存与任务目录

都在仓库根（已 gitignore，可用环境变量改位置）：

| 目录 | 内容 | 环境变量 |
| --- | --- | --- |
| `projects/` | workspace 项目（工程 JSON、素材、配音 WAV、导出成品） | `CAB_PROJECTS_DIR` |
| `.speech-cache/` | news/studio 配音组级缓存（7 天 TTL、512MB 上限，自动淘汰） | `CAB_SPEECH_CACHE_DIR` |
| `.cab-jobs/` | 导出 job 记录与临时产物（workspace 保留 24 小时，其余 1 小时） | `CAB_JOBS_DIR` |

渲染并发默认 1（`CAB_RENDER_CONCURRENCY` 可调，上限 4）；同一项目/编辑器同时只允许一个导出 job。

## 扩展设计

[目录定义](web/src/lib/catalog.ts) 登记全部工作流：workspace 四模板（蓝图细节在 [blueprints.ts](web/src/lib/workspace/blueprints.ts) 的 `WORKFLOWS`，含 AI 写稿 prompt、可用 block、主题）与 news/studio/muse 及其视觉 styles。共享纯逻辑在 [web/src/lib/shared/](web/src/lib/shared/)：时间轴累积、字幕分段与加权、letterbox 映射、SRT 生成、配音 signature、AI JSON 修复、job 状态判定——三条管线复用同一份，改一处三处生效，并有单测覆盖。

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
PYTHONPATH=voice voice/.venv/bin/python -m unittest discover -s test -p test_voice.py
pnpm voice doctor --verify
```

本机运行 `pnpm dev` 后，在另一个终端执行 `node --test test/voice.test.mjs` 可检查音色入口、音频分段读取与跨站限制。

开启本地千问后，用 `CAB_TEST_TTS=1 node --test test/voice.test.mjs` 额外验证每日热帖的合成和缓存复用。测试自动清理临时项目。
