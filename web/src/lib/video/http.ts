import 'server-only'

const NO_STORE = { 'Cache-Control': 'no-store' }

export function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE })
}

export function isUuid(id: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = (await request.json()) as unknown
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** 出错时只回简短原因，不带堆栈 */
export function serverError(e: unknown) {
  console.error('[agent api]', e)
  return json({ error: `服务端出错：${e instanceof Error ? e.message : String(e)}` }, 500)
}
