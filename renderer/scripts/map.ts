import type { SequenceStep } from './model.ts'
import { alignPair } from './paired-layout.ts'
import { readFileSync, statSync } from 'node:fs'
import { sourcePath } from './catalog.ts'
import { layoutView, type ViewEdge, type ViewNode, type ViewGroup } from './overview.ts'

export type Location = string | string[]
interface Component {
  label: string
  kind?: string
  note?: string
  peek?: string[]
  at?: Location
  icon?: string
  open?: string
}
interface Relation {
  from: string
  to: string
  via?: Location
  label?: string
  description?: string
}
interface Diagram {
  name: string
  detail?: boolean
  nodes: Record<string, Component>
  groups?: Record<string, Component & { members: string[] }>
  links: Relation[]
}
export interface MapInput extends Snapshot {
  pair?: { before: string; after: Snapshot }
}
interface Snapshot {
  name: string
  views: Diagram[]
  sequences?: Sequence[]
}

// Ordered pairs are references to existing connections, never new geometry.
// Each projection can have different steps at its own level of abstraction.
interface Sequence {
  name: string
  focus: string
  paths: Record<string, SequenceStep[]>
}

function checkSequences(input: MapInput, byName: Map<string, Diagram>) {
  if (input.sequences === undefined) return
  if (!Array.isArray(input.sequences)) throw new Error('Expected an array of sequences')
  const seen = new Set<string>()
  for (const item of input.sequences) {
    const label = clean(item?.name, 'sequence name')
    const slug = label.toLowerCase().replace(/\s+/g, '-')
    if (seen.has(slug) || label !== item.name)
      throw new Error('Duplicate or padded sequence ' + label)
    seen.add(slug)
    if (!item.paths || !Object.hasOwn(item.paths, item.focus) || !byName.has(item.focus))
      throw new Error('Missing focus path in ' + label)
    for (const [key, steps] of Object.entries(item.paths)) {
      const view = byName.get(key)
      if (!view || !Array.isArray(steps) || !steps.length)
        throw new Error('Expected steps in ' + label + ' / ' + key)
      const validate = (pair: [string, string], context: string) => {
        const edge =
          Array.isArray(pair) &&
          pair.length === 2 &&
          view.links.find((e) => e.from === pair[0] && e.to === pair[1])
        if (!edge) throw new Error(context + ' must reference an existing directed edge')
        if (!edge.label?.trim() || !edge.description?.trim())
          throw new Error(context + ' needs a concise edge label and description')
      }
      for (const [j, step] of steps.entries()) {
        const context = 'Sequence ' + label + ' / ' + key + ' step ' + (j + 1)
        if (!Array.isArray(step) || step.length < 2 || step.length > 3)
          throw new Error(context + ' must reference an existing directed edge')
        validate([step[0], step[1]], context)
        if (step.length === 3) {
          const children = step[2]
          if (!Array.isArray(children) || !children.length)
            throw new Error(context + ' has empty substeps')
          for (const [i, child] of children.entries())
            validate(child, context + ' substep ' + (i + 1))
        }
      }
    }
  }
  return input.sequences
}

const icons = ['browser', 'client', 'worker', 'store', 'code', 'http', 'class', 'event']
function clean(value: string, what: string) {
  if (typeof value !== 'string' || !value.trim() || /[\r\n]/.test(value))
    throw new Error('Expected a short ' + what)
  return value.trim()
}
// Verify locations privately. Keep file excerpts, query strings and machine paths out of HTML.
function bind(root: string | undefined) {
  const files = new Map<string, string[]>()
  return (where: Location | undefined, context: string) => {
    if (root === undefined) {
      if (where !== undefined) throw new Error('Add --workspace to resolve sources for ' + context)
      return undefined
    }
    const locations = Array.isArray(where) ? where : [where]
    if (!locations.length) throw new Error('Missing evidence for ' + context)
    return locations.map((item) => {
      if (typeof item !== 'string') throw new Error('Missing evidence for ' + context)
      const literal = item.indexOf('::')
      const split = literal >= 0 ? literal : item.lastIndexOf(':')
      if (split < 1) throw new Error('Expected path:line or path::unique fragment for ' + context)
      const path = item.slice(0, split)
      if (!files.has(path)) {
        if (path !== sourcePath(root, path))
          throw new Error('Use canonical repository path for ' + context)
        const absolute = root + '/' + path
        if (!statSync(absolute).isFile()) throw new Error('Expected source file for ' + context)
        files.set(path, readFileSync(absolute, 'utf8').split(/\r?\n/))
      }
      const lines = files.get(path)!
      let line = Number(item.slice(split + 1))
      if (literal >= 0) {
        const token = clean(item.slice(literal + 2), 'anchor for ' + context)
        line = lines.findIndex((s) => s.includes(token)) + 1
        if (!line || lines.some((s, i) => i + 1 > line && s.includes(token)))
          throw new Error('Missing or ambiguous source anchor for ' + context + ' in ' + path)
      }
      if (!Number.isSafeInteger(line) || line < 1 || !lines[line - 1]?.trim())
        throw new Error('Missing or blank source line ' + path + ':' + line + ' for ' + context)
      return path + ':' + line
    })
  }
}

export async function diagrams(root: string | undefined, input: MapInput) {
  if (!input.pair) return snapshot(root, input)
  const { before, after } = input.pair
  const first = await snapshot(root, input)
  const second = await snapshot(root, after)
  const children = new Map(first.views.slice(1).map((view) => [view.name, view]))
  for (const [i, right] of second.views.entries()) {
    const left = i === 0 ? first.views[0] : children.get(right.name)
    if (left) await alignPair(left.layout, right.layout)
    else
      for (const layout of Object.values(right.layout))
        for (const item of [...layout.boxes, ...layout.groups, ...layout.links])
          item.change = 'added'
  }
  return { ...first, pair: { before: clean(before, 'before title'), after: second } }
}

async function snapshot(root: string | undefined, input: Snapshot) {
  const name = clean(input?.name, 'project name')
  const defs = input.views
  if (!Array.isArray(defs) || !defs.length || defs[0].detail)
    throw new Error('Start with a visible diagram.')
  const byName = new Map(defs.map((v) => [clean(v.name, 'diagram name'), v]))
  if (byName.size !== defs.length) throw new Error('Duplicate diagram name.')
  const slugs = new Set([...byName.keys()].map((n) => n.toLowerCase().replace(/\s+/g, '-')))
  if (slugs.size !== byName.size || defs.some((v) => v.name !== v.name.trim()))
    throw new Error('Use distinct diagram links without leading or trailing spaces.')
  const locate = bind(root)
  const reachable = new Set(defs.filter((v) => !v.detail).map((v) => v.name))
  const views = []
  for (const view of defs) {
    const context = view.name
    const component = (id: string, b: Component): ViewNode => {
      if (!id.trim() || id === '.' || !b || (b.icon && !icons.includes(b.icon)))
        throw new Error('Invalid component or icon in ' + context + ' / ' + id)
      if (b.open !== undefined && (!byName.has(b.open) || b.open === context))
        throw new Error('Unknown or recursive drill-down ' + b.open + ' on ' + id)
      return {
        id,
        name: clean(b.label, 'component name'),
        kind: b.kind === undefined ? undefined : clean(b.kind, 'component kind'),
        note: b.note && clean(b.note, 'responsibility'),
        icon: b.icon,
        open: b.open,
        locations: locate(b.at, context + ' / ' + id),
      }
    }
    const nodes = Object.entries(view.nodes ?? {}).map(([key, item]) => {
      const node = component(key, item)
      if (!node.note)
        throw new Error('Add a visible responsibility (note) to ' + context + ' / ' + key)
      if (item.peek !== undefined) {
        const child = node.open && byName.get(node.open)
        if (
          !child ||
          !Array.isArray(item.peek) ||
          new Set(item.peek).size !== item.peek.length ||
          item.peek.some(
            (id) =>
              typeof id !== 'string' ||
              (!Object.hasOwn(child.nodes, id) && !Object.hasOwn(child.groups ?? {}, id)),
          )
        )
          throw new Error(
            'Expected peek to reference components in the target of ' + context + ' / ' + key,
          )
        node.peek = item.peek
      }
      return node
    })
    const groups: ViewGroup[] = Object.entries(view.groups ?? {}).map(([key, item]) => {
      if (Object.hasOwn(view.nodes, key))
        throw new Error('Group and member ids must differ in ' + context)
      return { ...component(key, item), members: item.members }
    })
    if (!nodes.length || nodes.length > 24)
      throw new Error('Choose between 1 and 24 components in ' + context)
    const seen = new Set<string>()
    if (!Array.isArray(view.links)) throw new Error('Expected links in ' + context)
    const edges: ViewEdge[] = view.links.map((l) => {
      const key = JSON.stringify([l.from, l.to])
      if (
        !Object.hasOwn(view.nodes, l.from) ||
        !Object.hasOwn(view.nodes, l.to) ||
        l.from === l.to ||
        seen.has(key)
      )
        throw new Error(
          'Invalid or duplicate connection in ' + context + ': ' + l.from + ' → ' + l.to,
        )
      seen.add(key)
      const locations = locate(l.via, context + ' / ' + l.from + ' → ' + l.to)
      return {
        from: l.from,
        to: l.to,
        kind: 'declared',
        locations,
        label: l.label && clean(l.label, 'connection label'),
        description: l.description && clean(l.description, 'step description'),
      }
    })
    views.push({
      name: context,
      detail: !!view.detail,
      layout: await layoutView(nodes, edges, groups),
    })
  }
  for (const name of reachable) {
    const view = byName.get(name)!
    for (const b of [...Object.values(view.nodes), ...Object.values(view.groups ?? {})])
      if (b.open) reachable.add(b.open)
  }
  for (const v of defs)
    if (!reachable.has(v.name)) throw new Error('Unreachable drill-down ' + v.name)
  const sequences = checkSequences(input, byName)
  return { name, views, ...(sequences?.length ? { sequences } : {}) }
}
