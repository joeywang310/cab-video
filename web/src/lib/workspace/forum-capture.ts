import { chromium, type Page } from 'playwright-core'
import { homedir } from 'node:os'
import path from 'node:path'
import { shortlist, selectForumTopics, type ForumCandidate, type ForumJudge } from './forum-selection.ts'
import { dailyUrl, topicUrl, topReplies } from './forum.ts'

const blocked = '未读到帖子。请使用可见窗口完成站点验证，或手动上传截图。'

async function waitFor(page: Page, selector: string, interactive: boolean) {
  await page
    .locator(selector)
    .first()
    .waitFor({ timeout: interactive ? 120000 : 12000 })
    .catch(() => {
      throw new Error(blocked)
    })
  if (new URL(page.url()).origin !== 'https://linux.do') throw new Error(blocked)
}

// Capture only images already shown inside the selected post, excluding avatars,
// emoji, quoted replies and decorations. Use the inline image if no large version loads.
async function captureInline(page: Page, floor: number) {
  const images = page.locator('#post_' + floor + ' .cooked img:not(.emoji):not(.avatar)')
  const results: { label: string; bytes: Buffer }[] = []
  const total = Math.min(12, await images.count())
  for (let i = 0; i < total && results.length < 3; i++) {
    const img = images.nth(i)
    try {
      if (!(await img.isVisible())) continue
      const info = await img.evaluate((el) => {
        const image = el as HTMLImageElement
        const box = image.getBoundingClientRect()
        if (image.closest('aside,blockquote') || box.width < 200 || box.height < 96) return null
        return { alt: image.alt, link: image.closest('a.lightbox')?.getAttribute('href') }
      })
      if (!info) continue
      await img.scrollIntoViewIfNeeded({ timeout: 2500 })
      const label = (
        info.alt && !/^(image|图片|[a-f0-9]{16,}|.*\.(png|jpg|jpeg|webp))$/i.test(info.alt)
          ? info.alt
          : '第 ' + floor + ' 楼配图'
      ).slice(0, 48)
      let bytes: Buffer | undefined
      if (info.link) {
        const url = new URL(info.link, page.url())
        if (
          /^https:\/\/cdn[0-9]*\.ldstatic\.com\/original\/[a-zA-Z0-9/_.-]+\.(png|jpg|jpeg|webp)$/i.test(url.href)
        ) {
          const tab = await page.context().newPage()
          try {
            const response = await tab.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 8000 })
            if (response?.ok() && response.headers()['content-type']?.startsWith('image/')) {
              const full = tab.locator('img').first()
              const size = await full.evaluate(
                (el) => ({ w: (el as HTMLImageElement).naturalWidth, h: (el as HTMLImageElement).naturalHeight }),
                undefined,
                { timeout: 2500 },
              )
              const scale = Math.min(1, 1280 / size.w, 5000 / size.h)
              if (size.w > 0 && size.h > 0) {
                await tab.setViewportSize({
                  width: Math.round(size.w * scale),
                  height: Math.round(size.h * scale),
                })
                bytes = await tab.screenshot({ type: 'jpeg', quality: 92, timeout: 5000 })
              }
            }
          } catch {
            /* A missing lightbox must not lose the visible image. */
          } finally {
            await tab.close()
          }
        }
      }
      bytes ??= await img.screenshot({ type: 'jpeg', quality: 92, timeout: 3500 })
      results.push({ label, bytes })
    } catch {
      continue
    }
  }
  return results
}

async function readDiscussion(page: Page, url: string, interactive: boolean) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 })
  await waitFor(page, '#post_1 .cooked', interactive)
  await page
    .locator('#post_2 .cooked')
    .first()
    .waitFor({ timeout: 3500 })
    .catch(() => {})
  const title = (await page.locator('#topic-title h1').first().innerText({ timeout: 4000 })).trim().slice(0, 60)
  const rows = await page.locator('[id^="post_"]:has(.topic-body)').evaluateAll((posts) =>
    posts
      .filter((post) => /^post_\d+$/.test(post.id))
      .slice(0, 20)
      .map((post) => {
        const text = (post.querySelector<HTMLElement>('.cooked')?.innerText || '')
          .replace(/https?:\/\/\S+/g, '')
          .replace(/\s+/g, ' ')
          .trim()
        const count = post.querySelector(
          '.discourse-reactions-counter, .post-action-menu__like-count, .like-count, .like-count-button, .post-action-menu__like .d-button-label',
        )
        return {
          floor: Number(post.id.replace('post_', '')),
          text: text.slice(0, 100),
          likes: parseInt(count?.textContent?.trim() || '0', 10) || 0,
        }
      }),
  )
  const main = rows.find((r) => r.floor === 1)
  const replies = topReplies(rows)
  if (!main || !replies.length) throw new Error('未找到主楼或可读回复，请改用手动截图')
  return { title, main, replies, rows }
}

export async function readTopic(page: Page, url: string, interactive: boolean) {
  const { title, main, replies } = await readDiscussion(page, url, interactive)
  const shots = []
  for (const row of [main, ...replies]) {
    const article = page.locator('#post_' + row.floor)
    const target = article.locator('.topic-body').first()
    await target.scrollIntoViewIfNeeded({ timeout: 5000 })
    const rect = await target.boundingBox()
    if (!rect) throw new Error('无法定位截图区域')
    const offset = await page.evaluate(() => window.scrollY)
    const bytes = await page.screenshot({
      type: 'jpeg',
      quality: 90,
      clip: { x: rect.x, y: rect.y + offset, width: rect.width, height: Math.min(rect.height, 650) },
      fullPage: true,
    })
    const pictures = await captureInline(page, row.floor)
    shots.push({ ...row, likes: row.likes || undefined, bytes, pictures })
  }
  return { url, title, shots }
}

export async function captureForum(input: string[], interactive: boolean, judge?: ForumJudge) {
  const urls = [...new Set(input.map(topicUrl))]
  const context = await chromium.launchPersistentContext(path.join(homedir(), '.cab-video', 'linux-do-browser'), {
    ...(process.env.CAB_CHROME ? { executablePath: process.env.CAB_CHROME } : { channel: 'chrome' }),
    headless: !interactive,
    viewport: { width: 1360, height: 1050 },
    deviceScaleFactor: 2,
    acceptDownloads: false,
  })
  try {
    const page = context.pages()[0] ?? (await context.newPage())
    const reasons = new Map<string, string>()
    const errors: string[] = []
    if (!urls.length) {
      await page.goto(dailyUrl, { waitUntil: 'domcontentloaded', timeout: 30000 })
      await waitFor(page, '.topic-list-item a.title', interactive)
      const links = await page.locator('.topic-list-item:not(.pinned) a.title').evaluateAll((nodes) =>
        nodes.slice(0, 30).map((a) => ({
          url: (a as HTMLAnchorElement).href,
          title: (a.textContent || '').trim().slice(0, 150),
          tags: Array.from(a.closest('.topic-list-item')?.querySelectorAll('.discourse-tag, .category-name') ?? [])
            .map((tag) => tag.textContent)
            .join(' ')
            .slice(0, 120),
        })),
      )
      const rows = links.flatMap((link) => {
        try {
          return [{ ...link, url: topicUrl(link.url) }]
        } catch {
          return []
        }
      })
      if (!rows.length) throw new Error(blocked)
      const candidates: ForumCandidate[] = []
      for (const row of shortlist(rows)) {
        try {
          const { rows: posts, replies } = await readDiscussion(page, row.url, interactive)
          const body = (await page.locator('#post_1 .cooked').first().innerText({ timeout: 3000 }))
            .replace(/https?:\/\/\S+/g, '')
            .trim()
          const hasImage = (await page.locator('#post_1 .cooked img:not(.emoji):not(.avatar)').count()) > 0
          const repliesText = [
            ...new Set([...replies, ...posts.filter((p) => p.floor > 1)].map((r) => r.text).filter(Boolean)),
          ].slice(0, 6)
          candidates.push({
            ...row,
            body: body.length > 700 ? body.slice(0, 450) + '…' + body.slice(-250) : body,
            replies: repliesText,
            hasImage,
          })
        } catch (e) {
          if (page.isClosed() || (e instanceof Error && e.message === blocked)) throw e
          errors.push(row.title + ' 未读到完整讨论，已跳过')
        }
      }
      for (const pick of await selectForumTopics(candidates, judge)) {
        urls.push(pick.url)
        reasons.set(pick.url, pick.reason)
      }
      if (!urls.length)
        throw new Error(
          errors.length && !candidates.length
            ? errors.join('；')
            : '本次没有合适的争议、亮点或技术帖，可指定链接采集。',
        )
    }
    const topics = []
    for (const url of urls) {
      try {
        topics.push({ ...(await readTopic(page, url, interactive)), selectionReason: reasons.get(url) })
      } catch (e) {
        errors.push(url + ' ' + (e instanceof Error ? e.message : '采集失败'))
        if (page.isClosed() || errors.at(-1)?.includes(blocked)) break
      }
    }
    if (!topics.length) throw new Error(errors.join('；'))
    return { topics, errors }
  } finally {
    await context.close()
  }
}
