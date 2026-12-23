/** 64×64 纯蓝 PNG，识图测试用，不依赖外网 */
export const TEST_IMAGE_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAT0lEQVR42u3PQQkAAAgEsEtiMLMb' +
  'xgi+hcEKLNXzWgQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE' +
  'LgtbJkE8luPvCgAAAABJRU5ErkJggg=='

export const TEST_IMAGE_DATA_URL = `data:image/png;base64,${TEST_IMAGE_BASE64}`

export const TEST_IMAGE_QUESTION = '这张图是什么颜色？只回答颜色名。'

/** 答对颜色才算真的看到了图片，有的模型收到图片不报错但会无视它 */
export function sawTestImage(reply: string) {
  return /蓝|blue/i.test(reply)
}
