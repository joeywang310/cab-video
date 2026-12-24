# Voice Studio 单一来源与同步规矩

`voice-studio/` 是独立仓库 [joeywang310/voice-studio](https://github.com/joeywang310/voice-studio)
的一份**内嵌同步副本**，不是在本仓库里开发的代码。cab-video 通过本地 CLI
（`./voice batch` / `./voice voices`）和 `/voice` 路由的 Python 工作进程调用它；
定位逻辑只有一处：`web/src/lib/studio/speech.ts` 的 `voiceStudioRoot()`
（默认仓库根的 `voice-studio/`，可用 `CAB_VOICE_STUDIO_DIR` 覆盖）。

## 三份并存，各自的角色

| 副本 | 角色 | 规矩 |
| --- | --- | --- |
| 独立仓库 joeywang310/voice-studio | **代码的单一来源** | 所有 voice-studio 代码改动先在这里提交，再同步进 cab-video；不要反向把内嵌副本的改动当源头 |
| Mac mini 本机版 | **运行实例与数据权威** | 日常训练/配音在这台机器上跑；人物档案、参考音、模型权重以本机为准，不进任何 git 仓库。代码若与独立仓库不一致，以本机实际能跑的版本为准并尽快回同步到独立仓库 |
| cab-video 内嵌副本 `voice-studio/` | **只读快照** | 只接受整份同步，不做局部手改；发现 bug 回独立仓库修，再同步。模型/人物数据不随同步进出 |

## 当前同步基线

- 内嵌副本的 `package.json` 版本：**2.0.0**（2026-12-24 核对）。
- 对应的独立仓库提交号：**未知**。副本内没有 VERSION 文件或提交标记，
  cab-video 初始提交 e29ea1d 引入时也未记录来源提交，无法从本仓库反推。
- 核对方法：在独立仓库检出候选提交，与内嵌副本做文件级 diff
  （排除下文的本地数据目录），无差异的提交即基线；确认后把提交号补记到本节，
  之后每次同步都更新这一行。

## 同步流程（独立仓库 → 内嵌副本）

1. 在独立仓库确认要同步的提交，工作区干净。
2. 把代码同步到 `voice-studio/`，**排除本地数据与运行产物**：
   `models/`、`audio/`（含 `audio/characters/` 人物档案与参考音）、
   `.venv/`、`node_modules/`、`.cache/`、`__pycache__/`、`*.log`、
   `.env*`、`*.key`、`*.token`。这些目录在内嵌副本的 `.gitignore` 里，
   同步时既不要带入、也不要删除本机已有的。
3. 同步后验证：
   - `cd voice-studio && ./voice doctor --verify`
   - `cd voice-studio && npm test && npm run test:studio`
   - 回到仓库根跑 `pnpm lint && pnpm test && pnpm build`，
     并实际合成一小段配音确认桥接（`./voice batch`）可用。
4. 更新上文「当前同步基线」的版本与提交号，和同步改动同一个提交。

## 配音缓存如何感知版本变化

配音 signature / cache key 里包含 voice-studio revision
（`voiceStudioRevision()`，见 `web/src/lib/studio/speech.ts`），由三部分组成：

- 内嵌副本 `package.json` 的 version；
- 本机 `voice-studio/models/` 下的模型目录名（模型身份）；
- 人物档案哈希：`audio/characters/<id>/profile.json` + `speaker.npy`
  （内置音色用 `voices.json` 对应条目）。

因此重新训练人物、换模型权重或同步新版 voice-studio 后，旧缓存自动失效、
重新合成，不会拿旧音色凑数。revision 只由文件内容决定、不用时间戳，
文件不变则 signature 不变。读不到任何标记时用稳定占位常量
`VOICE_STUDIO_REVISION_PLACEHOLDER`（`web/src/lib/shared/signature.ts`）；
若将来同步了无版本标记变化的新副本，需手动 bump 该常量。

注意：人物与模型数据在 mini 本机、代码在独立仓库——在 mini 上重训人物
不需要同步代码，revision 会通过档案哈希自动变化；反之同步代码时
不要覆盖 mini 本机的 `audio/` 与 `models/`。
