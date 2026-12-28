import { expect, test } from 'bun:test'
import { focusId, render } from './generate.ts'
import { overviewEdges } from './overview.ts'
import { project } from './views.ts'
import type { ArchitectureGraph } from './extract.ts'

const graph: ArchitectureGraph = {
  version: 1,
  typescript: 'test',
  nodes: [
    { id: '.', parent: null, name: 'Test', kind: 'scope', access: 'public' },
    { id: 'ui', parent: '.', name: 'UI', kind: 'package', access: 'public' },
    { id: 'worker', parent: '.', name: 'Worker', kind: 'package', access: 'public' },
    { id: 'ui/read', parent: 'ui', name: 'read', kind: 'function', access: 'public' },
    { id: 'worker/db', parent: 'worker', name: 'DB', kind: 'class', access: 'public' },
    { id: 'worker/db.read', parent: 'worker/db', name: 'read', kind: 'method', access: 'public' },
    { id: 'worker/db.row', parent: 'worker/db', name: 'row', kind: 'field', access: 'private' },
    { id: 'worker/api', parent: 'worker', name: 'API', kind: 'value', access: 'public' },
  ],
  links: [
    { from: 'worker/api', to: 'worker/db.read', kind: 'call', line: 12 },
    { from: 'worker/db.read', to: 'worker/db.row', kind: 'read', line: 16 },
    { from: 'ui/read', to: 'worker/api', kind: 'type', line: 8 },
  ],
}
const view = {
  name: 'Read',
  nodes: {
    client: { ref: 'ui/read' },
    service: { ref: 'worker/api' },
    store: { ref: 'worker/db' },
  },
  links: [{ from: 'client', to: 'service', via: 'worker/api' }],
}

test('changing the boundary rolls up references and preserves explicitly declared crossings', () => {
  expect(overviewEdges(graph, false)).toEqual([])
  expect(overviewEdges(graph, true)).toEqual([{ from: 'ui', to: 'worker', kind: 'type' }])
  expect(project(graph, view, false).edges).toEqual([
    { from: 'worker/api', to: 'worker/db', kind: 'call' },
    { from: 'ui/read', to: 'worker/api', kind: 'declared', via: 'worker/api' },
  ])
  expect(() =>
    project(graph, { ...view, links: [{ ...view.links[0], via: 'removed' }] }, false),
  ).toThrow('evidence')
  expect(() => focusId(graph, 'read')).toThrow('Ambiguous')
  expect(focusId(graph, 'worker/db.read')).toBe('worker/db.read')
})

test('generation is stable, keeps notes inert and restores Bun’s message handler', async () => {
  const before = globalThis.onmessage
  const options = { views: [{ ...view, name: '</script><aside>' }], fragment: true, compare: true }
  const html = await render(graph, options)
  expect(html).toBe(await render(graph, options))
  expect(html).not.toContain('%%')
  expect(html).not.toContain('</script><aside>')
  expect(html).not.toContain(import.meta.dir)
  expect(globalThis.onmessage).toBe(before)
  expect(
    JSON.parse(html.match(/<script type="application\/json"[^>]*>(.*?)<\/script>/s)![1]).views[0]
      .name,
  ).toBe(options.views[0].name)
})
