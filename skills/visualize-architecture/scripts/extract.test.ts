import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { extract, type ArchitectureGraph, type GraphNode } from './extract.ts'

const fixtures: string[] = []

function fixture(files: Record<string, string>) {
  const directory = mkdtempSync(join(tmpdir(), 'architecture-extract-'))
  fixtures.push(directory)
  const project = join(directory, 'tsconfig.json')
  writeFileSync(
    project,
    JSON.stringify({
      compilerOptions: { target: 'ESNext', module: 'ESNext', strict: true, types: [] },
      include: ['*.ts'],
    }),
  )
  for (const [name, source] of Object.entries(files)) writeFileSync(join(directory, name), source)
  return project
}

afterEach(() => {
  for (const directory of fixtures.splice(0)) rmSync(directory, { recursive: true })
})

function member(graph: ArchitectureGraph, id: string) {
  return graph.nodes.find((node) => node.id === id)
}

function linksFrom(graph: ArchitectureGraph, id: string) {
  return graph.links.filter((link) => link.from === id).map((link) => [link.kind, link.to])
}

function publicNode(graph: ArchitectureGraph, node: GraphNode): boolean {
  const parent = graph.nodes.find((candidate) => candidate.id === node.parent)
  return node.access === 'public' && (!parent || publicNode(graph, parent))
}

test('extracts deterministic member links through aliases and preserves visibility', () => {
  const project = fixture({
    'storage.ts': `
export class Storage {
  static create() { return new Storage() }
  state = 7
  save(value: number) { this.state = value }
  unused() {}
  private helper(): string { return 'BODY_ONLY_MARKER' }
  #cache = 0
  protected lock() {}
}
class Internal {
  method() {}
}
export { Internal as ExportedAlias }
`,
    'index.ts': `export { Storage as Store } from './storage'`,
    'client.ts': `
import { Store as Alias } from './index'
export function consume(store: Alias) {
  const value = store['state']
  ;(store.save)(value)
  store.state = 8
}
`,
    'client.test.ts': `export function example() {}`,
  })
  const options = { project, notes: { 'storage.ts#Storage': 'Owns persisted state.' } }
  const graph = extract(options)
  expect(JSON.stringify(graph)).toBe(JSON.stringify(extract(options)))
  expect(JSON.stringify(graph)).not.toContain('BODY_ONLY_MARKER')
  expect(member(graph, 'storage.ts#Storage')?.note).toBe('Owns persisted state.')
  expect(member(graph, 'client.test.ts')).toBeUndefined()
  expect(member(extract({ project, tests: true }), 'client.test.ts')).toBeDefined()
  expect(linksFrom(graph, 'index.ts#Store')).toEqual([['exposes', 'storage.ts#Storage']])
  expect(linksFrom(graph, 'storage.ts#ExportedAlias')).toEqual([['exposes', 'storage.ts#Internal']])
  expect(linksFrom(graph, 'client.ts#consume')).toEqual([
    ['type', 'storage.ts#Storage'],
    ['call', 'storage.ts#Storage.save'],
    ['read', 'storage.ts#Storage.state'],
    ['write', 'storage.ts#Storage.state'],
  ])
  expect(member(graph, 'storage.ts#Storage.helper')?.access).toBe('private')
  expect(member(graph, 'storage.ts#Storage.#cache')?.access).toBe('private')
  expect(member(graph, 'storage.ts#Storage.lock')?.access).toBe('protected')
  expect(graph.nodes.filter((node) => publicNode(graph, node)).map((node) => node.id)).toEqual([
    '.',
    'client.ts',
    'client.ts#consume',
    'index.ts',
    'index.ts#Store',
    'storage.ts',
    'storage.ts#ExportedAlias',
    'storage.ts#Storage',
    'storage.ts#Storage.save',
    'storage.ts#Storage.state',
    'storage.ts#Storage.static:create',
    'storage.ts#Storage.unused',
  ])
})

test('resolves Context.Service instance contracts and links only contextual implementations', () => {
  const project = fixture({
    'context.ts': `
export const Context = {
  Service<Self, Contract>() {
    return (_key: string) => class {
      static readonly Service: Contract
      static of(implementation: Contract) { return implementation }
    }
  },
}
`,
    'store.ts': `
export class Store {
  read(): number { return 0 }
  save(value: number): number { return value }
  saveBrowser(value: number): number { return value }
}
`,
    'repository.ts': `
import { Context } from './context'
import type { Store } from './store'

function rpc(call: () => number) { return call() }
export class Repository extends Context.Service<
  Repository,
  {
    readonly read: number
    readonly save: (value: number) => number
    readonly saveBrowser: (value: number) => number
  }
>()('Repository') {
  static Live(store: Store) {
    const ignored = { read: store.save(1) }
    return Repository.of({
      read: rpc(() => store.read()),
      save: (value) => store.save(value),
      saveBrowser(value) { return store.saveBrowser(value) },
    })
  }
}
`,
    'client.ts': `
import { Repository } from './repository'
export function consume(repository: typeof Repository.Service) {
  const value = repository.read
  return repository.save(value)
}
`,
  })
  const graph = extract({ project })
  const repository = 'repository.ts#Repository'
  expect(member(graph, repository + '.read')).toMatchObject({
    kind: 'field',
    access: 'public',
    signature: 'number',
  })
  expect(member(graph, repository + '.save')).toMatchObject({
    kind: 'method',
    access: 'public',
    signature: '(value: number) => number',
  })
  expect(
    linksFrom(graph, repository + '.static:Live').filter(([kind]) => kind === 'implements'),
  ).toEqual([
    ['implements', repository + '.read'],
    ['implements', repository + '.save'],
    ['implements', repository + '.saveBrowser'],
  ])
  expect(linksFrom(graph, repository + '.static:Live')).toContainEqual([
    'call',
    'store.ts#Store.save',
  ])
  expect(linksFrom(graph, repository + '.read')).toEqual([
    ['call', 'repository.ts#rpc'],
    ['call', 'store.ts#Store.read'],
  ])
  expect(linksFrom(graph, repository + '.save')).toEqual([['call', 'store.ts#Store.save']])
  expect(linksFrom(graph, repository + '.saveBrowser')).toEqual([
    ['call', 'store.ts#Store.saveBrowser'],
  ])
  expect(linksFrom(graph, 'client.ts#consume')).toContainEqual(['read', repository + '.read'])
  expect(linksFrom(graph, 'client.ts#consume')).toContainEqual(['call', repository + '.save'])
})
