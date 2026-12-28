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

type Change = 'added' | 'changed'
export interface ViewNode {
  change?: Change
  id: string
  name: string
  kind?: string
  peek?: string[]
  icon?: string
  note?: string
  open?: string
  locations?: string[]
}
export interface ViewEdge {
  change?: Change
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
  removed?: Pick<Layout, 'boxes' | 'groups' | 'links'>
  width: number
  height: number
  boxes: ElementBox[]
  groups: Boundary[]
  links: (ViewEdge & { points: number[][]; caption?: Rect })[]
}

function dimensions(n: ViewNode, fixedWidth?: number, horizontal = false) {
  const nested = n.open && n.peek?.length !== 0
  const kindWidth = n.kind ? 9 + n.kind.length * 6.2 : 0
  const titleWidth = n.name.length * 8.3 + kindWidth
  const width =
    fixedWidth ??
    Math.max(
      nested ? 220 : n.note ? 186 : 140,
      Math.min(horizontal ? 230 : 285, Math.ceil(titleWidth + 64)),
    )
  const title = Math.ceil(titleWidth / Math.max(1, width - 64))
  const lines = n.note ? Math.max(2, Math.ceil(n.note.length / Math.floor((width - 30) / 7))) : 0
  const action = n.open
    ? 7 + 16 * Math.ceil(((n.open === n.name ? 0 : n.open.length) * 6.5 + 55) / (width - 34))
    : 0
  return {
    width,
    height: (n.note ? 32 : 34) + title * 18 + lines * 17 + (nested ? 68 : 0) + action,
  }
}

// A collection of independent members has no execution order. Pack its owners
// directly, leaving all arrows for real connections between operations.
function ownershipLayout(nodes: ViewNode[], groups: ViewGroup[], vertical: boolean): Layout {
  const columns = groups.length === 1 || (vertical && groups.length <= 3) ? 1 : 2
  const width = columns === 1 && !vertical ? 794 : 482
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
    const cols = Math.min(
      members.length,
      vertical ? (members.length <= 4 ? 1 : 2) : columns === 1 && members.length !== 4 ? 3 : 2,
    )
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
    return {
      Ports: ownershipLayout(nodes, groups, false),
      Circuit: ownershipLayout(nodes, groups, true),
    }
  }
  const previous = globalThis.onmessage
  const elk = new ELK()
  globalThis.onmessage = previous
  async function layout(direction: 'RIGHT' | 'DOWN'): Promise<Layout> {
    const labeled = edges.some((e) => e.description)
    const leaves = new Map(
      nodes.map((n) => [
        n.id,
        { id: index.get(n.id)!, ...dimensions(n, undefined, direction === 'RIGHT') },
      ]),
    )
    const children: ElkNode[] = nodes.filter((n) => !owned.has(n.id)).map((n) => leaves.get(n.id)!)
    for (const [i, g] of groups.entries()) {
      const members = g.members.map((id) => leaves.get(id)!)
      // Reserve a header above the group's operations. In vertical layouts
      // leave a channel for incoming arrows beside the label.
      const labelWidth = Math.min(
        340,
        Math.max(
          Math.ceil(g.name.length * 7.6 + (g.kind ? 8 + g.kind.length * 6 : 0)) +
            (g.open ? 65 : 0) +
            52,
          g.note ? 195 : 0,
        ),
      )
      for (const item of members) item.width = Math.max(item.width, labelWidth - 12)
      // ELK distributes incoming ports across the edge. With two inputs the
      // first can enter at one third of the width, well before the midpoint.
      let pad = 20
      if (direction === 'DOWN') {
        for (const [j, id] of g.members.entries()) {
          const inputs = edges.filter((e) => e.to === id)
          if (inputs.some((e) => !g.members.includes(e.from)))
            pad = Math.max(pad, labelWidth + 12 - members[j].width / (inputs.length + 1))
        }
      }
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
        'elk.layered.spacing.edgeNodeBetweenLayers': direction === 'RIGHT' ? '13' : '20',
        'elk.layered.spacing.edgeEdgeBetweenLayers': direction === 'RIGHT' ? '10' : '13',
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
                  width: Math.max(65, Math.ceil(e.label.length * 6.9 + 39)),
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
  const nodes = graph.nodes
    .filter((n) => n.parent === '.')
    .map(({ id, name, kind }) => ({ id, name, kind }))
  const edges = overviewEdges(graph, types)
  if (!edges.length || nodes.length > 24) return null
  return layoutView(nodes, edges)
}
