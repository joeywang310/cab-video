import sharp from 'sharp'

/** 与浏览器直传一致，长边最多 480px，透明部分铺白。 */
export async function makeThumbnail(bytes: Uint8Array) {
  return sharp(bytes, { limitInputPixels: 64_000_000 })
    .autoOrient()
    .resize(480, 480, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#fff' })
    .jpeg({ quality: 80 })
    .toBuffer()
}
