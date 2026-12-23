import { editorAccess } from '@/lib/access'
import { listAiProviders } from '@/lib/workspace/ai'

export async function GET() {
  await editorAccess()
  const [textProviders, visionProviders] = await Promise.all([
    listAiProviders('text'),
    listAiProviders('vision'),
  ])
  return Response.json(
    { textProviders, visionProviders },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
