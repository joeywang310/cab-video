import { readFile } from 'node:fs/promises'
import type { Show } from './model'

export async function withCards(show: Show): Promise<Show> {
  const cards = await Promise.all([readFile('public/news/duck.jpg'), readFile('public/news/bridge.jpg')])
  const targets = [
    [
      [30, 34],
      [20, 80],
      [51, 80],
    ],
    [
      [36, 45],
      [51, 80],
      [82, 80],
    ],
  ]
  return {
    ...show,
    items: show.items.map((item, i) => ({
      ...item,
      images: ['data:image/jpeg;base64,' + cards[i].toString('base64')],
      lines: item.lines.map((line, j) => ({ ...line, pointer: true, x: targets[i][j][0], y: targets[i][j][1] })),
    })),
  }
}
