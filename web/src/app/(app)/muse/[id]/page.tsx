import { Suspense } from 'react'
import { loadSeries } from '@/lib/series'
import { listVideoJobs } from '@/lib/video/repo'
import { defaultVideoPrompt } from '@/lib/video/types'
import { VideoPanel } from './video-panel'
type Props = { params: Promise<{ id: string }> }
export default function Page(p: Props) {
  return (
    <Suspense fallback="加载视频任务…">
      <Content {...p} />
    </Suspense>
  )
}
async function Content({ params }: Props) {
  const { id } = await params
  const series = await loadSeries(id)
  return (
    <div className="max-w-5xl">
      <h1 className="mb-6">{series.title}</h1>
      <VideoPanel
        seriesId={id}
        images={series.images}
        defaultPrompt={defaultVideoPrompt(series.theme)}
        jobs={await listVideoJobs(id, series.title)}
      />
    </div>
  )
}
