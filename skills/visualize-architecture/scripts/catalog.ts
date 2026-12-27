import { readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path'
import {
  compare,
  slash,
  type ArchitectureGraph,
  type GraphNode,
  type GraphLink,
} from './extract.ts'

const containers = ['scope', 'package', 'directory', 'file']
const declarations = [
  'namespace',
  'class',
  'interface',
  'type',
  'enum',
  'function',
  'value',
  'method',
  'constructor',
  'accessor',
  'field',
  'export',
]
const access = ['public', 'local', 'protected', 'private']
const kinds = [
  'call',
  'new',
  'read',
  'write',
  'type',
  'exposes',
  'implements',
  'dependency',
  'import',
  'artifact',
]

/** Untrusted graph data is walked by the renderer. Require a single rooted tree. */
export function validate(graph: ArchitectureGraph) {
  if (graph?.version !== 1 || !Array.isArray(graph.nodes) || !Array.isArray(graph.links))
    throw new Error('Expected version 1 graph with nodes and links.')
  const nodes = new Map<string, GraphNode>()
  for (const n of graph.nodes) {
    if (
      typeof n?.id !== 'string' ||
      !n.id ||
      n.id.includes('\0') ||
      nodes.has(n.id) ||
      typeof n.name !== 'string' ||
      !access.includes(n.access) ||
      !(containers.includes(n.kind) || declarations.includes(n.kind)) ||
      (n.line !== undefined && (!Number.isSafeInteger(n.line) || n.line < 1)) ||
      (n.note !== undefined && typeof n.note !== 'string')
    )
      throw new Error('Invalid or duplicate symbol ' + n?.id)
    nodes.set(n.id, n)
  }
  if (nodes.get('.')?.kind !== 'scope' || nodes.get('.')?.parent !== null)
    throw new Error('Expected the root scope "."')
  const done = new Set(['.'])
  for (const n of graph.nodes) {
    if (done.has(n.id)) continue
    const path = new Set<string>()
    let id = n.id
    while (!done.has(id)) {
      const parent = nodes.get(id)?.parent
      if (!parent || path.has(id)) throw new Error('Missing parent or cycle at ' + id)
      path.add(id)
      id = parent
    }
    for (const p of path) done.add(p)
  }
  for (const e of graph.links) {
    if (
      !nodes.has(e?.from) ||
      !nodes.has(e.to) ||
      !kinds.includes(e.kind) ||
      !Number.isSafeInteger(e.line) ||
      e.line < 1
    )
      throw new Error('Invalid reference ' + e?.from + ' → ' + e?.to)
  }
  return graph
}

export function sourcePath(root: string, file: string) {
  if (!file || isAbsolute(file)) throw new Error('Expected repository-relative source path.')
  const base = realpathSync(root)
  const path = slash(relative(base, realpathSync(resolve(base, file))))
  if (path === '..' || path.startsWith('../') || isAbsolute(path))
    throw new Error('Source outside repository: ' + file)
  return path || '.'
}

interface Entry {
  kind: GraphNode['kind']
  match: string
  access?: GraphNode['access']
}
export type Selection = Record<string, Record<string, Entry>>
export type Reference = Pick<GraphLink, 'from' | 'to' | 'kind'> & { match: string }

/** Bind an audited slice of any text-based language to real source lines.
 * The literal is local input, never part of the public map or the index.
 */
export function catalog(
  root: string,
  selection: Selection,
  references: Reference[] = [],
): ArchitectureGraph {
  const nodes = new Map<string, GraphNode>()
  const files = new Map<string, string[]>()
  function folder(id: string): string {
    if (!nodes.has(id)) {
      const parent = id === '.' ? null : folder(dirname(id))
      nodes.set(id, {
        id,
        name: id === '.' ? basename(root) : basename(id),
        kind: parent ? 'directory' : 'scope',
        parent,
        access: 'public',
      })
    }
    return id
  }
  function location(id: string, match: string) {
    if (typeof match !== 'string' || !match.trim() || /[\r\n]/.test(match))
      throw new Error('Use a single non-empty source anchor for ' + id)
    const lines = files.get(id.split('#')[0])
    if (!lines) throw new Error('Unknown file for ' + id)
    const line = lines.findIndex((s) => s.includes(match))
    if (line < 0 || lines.findIndex((s, i) => i > line && s.includes(match)) >= 0)
      throw new Error('Missing or ambiguous line in ' + id + '. Use a unique substring.')
    return line + 1
  }
  for (const file of Object.keys(selection).sort(compare)) {
    if (file.includes('#') || sourcePath(root, file) !== file)
      throw new Error('Use the canonical source path ' + file)
    files.set(file, readFileSync(resolve(root, file), 'utf8').split(/\r?\n/))
    nodes.set(file, {
      id: file,
      name: basename(file),
      kind: 'file',
      parent: folder(dirname(file)),
      access: 'public',
    })
    for (const qualified of Object.keys(selection[file]).sort(compare)) {
      const entry = selection[file][qualified]
      const id = file + '#' + qualified
      const split = qualified.lastIndexOf('.')
      const parent = split < 0 ? file : file + '#' + qualified.slice(0, split)
      if (
        !declarations.includes(entry.kind) ||
        !nodes.has(parent) ||
        qualified.includes('#') ||
        qualified.startsWith('.')
      )
        throw new Error('Invalid declaration or missing owner for ' + id)
      const line = location(id, entry.match)
      nodes.set(id, {
        id,
        name: qualified.slice(split + 1),
        kind: entry.kind,
        access: entry.access ?? 'public',
        parent,
        line,
      })
    }
  }
  const links = references.map(({ from, to, kind, match }) => ({
    from,
    to,
    kind,
    line: location(from, match),
  }))
  return validate({ version: 1, typescript: '', nodes: [...nodes.values()], links })
}
