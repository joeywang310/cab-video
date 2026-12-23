import assert from 'node:assert/strict'
import test from 'node:test'

const base = 'http://127.0.0.1:3100'
const get = (path, options) => fetch(base + '/voice/' + path, options)

test('工作台、人物列表和逐句编辑共用同一个入口', async () => {
  const [desk, info, editor] = await Promise.all([get('desk'), get('desk/info'), get('video/info')])
  assert.match(await desk.text(), /CAB Video/)
  assert.equal((await editor.json()).workbench, true)
  const { samples, items } = await info.json()
  assert.ok(items.length)
  if (samples.length) {
    const audio = await get('sample/' + samples[0], { headers: { Range: 'bytes=0-3' } })
    assert.equal(audio.status, 206)
    assert.equal(await audio.text(), 'RIFF')
  }
})

test('拒绝来自其他站点的配音操作', async () => {
  const response = await get('desk/release', {
    method: 'POST',
    headers: { Origin: 'https://example.com', 'Content-Type': 'application/json' },
    body: '{}',
  })
  assert.equal(response.status, 403)
})
