import assert from 'node:assert/strict'
import test from 'node:test'
import { buildSrtDocument, formatSrtTime } from '../src/lib/shared/srt.ts'
import { families, styles, workflows, workspaceWorkflowIds } from '../src/lib/catalog.ts'
import { workflowIdSchema } from '../src/lib/workspace/schema.ts'

test('formatSrtTime formats HH:MM:SS,mmm and clamps junk', () => {
  assert.equal(formatSrtTime(0), '00:00:00,000')
  assert.equal(formatSrtTime(61_234), '00:01:01,234')
  assert.equal(formatSrtTime(3_723_004), '01:02:03,004')
  assert.equal(formatSrtTime(-50), '00:00:00,000')
  assert.equal(formatSrtTime(Number.NaN), '00:00:00,000')
})

test('buildSrtDocument numbers cues in order', () => {
  const srt = buildSrtDocument([
    { text: '第一句', startMs: 133, endMs: 2133 },
    { text: '第二句', startMs: 2400, endMs: 4400 },
  ])
  assert.equal(
    srt,
    ['1', '00:00:00,133 --> 00:00:02,133', '第一句', '', '2', '00:00:02,400 --> 00:00:04,400', '第二句', ''].join(
      '\n',
    ),
  )
  assert.equal(buildSrtDocument([]), '')
})

test('catalog registers the workspace workflows as the main line', () => {
  assert.deepEqual([...workspaceWorkflowIds], workflowIdSchema.options)
  for (const id of workspaceWorkflowIds) {
    assert.equal(workflows[id].pipeline, 'workspace')
    assert.equal(workflows[id].route, '/')
    assert.ok(workflows[id].name.length > 0)
    assert.ok(workflows[id].description.length > 0)
  }
  // Auxiliary pipelines keep their real routes.
  assert.equal(workflows.news.route, '/news')
  assert.equal(workflows.studio.route, '/studio')
  assert.equal(workflows.muse.route, '/muse')
})

test('catalog styles reference known workflows and families', () => {
  for (const style of styles) {
    assert.ok(workflows[style.workflow], `style ${style.id} workflow`)
    assert.ok(families[workflows[style.workflow].family])
  }
  const ids = styles.map((s) => s.id)
  assert.equal(new Set(ids).size, ids.length)
})
