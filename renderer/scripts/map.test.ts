import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { diagrams, type MapInput } from './map.ts'
import { renderDiagrams } from './generate.ts'
import { validate } from './catalog.ts'

test('role maps bind to source without embedding code and reject stale or ambiguous evidence', async () => {
  const root = mkdtempSync(join(tmpdir(), 'architecture-roles-'))
  try {
    writeFileSync(
      join(root, 'library.x'),
      'interface Surface\n  call prepare(SECRET_MARKER)\n  call show()\n\n',
    )
    const system = {
      name: 'System',
      nodes: {
        input: {
          label: 'Console',
          kind: 'UI component',
          note: 'Starts a render.',
          at: 'library.x:1',
          open: 'Render',
        },
        effect: { label: 'Display', note: 'Holds the result.', at: 'library.x:3' },
      },
      links: [
        {
          from: 'input',
          to: 'effect',
          via: ['library.x::call prepare(SECRET_MARKER)', 'library.x:3'],
        },
      ],
    }
    const detail = {
      name: 'Render',
      detail: true,
      nodes: {
        a: { label: 'prepare()', note: 'Prepares the frame.', at: 'library.x:2' },
        b: { label: 'show()', note: 'Paints the frame.', at: 'library.x:3' },
      },
      links: [
        {
          from: 'a',
          to: 'b',
          via: 'library.x::show()',
          label: 'Paint',
          description: 'Pass the prepared frame to the display.',
        },
      ],
    }
    const spec: MapInput = { name: 'Demo', views: [system, detail] }
    const map = await diagrams(root, spec)
    const html = await renderDiagrams(map)
    for (const layout of Object.values(map.views[0].layout)) {
      expect(layout.boxes[0].kind).toBe('UI component')
      expect(layout.boxes[1].kind).toBeUndefined()
    }
    const invalidKind = {
      ...system,
      nodes: { ...system.nodes, input: { ...system.nodes.input, kind: ' ' } },
    }
    await expect(diagrams(root, { ...spec, views: [invalidKind, detail] })).rejects.toThrow(
      'component kind',
    )
    const flow = {
      name: 'Show document',
      focus: 'Render',
      paths: { Render: [['a', 'b'] as [string, string]] },
    }
    const overlay = await diagrams(root, { ...spec, sequences: [flow] })
    expect(overlay.views).toEqual(map.views)
    expect(overlay.sequences).toEqual([flow])
    await expect(
      diagrams(root, { ...spec, sequences: [{ ...flow, paths: { Render: [['b', 'a']] } }] }),
    ).rejects.toThrow('existing directed edge')
    await expect(
      diagrams(root, { ...spec, sequences: [{ ...flow, focus: 'System' }] }),
    ).rejects.toThrow('Missing focus')
    await expect(diagrams(root, { ...spec, sequences: [flow, flow] })).rejects.toThrow('Duplicate')
    const sample = (peek: string[], note = 'Opens the renderer.') =>
      diagrams(root, {
        ...spec,
        views: [
          { ...system, nodes: { ...system.nodes, input: { ...system.nodes.input, note, peek } } },
          detail,
        ],
      })
    await expect(sample(['a', 'gone'])).rejects.toThrow('peek')
    await expect(sample(['a', 'a'])).rejects.toThrow('peek')
    await expect(sample([], '')).rejects.toThrow('responsibility')
    expect((await sample(['b'])).views[0].layout.Ports.boxes[0].peek).toEqual(['b'])
    expect(map.views[0].layout.Ports.links[0].locations).toEqual(['library.x:2', 'library.x:3'])
    expect(html).not.toContain('SECRET_MARKER')
    expect(html).not.toContain(root)
    expect(await renderDiagrams(await diagrams(root, spec))).toBe(html)
    await expect(
      diagrams(root, { ...spec, views: [system, detail, { ...detail, name: 'RENDER' }] }),
    ).rejects.toThrow('distinct diagram links')
    const entry = {
      ...system,
      groups: { scope: { label: 'Source', at: 'library.x:1', members: ['input'] } },
    }
    const child = {
      ...detail,
      groups: { owner: { label: 'Surface', at: 'library.x:1', members: ['a', 'b'] } },
    }
    const grouped = await diagrams(root, { ...spec, views: [entry, child] })
    for (const view of grouped.views)
      for (const { boxes, groups, links } of Object.values(view.layout)) {
        const [owner] = groups
        for (const b of boxes) {
          const inside =
            b.x >= owner.x &&
            b.y >= owner.y + 40 &&
            b.x + b.width <= owner.x + owner.width &&
            b.y + b.height <= owner.y + owner.height
          expect(inside).toBe(owner.members.includes(b.id))
        }
        const [p] = links[0].points
        expect(p[0] >= boxes[0].x && p[1] >= boxes[0].y).toBeTrue()
        expect(
          p[0] <= boxes[0].x + boxes[0].width && p[1] <= boxes[0].y + boxes[0].height,
        ).toBeTrue()
      }
    const independent = await diagrams(root, { ...spec, views: [entry, { ...child, links: [] }] })
    expect(independent.views[1].layout.Ports.links).toHaveLength(0)
    child.groups.owner.members.push('a')
    await expect(diagrams(root, { ...spec, views: [entry, child] })).rejects.toThrow(
      'repeated member',
    )
    child.groups.owner.members = ['absent']
    await expect(diagrams(root, { ...spec, views: [entry, child] })).rejects.toThrow('Unknown')
    system.nodes.input.open = 'Gone'
    await expect(diagrams(root, spec)).rejects.toThrow('drill-down')
    system.nodes.input.open = 'Render'
    for (const where of ['library.x:4', 'library.x::call', 'library.x::renamed']) {
      detail.links[0].via = where
      await expect(diagrams(root, spec)).rejects.toThrow(/line|anchor/)
    }
    detail.links[0].via = 'library.x:1'
    detail.links[0].from = 'missing'
    await expect(diagrams(root, spec)).rejects.toThrow('connection')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a cached index cannot create broken parent chains or dangling references', () => {
  const graph = {
    version: 1 as const,
    typescript: '',
    nodes: [
      { id: '.', name: 'index', kind: 'scope' as const, access: 'public' as const, parent: null },
      { id: 'a', name: 'a', kind: 'file' as const, access: 'public' as const, parent: 'b' },
      { id: 'b', name: 'b', kind: 'file' as const, access: 'public' as const, parent: 'a' },
    ],
    links: [{ from: 'a', to: 'z', kind: 'call' as const, line: 1 }],
  }
  expect(() => validate(graph)).toThrow('cycle')
  graph.nodes[1].parent = '.'
  expect(() => validate(graph)).toThrow('reference')
})
