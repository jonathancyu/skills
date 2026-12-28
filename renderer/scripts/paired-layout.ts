import { layoutView, type ViewNode, type ViewEdge, type ViewGroup } from './overview.ts'

type Layouts = Awaited<ReturnType<typeof layoutView>>
type Layout = Layouts['Ports']
const key = (e: ViewEdge) => JSON.stringify([e.from, e.to])
const longer = (x?: string, y?: string) => ((x?.length ?? 0) >= (y?.length ?? 0) ? x : y)

// Lay out shared identities once, then give each revision only its own content.
function project(shared: Layout, side: Layout): Layout {
  const boxes = new Map(shared.boxes.map((b) => [b.id, b]))
  const groups = new Map(shared.groups.map((g) => [g.id, g]))
  const links = new Map(shared.links.map((e) => [key(e), e]))
  const rect = ({ x, y, width, height }: Layout['boxes'][number]) => ({ x, y, width, height })
  return {
    width: shared.width,
    height: shared.height,
    boxes: side.boxes.map((node) => ({ ...node, ...rect(boxes.get(node.id)!) })),
    groups: side.groups.map((group) => ({ ...group, ...rect(groups.get(group.id)!) })),
    links: side.links.map((edge) => {
      const { points, caption } = links.get(key(edge))!
      return { ...edge, points, caption }
    }),
  }
}

function commonSize(a: ViewNode, b: ViewNode): ViewNode {
  return {
    id: a.id,
    name: longer(a.name, b.name)!,
    kind: longer(a.kind, b.kind),
    note: longer(a.note, b.note),
    open: longer(a.open, b.open),
    peek: [a, b].some((n) => n.open && n.peek?.length !== 0) ? undefined : [],
  }
}

const owner = (side: Layout, id: string) => side.groups.find((g) => g.members.includes(id))?.id

function membersChanged(left: Layout, right: Layout, id: string) {
  const before = left.groups.find((g) => g.id === id)?.members ?? []
  const after = right.groups.find((g) => g.id === id)?.members ?? []
  return before.length !== after.length || before.some((member) => !after.includes(member))
}

function annotate(left: Layout, right: Layout, shared: Layout) {
  const nodes = [...left.boxes, ...left.groups]
  const current = [...right.boxes, ...right.groups]
  for (const node of current) {
    const prior = nodes.find((n) => n.id === node.id)
    if (!prior) node.change = 'added'
    else if (
      prior.name !== node.name ||
      prior.note !== node.note ||
      prior.icon !== node.icon ||
      prior.kind !== node.kind ||
      prior.open !== node.open ||
      owner(left, node.id) !== owner(right, node.id) ||
      membersChanged(left, right, node.id)
    )
      node.change = 'changed'
  }
  const edges = new Map(left.links.map((e) => [key(e), e]))
  for (const edge of right.links) {
    const prior = edges.get(key(edge))
    if (!prior) edge.change = 'added'
    else if (edge.label !== prior.label || edge.description !== prior.description)
      edge.change = 'changed'
    edges.delete(key(edge))
  }
  // Retired items are visual annotations only. Route their strokes in the
  // current layout, even when a component moved to a different group.
  const missing = (item: ViewNode) => !current.some((n) => n.id === item.id)
  right.removed = {
    boxes: shared.boxes.filter(missing),
    groups: shared.groups.filter(missing),
    links: shared.links.filter((e) => edges.has(key(e))),
  }
}

export async function alignPair(before: Layouts, after: Layouts) {
  const { shared, moved } = await commonLayout(before.Ports, after.Ports)
  for (const dir of ['Ports', 'Circuit'] as const) {
    // Preserve original containment when the two revisions disagree about ownership.
    if (!moved) before[dir] = project(shared[dir], before[dir])
    after[dir] = project(shared[dir], after[dir])
    annotate(before[dir], after[dir], shared[dir])
  }
}

async function commonLayout(left: Layout, right: Layout) {
  const nodes = new Map<string, ViewNode>(left.boxes.map((n) => [n.id, n]))
  const current = new Set(right.boxes.map((n) => n.id))
  let moved = false
  for (const node of right.boxes) {
    const prior = nodes.get(node.id)
    if (prior && owner(left, node.id) !== owner(right, node.id)) moved = true
    nodes.set(node.id, prior ? commonSize(prior, node) : node)
  }
  const groups = new Map<string, ViewGroup>()
  for (const g of [...left.groups, ...right.groups]) {
    const prior = groups.get(g.id)
    groups.set(
      g.id,
      prior
        ? { ...commonSize(prior, g), members: [...new Set([...prior.members, ...g.members])] }
        : g,
    )
  }
  if (moved) {
    for (const [id, g] of groups) {
      const members = g.members.filter(
        (member) => !current.has(member) || owner(right, member) === id,
      )
      if (members.length) groups.set(id, { ...g, members })
      else {
        // An emptied former group can be drawn as a single removed label.
        groups.delete(id)
        if (!nodes.has(id)) nodes.set(id, { id, name: g.name, note: 'Removed' })
      }
    }
  }
  const edges = new Map<string, ViewEdge>()
  for (const edge of [...left.links, ...right.links]) {
    const prior = edges.get(key(edge))
    edges.set(key(edge), {
      ...edge,
      label: longer(prior?.label, edge.label),
      description: prior?.description || edge.description,
    })
  }
  const shared = await layoutView([...nodes.values()], [...edges.values()], [...groups.values()])
  return { shared, moved }
}
