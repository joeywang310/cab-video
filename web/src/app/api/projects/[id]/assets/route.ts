import { imageSize } from 'image-size'
import { editorAccess } from '@/lib/access'
import { removeProjectAsset, saveProjectAsset } from '@/lib/workspace/store'

type Params = { params: Promise<{ id: string }> }

const MAX_BYTES = 200 * 1024 * 1024 // 200MB for local screencasts

export async function POST(request: Request, { params }: Params) {
  await editorAccess()
  const { id } = await params
  const form = await request.formData().catch(() => null)
  if (!form) return Response.json({ error: '请使用 multipart/form-data 上传素材' }, { status: 400 })
  const file = form.get('file')
  if (!(file instanceof File)) return Response.json({ error: '缺少 file 字段' }, { status: 400 })
  if (file.size <= 0 || file.size > MAX_BYTES) {
    return Response.json({ error: '素材文件需小于 200MB' }, { status: 413 })
  }

  const bytes = new Uint8Array(await file.arrayBuffer())
  const parsePosInt = (v: FormDataEntryValue | null) => {
    const n = Number(v)
    return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined
  }
  const parsePosFloat = (v: FormDataEntryValue | null) => {
    const n = Number(v)
    return Number.isFinite(n) && n > 0 ? Number(n.toFixed(2)) : undefined
  }
  let width = parsePosInt(form.get('width'))
  let height = parsePosInt(form.get('height'))
  const durationSec = parsePosFloat(form.get('durationSec'))

  if (file.type.startsWith('image/') && (!width || !height)) {
    try {
      const dim = imageSize(bytes)
      width = dim.width
      height = dim.height
    } catch {
      // ignore
    }
  }

  try {
    const result = await saveProjectAsset(id, {
      name: file.name || 'asset',
      mimeType: file.type || 'application/octet-stream',
      bytes,
      width,
      height,
      durationSec,
    })
    return Response.json(result, { status: 201 })
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : '保存素材失败' }, { status: 400 })
  }
}

export async function DELETE(request: Request, { params }: Params) {
  await editorAccess()
  const { id } = await params
  const assetId = new URL(request.url).searchParams.get('assetId')
  if (!assetId) return Response.json({ error: '缺少 assetId' }, { status: 400 })
  try {
    const project = await removeProjectAsset(id, assetId)
    return Response.json({ project })
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : '删除失败' }, { status: 400 })
  }
}
