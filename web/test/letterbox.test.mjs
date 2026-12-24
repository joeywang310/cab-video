import assert from 'node:assert/strict'
import test from 'node:test'
import {
  calloutBoxRect,
  containRect,
  imageSizeFromBytes,
  imageSizeFromDataUrl,
  mapBoxPointToImage,
  mapImagePointToBox,
} from '../src/lib/shared/letterbox.ts'

test('containRect letterboxes a wide image in a tall box', () => {
  // 562x443 box, 16:9 image: full width, height scaled, centered vertically.
  const rect = containRect(562, 443, 1920, 1080)
  assert.equal(rect.leftPct, 0)
  assert.equal(rect.widthPct, 100)
  assert.ok(rect.heightPct < 100)
  assert.ok(Math.abs(rect.topPct - (100 - rect.heightPct) / 2) < 1e-9)
})

test('containRect pillarboxes a tall image in a wide box', () => {
  const rect = containRect(1280, 720, 720, 1280)
  assert.equal(rect.topPct, 0)
  assert.equal(rect.heightPct, 100)
  assert.ok(rect.widthPct < 100)
  assert.ok(Math.abs(rect.leftPct - (100 - rect.widthPct) / 2) < 1e-9)
})

test('containRect falls back to the full box without image size', () => {
  const full = { leftPct: 0, topPct: 0, widthPct: 100, heightPct: 100 }
  assert.deepEqual(containRect(562, 443), full)
  assert.deepEqual(containRect(562, 443, null, null), full)
  assert.deepEqual(containRect(562, 443, 562, 443), full)
  assert.deepEqual(containRect(0, 443, 100, 100), full)
})

test('image/box point mapping round-trips and clamps margin clicks', () => {
  const rect = containRect(562, 443, 1920, 1080)
  const boxPoint = mapImagePointToBox(50, 50, rect)
  assert.deepEqual(boxPoint, { xPct: 50, yPct: 50 })
  const corner = mapImagePointToBox(100, 100, rect)
  assert.equal(corner.xPct, 100)
  assert.ok(corner.yPct < 100) // bottom letterbox margin below the image
  assert.deepEqual(mapBoxPointToImage(boxPoint.xPct, boxPoint.yPct, rect), { xPct: 50, yPct: 50 })
  // Click in the top margin clamps to the image edge.
  assert.equal(mapBoxPointToImage(50, 0, rect).yPct, 0)
})

function pngBytes(width, height) {
  const buf = Buffer.alloc(24)
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  return buf
}

function jpegBytes(width, height) {
  // SOI + APP0 segment + SOF0 segment carrying the dimensions.
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, ...new Array(14).fill(0)])
  const sof = Buffer.alloc(11)
  sof.set([0xff, 0xc0, 0x00, 0x11, 0x08], 0)
  sof.writeUInt16BE(height, 5)
  sof.writeUInt16BE(width, 7)
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof])
}

test('imageSizeFromBytes reads PNG and JPEG headers', () => {
  assert.deepEqual(imageSizeFromBytes(pngBytes(1920, 1080)), { width: 1920, height: 1080 })
  assert.deepEqual(imageSizeFromBytes(jpegBytes(562, 443)), { width: 562, height: 443 })
  assert.equal(imageSizeFromBytes(Buffer.from('not an image')), null)
  assert.equal(imageSizeFromBytes(new Uint8Array(0)), null)
})

test('imageSizeFromDataUrl decodes the header prefix', () => {
  const url = 'data:image/png;base64,' + pngBytes(800, 600).toString('base64')
  assert.deepEqual(imageSizeFromDataUrl(url), { width: 800, height: 600 })
  assert.equal(imageSizeFromDataUrl('https://example.com/x.png'), null)
  assert.equal(imageSizeFromDataUrl('data:image/png;base64,!!!'), null)
})

test('calloutBoxRect hugs edge columns instead of bleeding across adjacent panels', () => {
  const contain = containRect(952, 680, 1920, 1080)
  // Right column of a 3-column diagram (x=83%, r=28%): should stay in right third (~64%-99%) and align label right.
  const rightCol = calloutBoxRect({ contain, focusX: 83, focusY: 50, focusRadius: 28 })
  assert.ok(rightCol.leftPct >= 63, `expected right column left >= 63%, got ${rightCol.leftPct}`)
  assert.ok(rightCol.leftPct + rightCol.widthPct <= 99.5)
  assert.equal(rightCol.labelAlignRight, true)

  // Explicit focusWidth/focusHeight overrides radius heuristics cleanly.
  const explicit = calloutBoxRect({
    contain,
    focusX: 82,
    focusY: 52,
    focusRadius: 18,
    focusWidth: 30,
    focusHeight: 62,
  })
  assert.ok(Math.abs(explicit.widthPct - 30) < 0.1)
  assert.ok(Math.abs(explicit.heightPct - (62 / 100) * contain.heightPct) < 0.2)
})
