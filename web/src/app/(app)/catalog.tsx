'use client'
import Link from 'next/link'
import { useState } from 'react'
import { ArrowUpRight, Layers, AudioLines, Newspaper, Film, Images, Users, Zap } from 'lucide-react'
import { families, styles, workflows, workspaceWorkflowIds, type WorkflowKey } from '@/lib/catalog'
const icons: Record<WorkflowKey, typeof Zap> = {
  'ai-hack': Zap,
  'ai-news': Newspaper,
  'ai-dialogue': Users,
  'linux-daily': Newspaper,
  news: Newspaper,
  studio: Images,
  muse: Film,
}
export function Catalog({ offline }: { offline: boolean }) {
  const [active, setActive] = useState<string>('all')
  return (
    <div className="max-w-7xl">
      <section className="mb-8 flex flex-wrap items-center justify-between gap-5 rounded-3xl bg-[#1b1b30] px-7 py-9 text-white sm:px-11">
        <div>
          <div className="mb-4 flex items-center gap-2 text-xs tracking-[.18em] text-[#d4f583]">
            <Layers size={16} />
            CAB VIDEO　 /　 {offline ? '本地模式' : 'CAB 连接模式'}
          </div>
          <h1 className="mb-3">这次想做什么视频？</h1>
          <p className="text-sm text-[#c0c0d1]">选择工作流和画面风格，打开可编辑的示例。配音可使用本机的千问音色。</p>
        </div>
        <div className="flex h-24 items-center gap-1.5 overflow-hidden" aria-hidden>
          {Array.from({ length: 37 }, (_, i) => (
            <span
              key={i}
              className="w-1.5 rounded-full"
              style={{
                height: Math.round(10 + Math.abs(Math.sin(i * 0.47) * Math.sin(i * 0.13)) * 84),
                background: i < 21 ? '#ccf48c' : '#9285fa',
              }}
            />
          ))}
        </div>
      </section>
      <div className="mb-7 flex flex-wrap items-center gap-2">
        <button className={active === 'all' ? 'btn-primary' : 'btn'} onClick={() => setActive('all')}>
          全部工作流
        </button>
        {Object.entries(workflows).map(([id, w]) => {
          const Icon = icons[id as WorkflowKey]
          return (
            <button key={id} className={active === id ? 'btn-primary' : 'btn'} onClick={() => setActive(id)}>
              <Icon size={16} />
              {w.name}
            </button>
          )
        })}
      </div>
      {(active === 'all' || (workspaceWorkflowIds as readonly string[]).includes(active)) && (
        <section className="mb-9">
          <h2 className="mb-4 flex items-center gap-3 text-xl font-bold">
            工作区
            <span className="text-sm font-normal text-neutral-500">素材 → AI 分镜 → 审校 → 配音 → 预览 → 导出</span>
          </h2>
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
            {workspaceWorkflowIds
              .filter((id) => active === 'all' || active === id)
              .map((id) => {
                const wf = workflows[id]
                const Icon = icons[id]
                return (
                  <Link
                    key={id}
                    href={wf.route}
                    className="card group overflow-hidden transition hover:-translate-y-1 hover:shadow-lg"
                  >
                    <div className="grid aspect-video place-items-center bg-[#1b1b30] text-[#d4f583]">
                      <Icon size={56} />
                    </div>
                    <div className="p-5">
                      <div className="mb-2 text-xs font-medium text-primary">工作区 · Remotion</div>
                      <div className="flex items-center justify-between text-lg font-semibold">
                        {wf.name}
                        <ArrowUpRight size={19} />
                      </div>
                      <p className="mt-2 text-sm text-neutral-500">{wf.description}</p>
                    </div>
                  </Link>
                )
              })}
          </div>
        </section>
      )}
      {Object.entries(families).map(([family, name]) => {
        const list = styles.filter(
          (style) => workflows[style.workflow].family === family && (active === 'all' || active === style.workflow),
        )
        return list.length ? (
          <section key={family} className="mb-9">
            <h2 className="mb-4 flex items-center gap-3 text-xl font-bold">
              {name}
              <span className="text-sm font-normal text-neutral-500">{list.length} 种风格</span>
            </h2>
            <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
              {list.map((style) => {
                const wf = workflows[style.workflow]
                return (
                  <Link
                    key={style.id}
                    href={wf.route + '?style=' + style.id}
                    className="card group overflow-hidden transition hover:-translate-y-1 hover:shadow-lg"
                  >
                    {family === 'remotion' ? (
                      <div
                        className="aspect-video bg-cover bg-center"
                        style={{ backgroundImage: 'url(/covers/' + style.id + '.jpg)' }}
                      />
                    ) : (
                      <div className="grid aspect-video place-items-center bg-gradient-to-br from-indigo-950 to-violet-500 text-white">
                        <Film size={56} />
                      </div>
                    )}
                    <div className="p-5">
                      <div className="mb-2 text-xs font-medium text-primary">{wf.name}</div>
                      <div className="flex items-center justify-between text-lg font-semibold">
                        {style.name}
                        <ArrowUpRight size={19} />
                      </div>
                      <p className="mt-2 text-sm text-neutral-500">{style.detail}</p>
                    </div>
                  </Link>
                )
              })}
            </div>
          </section>
        ) : null
      })}
      <div className="flex items-center gap-3 border-t py-6 text-sm text-neutral-500">
        <AudioLines size={20} />
        在音色工作台训练或导入人物，刷新视频编辑器后即可在声音列表中选用。
      </div>
    </div>
  )
}
