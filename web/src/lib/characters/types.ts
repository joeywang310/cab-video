export type CharacterImage = {
  id: string
  characterId: string
  mimeType: string
  sizeBytes: number
  width: number | null
  height: number | null
  /** 这张参考照的角度，例如「正脸」「半身」 */
  note: string
  /** 主参考照：排第一个发给模型，也是人物封面 */
  isPrimary: boolean
  /** 生成时是否发给模型 */
  included: boolean
  createdAt: string
  url: string
  thumbUrl: string
}

export type Character = {
  id: string
  name: string
  /** 固定外貌描述，每次生成拼在提示词前面 */
  description: string
  tags: string[]
  createdAt: string
  updatedAt: string
  images: CharacterImage[]
}

export const MAX_REFERENCE_IMAGES = 6

/** 参考照的发送顺序：主参考照在前，其余按上传时间 */
export function sortReferenceImages<T extends { isPrimary: boolean; createdAt: string }>(images: T[]): T[] {
  return [...images].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.createdAt.localeCompare(b.createdAt))
}

/**
 * 把输入框里的标签拆成数组。中英文逗号、顿号、分号、换行和空格都算分隔符，
 * 页面预览和服务端保存用同一个函数，看到的就是存进去的
 */
export function parseTags(value: string): string[] {
  return [...new Set(value.split(/[,，、;；\s]+/).map((t) => t.trim()).filter(Boolean))].slice(0, 20)
}
