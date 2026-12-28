type Location = string | string[]

interface Component {
  label: string
  /** Short description of what the named thing is, such as “method”. */
  kind?: string
  note?: string
  at?: Location
  icon?: 'browser' | 'client' | 'worker' | 'store' | 'code' | 'http' | 'class' | 'event'
  open?: string
  peek?: string[]
}

interface Link<NodeId extends string = string> {
  from: NodeId
  to: NodeId
  via?: Location
  label?: string
  description?: string
}

interface Scope {
  name: string
  nodes: Record<string, Component & { note: string }>
  groups?: Record<string, Component & { members: string[] }>
  links: Record<string, Link>
}

type NodeId<Nodes> = Extract<keyof Nodes, string>

// Preserve the declaring scope even when two links have identical endpoints.
declare const owner: unique symbol
type OwnedLinks<Name, Links> = {
  [Key in keyof Links]: Links[Key] & { readonly [owner]: Name }
}

export function scope<
  Name extends string,
  Nodes extends Scope['nodes'],
  Links extends Record<string, Link<NoInfer<NodeId<Nodes>>>>,
>(
  name: Name,
  definition: {
    nodes: Nodes
    groups?: Record<string, Component & { members: NoInfer<NodeId<Nodes>>[] }>
    links: Links
  },
) {
  return { ...definition, name, links: definition.links as OwnedLinks<Name, Links> }
}

type Arrow = [from: string, to: string]
export type SequenceStep = [from: string, to: string, children?: Arrow[]]
interface Steps {
  scope: Scope
  path: SequenceStep[]
}

type TitledLink = Link & { label: string; description: string }
type Group<T> = [T, T, ...T[]]
type Step<T> = T | Group<T>

/** The first link gets a number. The others are its lettered substeps. */
export function substeps<T extends Group<TitledLink>>(...links: T): T {
  return links
}

type ScopeStep<S extends Scope> = Step<TitledLink & NoInfer<S['links'][keyof S['links']]>>
export function steps<S extends Scope>(
  diagram: S,
  ...steps: [ScopeStep<S>, ...ScopeStep<S>[]]
): Steps {
  const links = new Set(Object.values(diagram.links))
  function arrow(edge: TitledLink): Arrow {
    if (!links.has(edge))
      throw new Error('Sequence step must use a named link from ' + diagram.name)
    if (!edge.label?.trim() || !edge.description?.trim())
      throw new Error('Add a label and description to each sequence link in ' + diagram.name)
    return [edge.from, edge.to]
  }
  return {
    scope: diagram,
    path: steps.map((step) =>
      Array.isArray(step) ? [...arrow(step[0]), step.slice(1).map(arrow)] : arrow(step),
    ),
  }
}

export function sequence(name: string, first: Steps, ...remaining: Steps[]) {
  const paths = Object.fromEntries(
    [first, ...remaining].map(({ scope, path }) => [scope.name, path]),
  )
  if (Object.keys(paths).length !== remaining.length + 1)
    throw new Error('Use one path per scope in ' + name)
  return { name, first, remaining, paths }
}

export function architecture(
  name: string,
  scopes: [Scope, ...Scope[]],
  sequences?: ReturnType<typeof sequence>[],
) {
  return {
    name,
    views: scopes.map(({ name, nodes, groups, links }, i) => ({
      name,
      nodes,
      ...(groups && { groups }),
      links: Object.values(links),
      detail: i > 0,
    })),
    ...(sequences && {
      sequences: sequences.map(({ name, first, remaining, paths }) => {
        for (const step of [first, ...remaining]) {
          if (!scopes.includes(step.scope))
            throw new Error(
              'Sequence scope must be included in the architecture: ' + step.scope.name,
            )
        }
        return { name, focus: first.scope.name, paths }
      }),
    }),
  }
}

export function comparison(
  name: string,
  before: ReturnType<typeof architecture>,
  after: ReturnType<typeof architecture>,
) {
  return { ...before, name, pair: { before: before.name, after } }
}
