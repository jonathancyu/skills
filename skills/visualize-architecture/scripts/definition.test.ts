import { expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { readDefinition } from './definition.ts'

const model = JSON.stringify(resolve(import.meta.dir, 'model.ts'))
const map = `
import { architecture, scope, sequence, steps, substeps } from ${model}
const root = scope('Root', {
  nodes: {
    editor: { label: 'Editor', note: 'Edits recipes', at: 'editor.ts:1', open: 'Detail' },
    server: { label: 'Server', note: 'Saves recipes', at: 'server.ts:1' },
  },
  groups: {
    app: { label: 'App', at: 'editor.ts:1', members: ['editor', 'server'] },
  },
  links: { save: { from: 'editor', to: 'server', via: 'editor.ts:2', label: 'Save', description: 'Save the recipe.' } },
})
const detail = scope('Detail', {
  nodes: {
    editor: { label: 'Editor', note: 'Edits recipes', at: 'editor.ts:1' },
    server: { label: 'Server', note: 'Saves recipes', at: 'server.ts:1' },
  },
  links: { save: { from: 'editor', to: 'server', via: 'editor.ts:2', label: 'Save', description: 'Save the recipe.' } },
})
export default architecture('Recipes', [root, detail], [
  sequence('Edit', steps(root, root.links.save), steps(detail, detail.links.save)),
])
`

function withDefinition(text: string, run: (path: string, dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'architecture-definition-'))
  try {
    const path = join(dir, 'architecture.ts')
    writeFileSync(path, text)
    run(path, dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('loads a typed map into the legacy view and sequence format', () => {
  withDefinition(map, (path) => {
    const result = readDefinition(path)
    expect(result.name).toBe('Recipes')
    expect(result.views.map(({ name, detail }) => [name, detail])).toEqual([
      ['Root', false],
      ['Detail', true],
    ])
    expect(result.views[0].links).toEqual([
      {
        from: 'editor',
        to: 'server',
        via: 'editor.ts:2',
        label: 'Save',
        description: 'Save the recipe.',
      },
    ])
    expect(result.sequences).toEqual([
      {
        name: 'Edit',
        focus: 'Root',
        paths: { Root: [['editor', 'server']], Detail: [['editor', 'server']] },
      },
    ])
  })
})

test.each([
  [map.replace("to: 'server'", "to: 'missing'"), /Type '"missing"' is not assignable/],
  [
    map.replace("members: ['editor', 'server']", "members: ['missing']"),
    /Type '"missing"' is not assignable/,
  ],
  [map.replace("note: 'Edits recipes', ", ''), /Property 'note' is missing/],
  [map.replace('root.links.save', 'root.links.missing'), /Property 'missing' does not exist/],
])('typechecks external definitions', (definition, message) => {
  withDefinition(definition, (path) => expect(() => readDefinition(path)).toThrow(message))
})

test('the compiler rejects identically shaped links from another scope', () => {
  withDefinition(
    map.replace('steps(root, root.links.save)', 'steps(root, detail.links.save)'),
    (path) =>
      expect(() => readDefinition(path)).toThrow(
        /Type '"Detail"' is not assignable to type '"Root"'/,
      ),
  )
})

test('a sequence may have only one path in the same scope', () => {
  withDefinition(
    map.replace('steps(detail, detail.links.save)', 'steps(root, root.links.save)'),
    (path) => expect(() => readDefinition(path)).toThrow('Use one path per scope in Edit'),
  )
})

test('only interprets the authoring language without executing definition code', () => {
  withDefinition(map, (path, dir) => {
    const marker = join(dir, 'executed')
    const payload = 'require("node:fs").writeFileSync(' + JSON.stringify(marker) + ', "yes")'
    writeFileSync(path, map + '\nconst sideEffect = Function(' + JSON.stringify(payload) + ')()\n')
    expect(() => readDefinition(path)).toThrow(
      'Use literals, const references, or architecture authoring calls',
    )
    expect(existsSync(marker)).toBe(false)
  })
})

test.each([
  [map.replace(", description: 'Save the recipe.'", ''), /description/],
  [map.replace("label: 'Save', ", ''), /label/],
  [
    map.replace("description: 'Save the recipe.'", "description: ' '"),
    /Add a label and description/,
  ],
])('requires a title and description on each sequence link', (text, pattern) => {
  withDefinition(text, (path) => expect(() => readDefinition(path)).toThrow(pattern))
})

test('groups titled links from the same scope and checks each child', () => {
  const example = map
    .replace(
      'links: { save:',
      "links: { refresh: {from: 'server', to: 'editor', label: 'Refresh', description: 'Updates the editor.', via: 'server.ts:1'}, save:",
    )
    .replace(
      'steps(root, root.links.save)',
      'steps(root, substeps(root.links.save, root.links.refresh))',
    )
  withDefinition(example, (path) =>
    expect(readDefinition(path).sequences?.[0].paths.Root).toEqual([
      ['editor', 'server', [['server', 'editor']]],
    ]),
  )
  withDefinition(example.replace('root.links.refresh', 'detail.links.save'), (path) =>
    expect(() => readDefinition(path)).toThrow(/Detail/),
  )
  withDefinition(example.replace(', root.links.refresh', ''), (path) =>
    expect(() => readDefinition(path)).toThrow(/at least 2 arguments/),
  )
})
