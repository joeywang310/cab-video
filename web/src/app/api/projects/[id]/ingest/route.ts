import { z } from 'zod'
import { editorAccess } from '@/lib/access'
import { getProject, updateProject } from '@/lib/workspace/store'

type Params = { params: Promise<{ id: string }> }

const bodySchema = z.object({
  url: z.string().trim().url(),
})

function stripHtml(html: string) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
  const ogDesc = html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)
  const authorMeta = html.match(/<meta[^>]+name=["']author["'][^>]+content=["']([^"']+)["']/i)

  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<\/(p|div|h1|h2|h3|h4|li|br|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  const title = (ogTitle?.[1] || titleMatch?.[1] || '').replace(/\s+/g, ' ').trim().slice(0, 160)
  const desc = ogDesc?.[1]?.trim() || ''
  const text = [desc, cleaned].filter(Boolean).join('\n\n').slice(0, 12000)
  return {
    title,
    author: authorMeta?.[1]?.trim() || '',
    text,
  }
}

export async function POST(request: Request, { params }: Params) {
  await editorAccess()
  const { id } = await params
  const project = await getProject(id)
  if (!project) return Response.json({ error: '项目不存在' }, { status: 404 })

  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: '请输入合法的 http/https 链接' }, { status: 400 })

  const target = new URL(parsed.data.url)
  if (!['http:', 'https:'].includes(target.protocol)) {
    return Response.json({ error: '仅支持 http 或 https 链接' }, { status: 400 })
  }
  if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0)/i.test(target.hostname)) {
    return Response.json({ error: '不允许抓取内网地址' }, { status: 400 })
  }

  try {
    let title = ''
    let author = target.hostname
    let text = ''

    // GitHub repository special fast path via GitHub API for clean README & stats
    const ghMatch = target.hostname === 'github.com' ? target.pathname.match(/^\/([^/]+)\/([^/]+)\/?$/) : null
    if (ghMatch) {
      const [, owner, repo] = ghMatch
      const [repoRes, readmeRes] = await Promise.all([
        fetch(`https://api.github.com/repos/${owner}/${repo}`, {
          headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'CAB-Video/2.0' },
          signal: AbortSignal.timeout(15_000),
        }),
        fetch(`https://raw.githubusercontent.com/${owner}/${repo}/HEAD/README.md`, {
          signal: AbortSignal.timeout(15_000),
        }),
      ])
      if (repoRes.ok) {
        const info = (await repoRes.json()) as {
          full_name?: string
          description?: string
          stargazers_count?: number
          language?: string
        }
        title = info.full_name || `${owner}/${repo}`
        author = `@${owner} · GitHub`
        const summaryHeader = [
          `项目：${title}`,
          info.description ? `简介：${info.description}` : '',
          info.stargazers_count ? `Stars：${info.stargazers_count}` : '',
          info.language ? `主语言：${info.language}` : '',
        ]
          .filter(Boolean)
          .join('\n')
        const readme = readmeRes.ok ? (await readmeRes.text()).slice(0, 10000) : ''
        text = `${summaryHeader}\n\n${readme}`.trim()
      }
    }

    if (!text) {
      const res = await fetch(target.toString(), {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9',
        },
        signal: AbortSignal.timeout(18_000),
        cache: 'no-store',
      })
      if (!res.ok) throw new Error(`抓取失败 HTTP ${res.status}`)
      const raw = await res.text()
      const parsedHtml = stripHtml(raw)
      title = parsedHtml.title
      author = parsedHtml.author || target.hostname
      text = parsedHtml.text
    }

    const updated = await updateProject(id, (current) => ({
      ...current,
      title: current.title.includes('· 202') && title ? title.slice(0, 60) : current.title,
      source: {
        url: target.toString(),
        sourceAuthor: author.slice(0, 80),
        fetchedTitle: title.slice(0, 160),
        rawText: text.slice(0, 18000),
        fetchedAt: new Date().toISOString(),
      },
    }))
    if (!updated) return Response.json({ error: '项目不存在' }, { status: 404 })

    return Response.json({ project: updated, fetchedChars: text.length })
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : '抓取失败，部分站点限制自动访问，请手动复制粘贴正文' },
      { status: 502 },
    )
  }
}
