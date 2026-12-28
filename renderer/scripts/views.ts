import type { ArchitectureGraph } from './extract.ts'
import { layoutView, overviewEdges, type ViewEdge } from './overview.ts'

// A view selects real entry points. A dependency crossing an HTTP or
// deployment boundary needs separate evidence from an owner-supplied map.
interface Entry {
  ref: string
  label?: string
  note?: string
  icon?: string
  open?: string
}
interface Projection {
  name: string
  detail?: boolean
  nodes: Record<string, Entry>
  relations?: 'declared' | 'references'
  links?: { from: string; to: string; via: string }[]
}
const icons = ['browser', 'client', 'worker', 'store', 'code', 'http', 'class', 'event']

export function project(graph: ArchitectureGraph, view: Projection, types: boolean) {
  if (
    !view?.name?.trim() ||
    !view.nodes ||
    ![undefined, 'references', 'declared'].includes(view.relations)
  )
    throw new Error('Expected a view name, nodes and a valid relation mode.')
  const symbols = new Map(graph.nodes.map((n) => [n.id, n]))
  const entries = new Map<string, string>()
  const ids = new Set<string>()
  const nodes = Object.entries(view.nodes).map(([key, value]) => {
    const source = symbols.get(value?.ref)
    if (!source?.parent || ids.has(source.id))
      throw new Error('Unknown or duplicate view target for ' + key)
    if (
      (value.icon && !icons.includes(value.icon)) ||
      (value.note !== undefined && typeof value.note !== 'string') ||
      (value.label !== undefined && (typeof value.label !== 'string' || !value.label.trim()))
    )
      throw new Error('Invalid view label, icon or note for ' + key)
    entries.set(key, source.id)
    ids.add(source.id)
    const suffix = ['function', 'method', 'constructor'].includes(source.kind) ? '()' : ''
    return {
      id: source.id,
      name: value.label ?? source.name + suffix,
      kind: source.kind,
      icon: value.icon,
      note: value.note,
      open: value.open,
    }
  })
  if (!nodes.length || nodes.length > 24)
    throw new Error('Choose between 1 and 24 entries per view.')
  const edges: ViewEdge[] = view.relations === 'declared' ? [] : overviewEdges(graph, types, ids)
  for (const link of view.links ?? []) {
    const from = entries.get(link.from),
      to = entries.get(link.to)
    if (!from || !to || from === to || !symbols.has(link.via))
      throw new Error('Invalid endpoints or evidence for ' + link.from + ' → ' + link.to)
    if (edges.some((edge) => edge.from === from && edge.to === to))
      throw new Error('Duplicate view link ' + link.from + ' → ' + link.to)
    edges.push({ from, to, via: link.via, kind: 'declared' })
  }
  return { name: view.name, nodes, edges }
}

export async function projections(
  graph: ArchitectureGraph,
  definitions: Projection[],
  types: boolean,
) {
  const names = new Set(['Packages', 'Source'])
  if (!Array.isArray(definitions)) throw new Error('Expected a JSON array of views.')
  const result = []
  for (const spec of definitions) {
    const { name, nodes, edges } = project(graph, spec, types)
    if (names.has(name)) throw new Error('Duplicate view name ' + name)
    names.add(name)
    for (const n of nodes)
      if (n.open && (n.open === name || !definitions.some((v) => v.name === n.open)))
        throw new Error('Unknown or recursive diagram ' + n.open + ' on ' + n.id)
    result.push({ name, detail: !!spec.detail, layout: await layoutView(nodes, edges) })
  }
  if (definitions[0]?.detail) throw new Error('The first diagram must be visible.')
  const reachable = new Set(definitions.filter((d) => !d.detail).map((d) => d.name))
  for (const name of reachable)
    for (const entry of Object.values(definitions.find((v) => v.name === name)!.nodes))
      if (entry.open) reachable.add(entry.open)
  for (const def of definitions)
    if (!reachable.has(def.name)) throw new Error('Unreachable detail diagram ' + def.name)
  return result
}
