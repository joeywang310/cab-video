import { requireOwner } from './auth'
import { presignRead } from './storage/r2'
import { notFound } from 'next/navigation'
import { z } from 'zod'
export async function loadSeries(id: string) {
  if (!z.uuid().safeParse(id).success) notFound()
  const { supabase } = await requireOwner()
  const { data } = await supabase
    .from('series_shoots')
    .select('id,title,theme,params,jobs:generation_jobs(shot_index,assets(id,type,r2_key,thumb_key,created_at))')
    .eq('id', id)
    .maybeSingle()
    .throwOnError()
  if (!data) notFound()
  type Asset = { id: string; type: string; r2_key: string; thumb_key: string | null; created_at: string }
  const chosen: string[] = data.params?.finalIds ?? []
  const groups = new Map<number, Asset[]>()
  for (const job of data.jobs as { shot_index: number | null; assets: Asset[] }[]) {
    if (job.shot_index == null) continue
    const images = job.assets.filter((a) => a.type === 'image')
    if (images.length) groups.set(job.shot_index, [...(groups.get(job.shot_index) ?? []), ...images])
  }
  const images = await Promise.all(
    [...groups.entries()]
      .sort(([a], [b]) => a - b)
      .map(async ([shotIndex, assets]) => {
        const asset =
          assets.find((a) => chosen.includes(a.id)) ??
          assets.sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
        return { assetId: asset.id, shotIndex, thumbUrl: await presignRead(asset.thumb_key ?? asset.r2_key) }
      }),
  )
  return { title: String(data.title), theme: String(data.theme ?? ''), images }
}
