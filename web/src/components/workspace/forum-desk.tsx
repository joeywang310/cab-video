'use client'
import Image from 'next/image'
import { useState } from 'react'
import { blankTopic, dailyUrl } from '@/lib/workspace/forum'
import type { VideoProject, ForumTopic, ForumVisual } from '@/lib/workspace/schema'

export function ForumDesk({
  project,
  assets,
  busy,
  change,
  run,
  compose,
}: {
  project: VideoProject
  assets: Record<string, string>
  busy: boolean
  change: (topics: ForumTopic[]) => void
  run: (
    input: { urls: string[]; interactive: boolean } | { file: File; i: number; j: number; picture?: boolean },
  ) => Promise<void>
  compose: () => void
}) {
  const [links, setLinks] = useState('')
  const [interactive, setInteractive] = useState(true)
  const topics = project.forumTopics ?? []
  function patch(i: number, fields: Partial<ForumTopic>) {
    change(topics.map((t, k) => (i === k ? { ...t, ...fields } : t)))
  }
  function updatePictures(i: number, j: number, forumVisuals: ForumVisual[]) {
    patch(i, { shots: topics[i].shots.map((shot, k) => (j === k ? { ...shot, forumVisuals } : shot)) })
  }
  return (
    <fieldset disabled={busy} className="space-y-4 min-w-0">
      <section className="rounded-2xl bg-[#17191e] p-6 text-white">
        <div className="flex flex-wrap gap-3 items-center justify-between">
          <strong className="text-xl">
            <span className="text-amber-400">LINUX DO</span>　每日热帖
          </strong>
          <span className="font-mono text-sm text-amber-300">{project.dateLabel}</span>
        </div>
        <p className="my-3 text-sm text-neutral-300">
          约 2 分 30 秒　 ·　 01 选帖　 /　 02 核对主楼和热评　 /　 03 生成分镜　 /　 04 配音导出
        </p>
        <textarea
          className="w-full rounded-xl bg-white/10 p-3 text-sm"
          rows={3}
          placeholder="留空精选最多 3 帖，优先真实争议、吸睛看点或硬核技术，或每行粘贴一个帖子链接，最多 5 条"
          value={links}
          onChange={(e) => setLinks(e.target.value)}
        />
        <div className="mt-3 flex flex-wrap items-center gap-4 text-sm">
          <button
            className="rounded-lg bg-amber-400 px-4 py-2 font-bold text-black"
            onClick={() => void run({ urls: links.split(/\s+/).filter(Boolean), interactive })}
          >
            {links.trim() ? '采集指定帖子' : '采集今日日榜'}
          </button>
          <label>
            <input type="checkbox" checked={interactive} onChange={(e) => setInteractive(e.target.checked)} />{' '}
            打开采集浏览器
          </label>
          <a className="underline" href={dailyUrl} target="_blank" rel="noreferrer">
            查看日榜 ↗
          </a>
          <button disabled={topics.length >= 5} onClick={() => change([...topics, blankTopic()])}>
            ＋ 手动添加帖子
          </button>
        </div>
        <p className="mt-4 text-xs leading-6 text-neutral-300">
          自动选帖会将候选标题、标签和主楼及评论摘录交给默认文本模型，模型不可用时按本地规则筛选。建议选 3
          帖，口播合计约 650～750 字。首次访问可在独立 Chrome 窗口完成验证，最长等待 2
          分钟。仅采集公开内容，按首屏已加载的前 20
          楼中可见的点赞数选评，同赞优先靠前楼层。长帖截取顶部。展开讲解配图可调整出现时间和焦点，按出现位置播放。核对摘录和敏感信息后再导出。
        </p>
      </section>
      {topics.map((topic, i) => (
        <section key={i} className="card space-y-4 p-5">
          {topic.selectionReason && (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">{topic.selectionReason}</p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <b className="font-mono">0{i + 1}</b>
            <input
              className="input flex-1"
              placeholder="帖子标题"
              maxLength={60}
              value={topic.title}
              onChange={(e) => patch(i, { title: e.target.value })}
            />
            <input
              className="input flex-1"
              placeholder="https://linux.do/t/…"
              maxLength={1000}
              value={topic.url}
              onChange={(e) => patch(i, { url: e.target.value })}
            />
            <button
              className="text-xs"
              onClick={() =>
                patch(i, {
                  shots:
                    topic.shots.length === 3
                      ? topic.shots.slice(0, 2)
                      : [...topic.shots, { text: '', assetId: '' }],
                })
              }
            >
              {topic.shots.length === 3 ? '只留一条热评' : '＋ 第二条热评'}
            </button>
            <button className="text-xs text-red-600" onClick={() => change(topics.filter((_, k) => i !== k))}>
              移除帖子
            </button>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            {topic.shots.map((s, j) => (
              <div key={j} className="space-y-2 rounded-xl bg-neutral-50 p-3">
                <b className="text-sm">
                  {j ? '热评 ' + j : '主楼'}　{s.floor ? '#' + s.floor : ''}{' '}
                  {s.likes != null ? s.likes + ' 赞' : ''}
                </b>
                <label
                  className="flex h-44 cursor-pointer items-center justify-center rounded-lg border border-dashed border-neutral-300 text-sm text-neutral-500"
                  title="点击上传或替换截图"
                >
                  {assets[s.assetId] ? (
                    <Image
                      unoptimized
                      width={500}
                      height={300}
                      alt="楼层截图"
                      className="h-full w-full object-contain"
                      src={assets[s.assetId]}
                    />
                  ) : (
                    '＋ 上传截图'
                  )}
                  <input
                    className="hidden"
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (file) void run({ file, i, j })
                      e.target.value = ''
                    }}
                  />
                </label>
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-medium">
                    <span>讲解配图 · {s.forumVisuals?.length ?? 0}/6</span>
                    {(s.forumVisuals?.length ?? 0) < 6 && (
                      <label className="cursor-pointer text-primary">
                        ＋ 添加效果截图
                        <input
                          type="file"
                          className="hidden"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => {
                            const file = e.target.files?.[0]
                            if (file) void run({ file, i, j, picture: true })
                            e.target.value = ''
                          }}
                        />
                      </label>
                    )}
                  </div>
                  {s.forumVisuals?.map((v, n, all) => {
                    const adjust = (fields: Partial<ForumVisual>) =>
                      updatePictures(
                        i,
                        j,
                        all.map((x, k) => (k === n ? { ...x, ...fields } : x)),
                      )
                    return (
                      <details key={v.assetId + '-' + n} className="rounded-lg border bg-white p-2 text-xs">
                        <summary className="cursor-pointer">
                          <Image
                            width={70}
                            height={46}
                            unoptimized
                            alt="配图"
                            src={assets[v.assetId]}
                            className="mr-2 inline-block h-12 w-16 object-contain"
                          />
                          {v.label || '效果截图'}
                        </summary>
                        <input
                          className="input my-2 text-xs"
                          maxLength={48}
                          value={v.label}
                          placeholder="画面说明"
                          onChange={(e) => adjust({ label: e.target.value })}
                        />
                        {(['at', 'zoom', 'x', 'y'] as const).map((key) => {
                          const asset = project.assets.find((a) => a.id === v.assetId)
                          const long = asset?.width && asset?.height && asset.height > 1.6 * asset.width
                          const val =
                            v[key] ??
                            { at: 0.26 + (0.74 * n) / all.length, zoom: 1, x: 0.5, y: long ? 0 : 0.5 }[key]
                          return (
                            <label key={key} className="flex items-center gap-2 py-1">
                              {{ at: '出现位置', zoom: '画面放大', x: '水平焦点', y: '垂直焦点' }[key]}
                              <input
                                className="min-w-0 flex-1"
                                type="range"
                                min={key === 'zoom' ? 1 : 0}
                                max={key === 'zoom' ? 4 : key === 'at' ? 0.98 : 1}
                                step={0.01}
                                value={val}
                                onChange={(e) => adjust({ [key]: Number(e.target.value) })}
                              />
                              {key === 'zoom' ? val.toFixed(2) + '×' : Math.round(val * 100) + '%'}
                            </label>
                          )
                        })}
                        <div className="my-2 flex justify-between">
                          <button
                            disabled={all.length >= 6}
                            onClick={() =>
                              updatePictures(i, j, [
                                ...all.slice(0, n + 1),
                                { ...v, at: undefined },
                                ...all.slice(n + 1),
                              ])
                            }
                          >
                            复制为局部特写
                          </button>
                          <button
                            className="text-red-600"
                            onClick={() =>
                              updatePictures(
                                i,
                                j,
                                all.filter((_, k) => k !== n),
                              )
                            }
                          >
                            移除
                          </button>
                        </div>
                      </details>
                    )
                  })}
                </div>
                <textarea
                  className="input w-full text-sm"
                  rows={4}
                  maxLength={180}
                  placeholder="摘录或概括这段内容，用于口播"
                  value={s.text}
                  onChange={(e) =>
                    patch(i, {
                      shots: topic.shots.map((row, k) => (k === j ? { ...row, text: e.target.value } : row)),
                    })
                  }
                />
              </div>
            ))}
          </div>
        </section>
      ))}
      {topics.length > 0 ? (
        <button className="btn-primary" onClick={compose}>
          生成固定分镜 · {topics.length} 帖 / {topics.reduce((n, t) => n + t.shots.length, 2)} 镜 →
        </button>
      ) : null}
    </fieldset>
  )
}
