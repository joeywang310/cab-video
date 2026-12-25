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

test('每日热帖通过 CAB Voice 合成并复用旁白', { skip: !process.env.CAB_TEST_TTS }, async () => {
  async function api(path, method, body) {
    const response = await fetch(base + '/api/projects' + path, {
      method,
      headers: { Origin: base, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = await response.json()
    assert.ok(response.ok, data.error)
    return data
  }
  const { project } = await api('', 'POST', { workflow: 'linux-daily', title: '配音集成测试' })
  const path = '/' + project.id
  try {
    assert.equal(project.voiceConfig.primaryVoice, 'qwen:yuzu')
    const block = project.blocks[0]
    block.text = block.spokenText = '欢迎收看每日热帖，这是新配音模块的测试。'
    project.blocks = [block]
    await api(path, 'PUT', project)
    const result = await api(path + '/voice', 'POST', { force: true })
    assert.equal(result.synthesized, 1)
    assert.ok(result.project.blocks[0].audio)
    assert.equal((await api(path + '/voice', 'POST', {})).reused, 1)
  } finally {
    await api(path, 'DELETE')
  }
})
