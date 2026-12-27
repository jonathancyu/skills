import ELK, { type ElkNode } from 'elkjs/lib/elk.bundled.js'
import type { ArchitectureGraph } from './extract.ts'

// Edges point from consumer to provider. Fold only at the selected boundary,
// never by leaf name, and keep an explicit artifact link distinguishable.
export function overviewEdges(graph: ArchitectureGraph, types: boolean, selected?: Set<string>) {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  function top(id: string) {
    let n = byId.get(id)
    while (n?.parent) {
      if (selected ? selected.has(n.id) : n.parent === '.') return n.id
      n = byId.get(n.parent)
    }
  }
  const edges = new Map<string, { from: string; to: string; kind: string }>()
  for (const link of graph.links) {
    if (!types && link.kind === 'type') continue
    const from = top(link.from),
      to = top(link.to)
    if (!from || !to || from === to) continue
    const key = JSON.stringify([from, to])
    const last = edges.get(key)
    if (!last || last.kind === 'type' || link.kind === 'artifact' || link.kind === 'dependency')
      edges.set(key, { from, to, kind: link.kind })
  }
  return [...edges.values()]
}

export interface ViewNode {
  id: string
  name: string
  peek?: string[]
  icon?: string
  note?: string
  open?: string
  locations?: string[]
}
export interface ViewEdge {
  from: string
  to: string
  kind: string
  via?: string
  label?: string
  description?: string
  locations?: string[]
}

export interface ViewGroup extends ViewNode {
  members: string[]
}

type Rect = { x: number; y: number; width: number; height: number }
type ElementBox = ViewNode & Rect
type Boundary = ViewGroup & Rect
type Layout = {
  width: number
  height: number
  boxes: ElementBox[]
  groups: Boundary[]
  links: (ViewEdge & { points: number[][]; caption?: Rect })[]
}

function dimensions(n: ViewNode, fixedWidth?: number) {
  const nested = n.open && n.peek?.length !== 0
  const width =
    fixedWidth ??
    Math.max(nested ? 240 : n.note ? 210 : 140, Math.min(275, Math.ceil(n.name.length * 8.3 + 68)))
  const title = Math.ceil(n.name.length / Math.max(1, Math.floor((width - 64) / 8.3)))
  const lines = n.note ? Math.max(2, Math.ceil(n.note.length / Math.floor((width - 30) / 7))) : 0
  return {
    width,
    height: (n.note ? 32 : 34) + title * 18 + lines * 17 + (nested ? 68 : 0) + (n.open ? 23 : 0),
  }
}

// A collection of independent members has no execution order. Pack its owners
// directly, leaving all arrows for real connections between operations.
function ownershipLayout(nodes: ViewNode[], groups: ViewGroup[]): Layout {
  const columns = groups.length === 1 ? 1 : 2
  const width = columns === 1 ? 794 : 482
  const gutter = 22
  const bounds: Boundary[] = []
  const ends = Array.from({ length: columns }, () => 18)
  const positions = new Map<string, Rect>()
  const byId = new Map(nodes.map((n) => [n.id, n]))
  for (const group of groups) {
    const column = ends.indexOf(Math.min(...ends))
    const x = 16 + column * (width + gutter),
      y = ends[column]
    const members = group.members.map((id) => byId.get(id)!)
    const cols = Math.min(members.length, columns === 1 ? (members.length === 4 ? 2 : 3) : 2)
    const w = (width - 40 - (cols - 1) * 14) / cols
    let top = y + (group.note ? 72 : 48)
    for (let i = 0; i < members.length; i += cols) {
      const row = members.slice(i, i + cols)
      const h = Math.max(...row.map((n) => dimensions(n, w).height))
      for (const [j, n] of row.entries())
        positions.set(n.id, { x: x + 20 + j * (w + 14), y: top, width: w, height: h })
      top += h + 14
    }
    const height = top - y + 6
    bounds.push({ ...group, x, y, width, height })
    ends[column] = y + height + gutter
  }
  return {
    width: 32 + columns * width + (columns - 1) * gutter,
    height: Math.max(...ends) - gutter + 18,
    boxes: nodes.map((n) => ({ ...n, ...positions.get(n.id)! })),
    groups: bounds,
    links: [],
  }
}

function rect(n: ElkNode, origin?: Rect): Rect {
  return {
    x: n.x! + (origin?.x ?? 0),
    y: n.y! + (origin?.y ?? 0),
    width: n.width!,
    height: n.height!,
  }
}

export async function layoutView(nodes: ViewNode[], edges: ViewEdge[], groups: ViewGroup[] = []) {
  const index = new Map(nodes.map((n, i) => [n.id, 'n' + i]))
  const owned = new Set<string>()
  for (const group of groups) {
    if (!Array.isArray(group.members) || !group.members.length)
      throw new Error('Expected members in ' + group.name)
    for (const member of group.members) {
      if (!index.has(member) || owned.has(member))
        throw new Error('Unknown or repeated member ' + member + ' in ' + group.name)
      owned.add(member)
    }
  }
  if (!edges.length && owned.size === nodes.length && groups.length) {
    const data = ownershipLayout(nodes, groups)
    return { Ports: data, Circuit: data }
  }
  const previous = globalThis.onmessage
  const elk = new ELK()
  globalThis.onmessage = previous
  async function layout(direction: 'RIGHT' | 'DOWN'): Promise<Layout> {
    const labeled = edges.some((e) => e.description)
    const leaves = new Map(nodes.map((n) => [n.id, { id: index.get(n.id)!, ...dimensions(n) }]))
    const children: ElkNode[] = nodes.filter((n) => !owned.has(n.id)).map((n) => leaves.get(n.id)!)
    for (const [i, g] of groups.entries()) {
      const members = g.members.map((id) => leaves.get(id)!)
      // Reserve a header above the group's operations. In vertical layouts
      // leave a channel for incoming arrows beside the label.
      const labelWidth = Math.min(
        240,
        Math.max(Math.ceil(g.name.length * 7.9) + 30, g.note ? 176 : 0),
      )
      const pad =
        direction === 'DOWN' &&
        edges.some((e) => g.members.includes(e.to) && !g.members.includes(e.from))
          ? Math.max(20, labelWidth - Math.min(...members.map((n) => n.width)) / 2 + 12)
          : 20
      for (const item of members) item.width = Math.max(item.width, labelWidth - 12)
      children.push({
        id: 'g' + i,
        children: members,
        layoutOptions: {
          'elk.padding':
            '[left=' + Math.ceil(pad) + ',top=' + (g.note ? 79 : 50) + ',right=20,bottom=20]',
          'elk.spacing.nodeNode': '19',
          'elk.layered.spacing.nodeNodeBetweenLayers': labeled ? '19' : '34',
        },
      })
    }
    const input: ElkNode = {
      id: 'root',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.direction': direction,
        'elk.randomSeed': '1',
        'elk.edgeRouting': 'ORTHOGONAL',
        'elk.padding': '[left=16,top=18,right=16,bottom=18]',
        'elk.spacing.nodeNode': groups.length ? '24' : direction === 'RIGHT' ? '24' : '26',
        'elk.layered.spacing.nodeNodeBetweenLayers': labeled
          ? '19'
          : groups.length
            ? '36'
            : direction === 'RIGHT'
              ? '46'
              : '37',
        'elk.layered.nodePlacement.bk.fixedAlignment': 'BALANCED',
        'elk.layered.spacing.edgeNodeBetweenLayers': '20',
        'elk.layered.spacing.edgeEdgeBetweenLayers': '13',
        ...(groups.length
          ? { 'elk.hierarchyHandling': 'INCLUDE_CHILDREN' }
          : { 'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES' }),
      },
      children,
      edges: edges.map((e, i) => ({
        id: 'e' + i,
        sources: [index.get(e.from)!],
        targets: [index.get(e.to)!],
        ...(e.description && e.label
          ? {
              labels: [
                {
                  text: e.label,
                  width: Math.max(70, Math.ceil(e.label.length * 7.5 + 42)),
                  height: 28,
                  layoutOptions: {
                    'elk.edgeLabels.placement': 'CENTER',
                    'elk.edgeLabels.inline': 'true',
                  },
                },
              ],
            }
          : {}),
      })),
    }
    const result = await elk.layout(input)
    // ELK expresses child and edge geometry in the coordinates of its
    // containing graph, including internal edges returned at the root.
    const positions = new Map<string, Rect>()
    for (const n of result.children!) {
      const outer = rect(n)
      positions.set(n.id, outer)
      for (const c of n.children ?? []) positions.set(c.id, rect(c, outer))
    }
    return {
      width: result.width!,
      height: result.height!,
      boxes: nodes.map((n, i) => ({ ...n, ...positions.get('n' + i)! })),
      groups: groups.map((g, i) => ({ ...g, ...positions.get('g' + i)! })),
      links: result.edges!.map((e) => {
        const s = e.sections![0]
        const offset = positions.get((e as { container?: string }).container ?? '')
        const label = e.labels?.[0]
        return {
          ...edges[Number(e.id.slice(1))],
          ...(label
            ? {
                caption: {
                  x: label.x! + (offset?.x ?? 0),
                  y: label.y! + (offset?.y ?? 0),
                  width: label.width!,
                  height: label.height!,
                },
              }
            : {}),
          points: [s.startPoint, ...(s.bendPoints ?? []), s.endPoint].map((p) => [
            p.x + (offset?.x ?? 0),
            p.y + (offset?.y ?? 0),
          ]),
        }
      }),
    }
  }
  return { Ports: await layout('RIGHT'), Circuit: await layout('DOWN') }
}

export async function overview(graph: ArchitectureGraph, types: boolean) {
  const nodes = graph.nodes.filter((n) => n.parent === '.').map(({ id, name }) => ({ id, name }))
  const edges = overviewEdges(graph, types)
  if (!edges.length || nodes.length > 24) return null
  return layoutView(nodes, edges)
}
