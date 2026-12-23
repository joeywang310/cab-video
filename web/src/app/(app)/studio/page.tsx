import { Suspense } from 'react'
import { editorAccess } from '@/lib/access'
import { loadSeries } from '@/lib/series'
import { voices } from '@/lib/voice'
import { presignRead } from '@/lib/storage/r2'
import { demo, type Project } from '@/lib/studio/model'
import { Editor } from './editor'
type Props = { searchParams: Promise<{ series?: string; style?: string }> }
export default function Page(p: Props) {
  return (
    <Suspense fallback="准备分镜…">
      <Content {...p} />
    </Suspense>
  )
}
async function Content({ searchParams }: Props) {
  const { userId, supabase } = await editorAccess()
  const { series: id, style } = await searchParams
  const initial: Project = { ...demo, template: style === 'album' || (id && style !== 'story') ? 'album' : 'story' }
  const images: Record<string, string> = {}
  if (supabase) {
    const { data } = await supabase
      .from('assets')
      .select('id,thumb_key,r2_key')
      .eq('type', 'image')
      .order('created_at', { ascending: false })
      .limit(500)
      .throwOnError()
    await Promise.all(
      data.map(async (a) => {
        images[a.id] = await presignRead(a.thumb_key ?? a.r2_key)
      }),
    )
    if (id) {
      const series = await loadSeries(id)
      if (series.images.length) {
        initial.title = series.title.slice(0, 24)
        initial.voice = 'off'
        initial.scenes = series.images.slice(0, 12).map((a, i) => {
          images[a.assetId] = a.thumbUrl
          return { ...demo.scenes[i % 3], image: a.assetId, text: '' }
        })
      }
    }
  }
  const storageKey = 'video:studio:' + userId + ':' + (id || 'main')
  return (
    <Editor
      key={storageKey + initial.template}
      storageKey={storageKey}
      images={images}
      initial={initial}
      speakers={await voices()}
      local={process.platform === 'darwin' && !process.env.VERCEL}
    />
  )
}
