import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { extractWorkspace } from './workspace.ts'

test('builds a workspace graph with package, resolved symbol, and build artifact relationships', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'architecture-workspace-'))
  function write(path: string, body: string | object) {
    const absolute = join(workspace, path)
    mkdirSync(dirname(absolute), { recursive: true })
    writeFileSync(absolute, typeof body === 'string' ? body : JSON.stringify(body, null, 2))
  }
  try {
    write('package.json', {
      name: 'demo-workspace',
      workspaces: ['apps/*', 'packages/*', 'clients/region/*', '!clients/region/legacy'],
    })
    write('apps/web/package.json', {
      name: '@demo/web',
      dependencies: { '@demo/model': 'workspace:*' },
    })
    write('clients/region/admin/package.json', { name: '@demo/admin' })
    write('clients/region/admin/src/ui.ts', 'export const Ui=true')
    write('apps/web/tsconfig.json', {
      compilerOptions: { module: 'ESNext', moduleResolution: 'Bundler', types: [] },
    })
    write('packages/model/package.json', {
      name: '@demo/model',
      exports: { './food': './src/model.ts' },
    })
    write('clients/region/legacy/package.json', { name: '@demo/lab' })
    write('clients/region/legacy/src/lab.ts', 'export function discarded() {}')
    write('packages/model/src/model.ts', 'export function useModel(): number { return 1 }')
    write('apps/web/src/routeTree.gen.ts', 'export function discarded() {}')
    write('apps/web/src/smoke.worker-test-entry.ts', 'export function discarded() {}')
    write('apps/web/src/test-entry.ts', 'export function discarded() {}')
    write('apps/web/src/fixture.ts', 'export function discarded() {}')
    write(
      'apps/web/src/feature/consumer.ts',
      `
import { useModel } from '@demo/model/food'
type Model = ReturnType<typeof useModel>
function fn<A>(implementation: () => A) { return implementation }
export const consume = fn((): Model => useModel())
export const status = { result: useModel }
`,
    )
    write('apps/web/dist/index.js', 'export function discarded() {}')
    write(
      'scripts/build.mjs',
      `
export const artifact = new URL('../apps/web/dist/index.js', import.meta.url)
export const fake = '../apps/web/dist/unverified.js'
`,
    )

    const graph = extractWorkspace({
      workspace,
      notes: { 'apps/web': 'Hosts the frontend.' },
    })
    expect(graph.nodes.find((node) => node.id === '.')?.name).toBe('demo-workspace')
    expect(graph.nodes.filter((node) => node.parent === '.').map((node) => node.id)).toEqual([
      'apps/web',
      'clients/region/admin',
      'packages/model',
      'scripts',
    ])
    expect(graph.nodes.find((node) => node.id === 'apps/web')).toMatchObject({
      name: '@demo/web',
      kind: 'package',
      note: 'Hosts the frontend.',
    })
    const owner = 'apps/web/src/feature'
    const consumer = owner + '/consumer.ts'
    const model = 'packages/model/src/model.ts'
    expect(graph.nodes.find((node) => node.id === owner)?.parent).toBe('apps/web')
    expect(graph.nodes.find((node) => node.id === model)?.parent).toBe('packages/model')
    expect(graph.nodes.find((node) => node.id === consumer + '#consume')).toMatchObject({
      kind: 'function',
      signature: '() => number',
    })
    expect(graph.nodes.find((node) => node.id === consumer + '#status')?.kind).toBe('value')
    expect(graph.links).toContainEqual({
      from: 'apps/web',
      to: 'packages/model',
      kind: 'dependency',
      path: 'apps/web/package.json',
      line: 4,
    })
    expect(graph.links).toContainEqual({ from: consumer, to: model, kind: 'import', line: 2 })
    expect(graph.links).toContainEqual({
      from: consumer + '#consume',
      to: model + '#useModel',
      kind: 'call',
      line: 5,
    })
    expect(graph.links.filter((link) => link.kind === 'artifact')).toEqual([
      {
        from: 'scripts/build.mjs#artifact',
        to: 'apps/web',
        kind: 'artifact',
        path: 'apps/web/dist/index.js',
        line: 2,
      },
    ])
    expect(graph.nodes.some((node) => node.name === 'discarded')).toBeFalse()
    expect(JSON.stringify(graph)).not.toContain(workspace)
    expect(JSON.stringify(graph)).toEqual(
      JSON.stringify(
        extractWorkspace({
          workspace,
          notes: { 'apps/web': 'Hosts the frontend.' },
        }),
      ),
    )
  } finally {
    rmSync(workspace, { recursive: true })
  }
})
