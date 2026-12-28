import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { parseDefinition, readDefinition } from './definition.ts'
import { diagrams } from './map.ts'
import { renderDiagrams } from './html.ts'

const root = join(import.meta.dir, '../../skills/visualize-architecture')
const cli = join(root, 'bin/diagram.cjs')

test('the packaged CLI renders the skill example from stdin, raw code and a file', async () => {
  const text = readFileSync(join(root, 'SKILL.md'), 'utf8').split("<<'TS'\n")[1].split('\nTS\n')[0]
  const expected = renderDiagrams(await diagrams(undefined, parseDefinition(text)))
  const tmp = mkdtempSync(join(tmpdir(), 'diagram test-'))
  try {
    const run = (...args: string[]) =>
      Bun.spawnSync(['node', cli, ...args], {
        cwd: tmp,
        env: { ...process.env, TMPDIR: tmp, TEMP: tmp },
        stdin: Buffer.from(args.length ? '' : text),
      })
    writeFileSync(join(tmp, 'example.ts'), text)
    for (const args of [[], ['--code', text], ['example.ts', '-o', 'an example.html']]) {
      const result = run(...args)
      expect(result.stderr.toString()).toBe('')
      expect(result.exitCode).toBe(0)
      const path = result.stdout.toString().trim()
      expect(isAbsolute(path)).toBe(true)
      expect(readFileSync(path, 'utf8')).toBe(expected)
    }
    const invalid = run('example.ts', '--workspace', '.')
    expect(invalid.exitCode).not.toBe(0)
    expect(invalid.stdout.toString()).toBe('')
    expect(invalid.stderr.toString()).toContain('Missing evidence')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}, 20000)

test('both directions align shared components while only After marks changes', async () => {
  const definition = readDefinition(join(root, 'examples/publishing/diagram.ts'))
  const doc = await diagrams(undefined, definition)
  if (!('pair' in doc) || !doc.pair) throw Error('Expected a comparison')
  for (const direction of ['Ports', 'Circuit'] as const) {
    const left = doc.views[0].layout[direction]
    const right = doc.pair.after.views[0].layout[direction]
    expect([...left.boxes, ...left.links].every((item) => !item.change)).toBe(true)
    expect(left.removed).toBeUndefined()
    expect(right.boxes.filter((n) => n.change).map((n) => [n.id, n.change])).toEqual([
      ['news', 'changed'],
      ['alerts', 'added'],
    ])
    expect(right.removed?.boxes.map((n) => n.id)).toEqual(['evening'])
    expect(right.removed?.links.map((e) => e.to)).toEqual(['evening'])
    expect(right.links.some((e) => e.to === 'evening')).toBe(false)
    expect(right.links.filter((e) => e.change === 'added').map((e) => e.to)).toEqual(['alerts'])
    for (const { id, x, y, width, height } of left.boxes) {
      const match = [...right.boxes, ...right.removed!.boxes].find((n) => n.id === id)
      expect(match).toMatchObject({ x, y, width, height })
    }
  }
})

test('moving a component keeps the original group and still marks unrelated removals', async () => {
  const input = parseDefinition(`
    import { scope, architecture, comparison } from 'visualize-architecture'
    const editor = { label: 'Editor', note: 'Reviews stories.' }
    const first = scope('Reviews', {
      nodes: { editor, print: { label: 'Print', note: 'Prints the issue.' } },
      links: { publish: { from: 'editor', to: 'print' } },
      groups: { old: { label: 'Print desk', members: ['editor'] } },
    })
    const second = scope('Reviews', {
      nodes: { editor }, links: {},
      groups: { next: { label: 'Web desk', members: ['editor'] } },
    })
    export default comparison('Reviews', architecture('Before', [first]), architecture('After', [second]))
  `)
  const doc = await diagrams(undefined, input)
  if (!('pair' in doc) || !doc.pair) throw Error('Expected a comparison')
  expect(doc.views[0].layout.Ports.groups[0].id).toBe('old')
  const next = doc.pair.after.views[0].layout.Ports
  expect(next.groups[0]).toMatchObject({ id: 'next', change: 'added' })
  expect(next.boxes[0]).toMatchObject({ id: 'editor', change: 'changed' })
  expect(next.removed?.boxes.map((n) => n.id)).toEqual(['print', 'old'])
  expect(next.removed?.links[0].to).toBe('print')
})
