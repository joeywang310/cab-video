import 'server-only'
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { makeThumbnail } from './thumbnail'
import { r2Env } from '@/lib/env'

let client: S3Client | undefined

function s3() {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY } = r2Env()
  client ??= new S3Client({
    region: 'auto',
    endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
  })
  return client
}

const bucket = () => r2Env().R2_BUCKET

/** 缩略图失败时仍保留原图，列表会自动回退。等两次写入都结束再处理失败清理。 */
export async function putImage(key: string, body: Uint8Array, contentType: string, thumbKey: string) {
  if (thumbKey === key) throw new Error('缩略图不能覆盖原图')
  const [original, thumbnail] = await Promise.allSettled([
    s3().send(new PutObjectCommand({ Bucket: bucket(), Key: key, Body: body, ContentType: contentType })),
    makeThumbnail(body).then((jpeg) =>
      s3().send(new PutObjectCommand({
        Bucket: bucket(),
        Key: thumbKey,
        Body: jpeg,
        ContentType: 'image/jpeg',
        CacheControl: 'private, max-age=3600',
      })),
    ),
  ])
  if (original.status === 'rejected') {
    if (thumbnail.status === 'fulfilled') await deleteObjects([thumbKey]).catch(() => {})
    throw original.reason
  }
  if (thumbnail.status === 'rejected') {
    console.warn('缩略图生成或上传失败', thumbKey, thumbnail.reason?.name)
    return null
  }
  return thumbKey
}

/**
 * 浏览器直传用的预签名 PUT 地址，文件不经过 Vercel（函数请求体上限 4.5MB）。
 * 签名包含 Content-Type 和 Content-Length，上传时必须完全一致。
 */
export async function presignUpload(
  key: string,
  contentType: string,
  contentLength?: number,
  /** 地址有效期，默认 10 分钟；大文件（视频）传得慢，调用方自己放宽 */
  expiresIn = 600,
) {
  return getSignedUrl(
    s3(),
    new PutObjectCommand({
      Bucket: bucket(),
      Key: key,
      ContentType: contentType,
      ...(contentLength !== undefined && { ContentLength: contentLength }),
    }),
    { expiresIn },
  )
}

const HOUR_MS = 3600_000

/**
 * 桶保持私有，查看时签发读取地址。
 * 签名时间取整到小时，同一小时内地址不变，浏览器能用缓存，页面轮询刷新时图片不会重新下载。
 * 有效期 2 小时，保证从现在起至少还有 1 小时可用。
 */
export async function presignRead(key: string, downloadName?: string) {
  const signingDate = new Date(Math.floor(Date.now() / HOUR_MS) * HOUR_MS)
  return getSignedUrl(
    s3(),
    new GetObjectCommand({
      Bucket: bucket(),
      Key: key,
      ...(downloadName && {
        ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
      }),
    }),
    { expiresIn: 7200, signingDate },
  )
}

/** 读取对象内容，用于把生成结果复制成人物参考照、或把参考照发给改图接口 */
export async function getObjectBytes(key: string): Promise<Uint8Array> {
  const res = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key }))
  if (!res.Body) throw new Error(`R2 对象 ${key} 没有内容`)
  return new Uint8Array(await res.Body.transformToByteArray())
}

/** 流式读取对象：打包下载时用，不把大文件整个读进内存 */
export async function getObjectStream(key: string): Promise<ReadableStream<Uint8Array>> {
  const res = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key }))
  if (!res.Body) throw new Error(`R2 对象 ${key} 没有内容`)
  return res.Body.transformToWebStream() as ReadableStream<Uint8Array>
}

export async function headObjectSize(key: string): Promise<number | null> {
  try {
    const res = await s3().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }))
    return res.ContentLength ?? null
  } catch {
    return null
  }
}

export async function deleteObjects(keys: string[]) {
  if (!keys.length) return
  await s3().send(
    new DeleteObjectsCommand({ Bucket: bucket(), Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true } }),
  )
}
