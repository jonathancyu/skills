import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { annotate, compare, extract, type ArchitectureGraph, type GraphNode } from './extract.ts'
import { catalog, sourcePath, type Selection, type Reference } from './catalog.ts'

interface SourceList {
  name: string
  python?: string[]
  typescript?: string[]
  declarations?: Selection
  references?: Reference[]
}

// Only the bundled AST visitor runs under Python. In particular, do not
// import the target project, activate its venv or execute its build hooks.
async function python(root: string, paths: string[]) {
  const temp = mkdtempSync(join(tmpdir(), 'architecture-python-'))
  try {
    const out = join(temp, 'graph.json')
    const args = paths.flatMap((path) => ['--source', path])
    const proc = Bun.spawn(
      [
        'python3',
        '-I',
        '-B',
        resolve(import.meta.dir, 'python_graph.py'),
        '--root',
        root,
        ...args,
        '--out',
        out,
      ],
      { cwd: import.meta.dir, stdin: 'ignore', stdout: 'inherit', stderr: 'inherit' },
    )
    if ((await proc.exited) !== 0)
      throw new Error('Python extraction failed. Check python3 and the source paths.')
    return (await Bun.file(out).json()) as ArchitectureGraph
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

export function combine(
  name: string,
  parts: { prefix: string; graph: ArchitectureGraph }[],
): ArchitectureGraph {
  const nodes = new Map<string, GraphNode>()
  nodes.set('.', { id: '.', name, kind: 'scope', access: 'public', parent: null })
  const result: ArchitectureGraph = { version: 1, typescript: '', nodes: [], links: [] }
  for (const { prefix, graph } of parts) {
    const scoped = (id: string) => (prefix ? (id === '.' ? prefix : prefix + '/' + id) : id)
    if (graph.python) result.python = graph.python
    if (graph.typescript && graph.typescript !== 'python') result.typescript = graph.typescript
    let path = '.'
    if (prefix) {
      for (const segment of prefix.split('/')) {
        const id = path === '.' ? segment : path + '/' + segment
        if (!nodes.has(id))
          nodes.set(id, {
            id,
            name: segment,
            parent: path,
            access: 'public',
            kind: id === prefix ? 'package' : 'directory',
          })
        path = id
      }
    }
    for (const n of graph.nodes) {
      if (n.parent === null) continue
      const id = scoped(n.id)
      const previous = nodes.get(id)
      if (previous) {
        if (
          ['package', 'directory'].includes(previous.kind) &&
          ['package', 'directory'].includes(n.kind)
        )
          continue
        throw new Error('Overlapping source trees at ' + id)
      }
      // Inferred TS signatures may contain machine paths. This cross-language
      // index only needs source symbols and the relationships between them.
      const { signature, ...symbol } = n
      nodes.set(id, { ...symbol, id, parent: scoped(n.parent) })
    }
    for (const l of graph.links)
      result.links.push({
        ...l,
        from: scoped(l.from),
        to: scoped(l.to),
        ...(l.path ? { path: scoped(l.path) } : {}),
      })
  }
  result.nodes = [...nodes.values()].sort((a, b) => compare(a.id, b.id))
  result.links.sort(
    (a, b) =>
      compare(a.from, b.from) || compare(a.to, b.to) || compare(a.kind, b.kind) || a.line - b.line,
  )
  return result
}

export async function fromSources(root: string, list: SourceList, notes: Record<string, string>) {
  if (
    !list.name ||
    !(
      (list.python?.length ?? 0) +
      (list.typescript?.length ?? 0) +
      Object.keys(list.declarations ?? {}).length
    )
  )
    throw new Error(
      'Provide a project name and Python roots, TypeScript configs or declarations in --sources.',
    )
  const parts: { prefix: string; graph: ArchitectureGraph }[] = []
  if (list.python?.length)
    parts.push({
      prefix: '',
      graph: await python(
        root,
        list.python.map((p) => sourcePath(root, p)),
      ),
    })
  for (const file of list.typescript ?? []) {
    const config = sourcePath(root, file)
    const graph = extract({ project: join(root, config) })
    parts.push({ prefix: dirname(config) === '.' ? '' : dirname(config), graph })
  }
  if (list.declarations)
    parts.push({ prefix: '', graph: catalog(root, list.declarations, list.references) })
  else if (list.references?.length) throw new Error('Reference anchors require declarations.')
  return annotate(combine(list.name, parts), notes)
}
