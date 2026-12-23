# CAB Video

本地视频工作台。先按创作任务选工作流，再在同一制作方式下试不同的视觉风格。两个 Remotion 编辑器都能用 Voice Studio 人物配音，按实际语音时长安排画面并导出 MP4。

![工作台首页](docs/images/home.png)

## 本机启动

在本目录运行 `pnpm dev`，打开 [视频工作台](http://127.0.0.1:3100) 和 [音色工作台](http://127.0.0.1:3100/voice/desk)。只启动一个 Next.js 服务。首次打开音色工作台时按需加载 Python 工作进程，通过标准输入和输出管道交互，无额外 HTTP 端口。按 Ctrl+C 停止。默认只监听本机，不需要 CAB 账号，不能使用 CAB 的在线写稿和 Muse 服务。

| 工作流 | 大风格 | 小风格 | 入口 |
| --- | --- | --- | --- |
| 资讯播报 | Remotion | 橘子早报，有主持人和截图标注 | [/news?style=brief](http://127.0.0.1:3100/news?style=brief) |
| 资讯播报 | Remotion | 数据夜报，深色全屏信息画面 | [/news?style=signal](http://127.0.0.1:3100/news?style=signal) |
| 图文成片 | Remotion | 电影叙事，慢推和转场 | [/studio?style=story](http://127.0.0.1:3100/studio?style=story) |
| 图文成片 | Remotion | 写真画册，白边照片与题注 | [/studio?style=album](http://127.0.0.1:3100/studio?style=album) |
| 套图转视频 | Muse | 分镜微动，提交给外部执行器 | [/muse](http://127.0.0.1:3100/muse) |

试做一期资讯时，打开数据夜报，替换截图和口播，选择小柚，生成旁白并预览。导出完成后下载文件。配音人物在音色工作台管理，修改后刷新视频编辑器。草稿需手动保存，保存在当前浏览器的 IndexedDB，切换域名或端口不会带入旧 CAB 草稿。同一账号每个资讯编辑器只有一个草稿位，图文按套图区分，切换小风格共用草稿位。临时导出文件请及时下载。

## 安装与运行环境

- 本机使用 macOS、Node 22.15+、pnpm 10 和 Chrome。新环境先运行 `pnpm run setup` 安装 web 依赖。可用 CAB_CHROME 指定浏览器。
- [Voice Studio](voice-studio/README.md) 的源代码和本机运行资源已独立放入 voice-studio。新机器需单独安装 Python 环境、模型和人物音频。这些本地资源不随 Git 分发。运行 `cd voice-studio && ./voice doctor --verify` 检查。未配置千问时可用 macOS 系统语音。
- 停止本地模式后运行 `pnpm dev:cab`，默认读取相邻 CAB 的 .env.local，可通过 CAB_ENV_FILE 指定独立配置。登录后可使用 CAB 数据源和配置的写稿连接器。共用原有数据库和 R2，已有数据库无需重复执行历史迁移。
- 本地配音和渲染依赖运行服务的 Mac。Vercel 部署不能直接调用这台机器。迁移线上 Muse 前先将其任务接口地址指向可访问的 CAB Video 服务并核对令牌，见 [Muse 接口](docs/muse.md)。不要将免登录模式暴露到公网。

## 扩展设计

[目录定义](web/src/lib/catalog.ts) 中 workflow 决定输入与编辑步骤，family 表示制作方式，style 决定画面呈现。同一份资讯脚本可以换用两套版式，不必再次录入素材。首页读取目录展示入口，编辑器和渲染器显式实现对应模板。

1. **新增小风格**。在 styles 登记稳定 ID 和所属工作流，添加封面，扩展相应 model.ts 的模板校验、页面初始值和编辑器选项。在 movie.tsx 中根据模板选择画面组件。沿用原有时间轴、语音和导出任务。用相同草稿检查预览和实际导出的关键帧。
2. **新增工作流**。如果输入结构变化，例如从新闻段落变成多人对话，为它建立独立的数据校验、编辑页和时间轴。在 workflows 注册路由，补充模板、访问控制、预览和渲染入口。只在渲染方式变化时新增 family。
3. **共享能力**。[语音桥接](web/src/lib/studio/speech.ts) 通过本地 CLI 批量合成，不依赖音色工作台页面是否打开。音色管理、逐句编辑和试听由同一服务的 /voice 路由处理。[草稿](web/src/lib/draft.ts) 以不同键隔离编辑器。[渲染脚本](web/scripts) 在 web 目录执行。详细流程见 [资讯工作室](docs/ai-news-studio.md)。

## 验证

```sh
pnpm lint
pnpm build
cd voice-studio
npm test
npm run test:studio
```

本机运行 `pnpm dev` 后，在另一个终端执行 `node --test test/voice.test.mjs` 可检查音色入口、音频分段读取与跨站限制。
