import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import { annotate, extract, type ArchitectureGraph } from './extract.ts'
import { validate } from './catalog.ts'
import { overview, layoutView, type ViewNode } from './overview.ts'
import { diagrams } from './map.ts'
import { loadDefinition } from './definition.ts'
import { extractWorkspace } from './workspace.ts'
import { projections } from './views.ts'
import { fromSources } from './sources.ts'

const styles = ['Ports', 'Circuit', 'Outline']
const usage = [
  'bun run generate --workspace ROOT --map architecture.ts --out map.html',
  'bun run generate (--workspace ROOT | --project PATH/tsconfig.json | --graph graph.json) [--out map.html]',
  '  [--scope PROJECT_RELATIVE_DIR | --sources sources.json] [--focus NAME_OR_ID] [--json graph.json]',
  '  [--style Ports|Circuit|Outline] [--fragment [--compare]] [--tests] [--types] [--notes notes.json] [--views views.json]',
  '  Use --json alone to extract an index. Use --graph with --out to render it without re-indexing.',
].join('\n')

export function focusId(graph: ArchitectureGraph, name = '.') {
  if (graph.nodes.some((n) => n.id === name)) return name
  const matches = graph.nodes.filter((n) => n.name === name)
  if (matches.length === 1) return matches[0].id
  throw new Error(
    matches.length
      ? 'Ambiguous symbol. Use a full ID from ' + matches.map((n) => n.id).join(', ')
      : 'No symbol in this scope matches ' + name,
  )
}

const asset = (file: string) => Bun.file(resolve(import.meta.dir, '../assets', file)).text()

export async function render(
  graph: ArchitectureGraph,
  options: {
    focus?: string
    style?: string
    compare?: boolean
    fragment?: boolean
    types?: boolean
    views?: Parameters<typeof projections>[1]
  },
) {
  const views = await projections(graph, options.views ?? [], !!options.types)
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]))
  const target = focusId(graph, options.focus)
  if (!views.length || target !== '.') {
    const layout = target === '.' ? await overview(graph, !!options.types) : null
    const label =
      target === '.'
        ? graph.nodes.some((n) => n.kind === 'package')
          ? 'Packages'
          : 'Source'
        : nodes.get(target)!.name
    if (layout) views.push({ name: label, detail: false, layout })
    else {
      const focus = nodes.get(target)!
      const children = graph.nodes.filter((n) => n.parent === target && n.access === 'public')
      if (children.length > 24)
        throw new Error(
          'Choose meaningful boundaries with --map or --views. There are ' +
            children.length +
            ' public children at ' +
            target +
            '.',
        )
      const boxes: ViewNode[] = [focus, ...children].map((n) => ({
        id: n.id,
        name: n.name || '""',
        kind: n.kind,
        note: n.note,
      }))
      views.unshift({
        name: label,
        detail: false,
        layout: await layoutView(
          boxes,
          children.map((n) => ({ from: target, to: n.id, kind: 'contains' })),
        ),
      })
    }
  }
  // Keep indexing private. Ship the selected roles and their evidence only.
  const locate = (id: string) => {
    const n = nodes.get(id)!
    return n.line ? id.split('#')[0] + ':' + n.line : id
  }
  for (const v of views)
    for (const variant of [v.layout.Ports, v.layout.Circuit]) {
      for (const box of variant.boxes) {
        box.note ??= nodes.get(box.id)?.note
        box.locations = [locate(box.id)]
      }
      for (const l of variant.links) if (l.via) l.locations = [locate(l.via)]
    }
  return renderDiagrams({ name: nodes.get('.')!.name, views }, options)
}

export async function renderDiagrams(
  data: Awaited<ReturnType<typeof diagrams>>,
  options: { style?: string; fragment?: boolean; compare?: boolean } = {},
) {
  const style = options.style ?? styles[0]
  if (!styles.includes(style)) throw new Error('Unknown style. Choose ' + styles.join(', '))
  if (options.compare && (!options.fragment || options.style))
    throw new Error('Use --compare with --fragment and without --style.')
  const payload = JSON.stringify(data)
  // Put untrusted symbol names and optional user notes in an inert JSON element.
  const safe = payload.replaceAll('<', '\\u003c').replaceAll('>', '\\u003e')
  const root = 'arch-' + Bun.hash(payload + (options.compare ? 'compare' : style)).toString(36)
  const layout = options.compare ? await asset('compare.html') : await asset('single.html')
  const [template, css, js] = await Promise.all(
    ['explorer.html', 'explorer.css', 'explorer.js'].map(asset),
  )
  const fragment = template
    .replace('%%LAYOUT%%', () => layout)
    .replace('%%CSS%%', () => css)
    .replace('%%JS%%', () => js)
    .replaceAll('%%ROOT%%', root)
    .replaceAll('%%STYLE%%', style)
    .replace('%%GRAPH%%', () => safe)
  if (options.fragment) {
    if (Buffer.byteLength(fragment) >= 1_000_000)
      throw new Error(
        'Choose a narrower --scope for inline rendering, or omit --fragment for a standalone map.',
      )
    return fragment
  }
  return (await asset('page.html')).replace('%%EXPLORER%%', () => fragment)
}

async function main() {
  const { values } = parseArgs({
    options: {
      workspace: { type: 'string' },
      map: { type: 'string' },
      project: { type: 'string' },
      graph: { type: 'string' },
      sources: { type: 'string' },
      scope: { type: 'string' },
      focus: { type: 'string' },
      out: { type: 'string' },
      json: { type: 'string' },
      notes: { type: 'string' },
      views: { type: 'string' },
      style: { type: 'string' },
      fragment: { type: 'boolean' },
      tests: { type: 'boolean' },
      types: { type: 'boolean' },
      compare: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) return console.log(usage)
  if (
    [values.workspace, values.project, values.graph].filter(Boolean).length !== 1 ||
    !(values.json || values.out) ||
    (!values.project && values.scope) ||
    (values.graph && values.tests) ||
    (!values.out &&
      (values.views ||
        values.fragment ||
        values.compare ||
        values.style ||
        values.focus ||
        values.types))
  )
    throw new Error(usage)
  if (values.sources && (!values.workspace || values.tests))
    throw new Error('Use --sources with --workspace and without --tests.')
  const paths = [
    values.map,
    values.project,
    values.out,
    values.json,
    values.notes,
    values.views,
    values.workspace,
    values.sources,
    values.graph,
  ].filter((p): p is string => !!p)
  if (new Set(paths.map((p) => resolve(p))).size !== paths.length)
    throw new Error('Inputs and outputs must use different paths.')
  if (values.map) {
    if (
      !values.workspace ||
      !values.out ||
      values.json ||
      values.notes ||
      values.views ||
      values.sources ||
      values.types ||
      values.tests ||
      values.focus
    )
      throw new Error(usage)
    const data = await diagrams(resolve(values.workspace), await loadDefinition(values.map))
    await Bun.write(values.out, await renderDiagrams(data, values))
    console.log(
      data.views
        .map(
          (v) =>
            v.name +
            ' (' +
            v.layout.Ports.boxes.length +
            ' components, ' +
            v.layout.Ports.links.length +
            ' links)',
        )
        .join(', '),
    )
    return
  }
  const notes = values.notes ? await Bun.file(values.notes).json() : {}
  const graph = values.graph
    ? annotate(validate(await Bun.file(values.graph).json()), notes)
    : values.sources
      ? await fromSources(resolve(values.workspace!), await Bun.file(values.sources).json(), notes)
      : values.workspace
        ? extractWorkspace({ workspace: resolve(values.workspace), tests: values.tests, notes })
        : extract({ project: values.project!, scope: values.scope, tests: values.tests, notes })
  const views = values.views ? await Bun.file(values.views).json() : []
  if (values.json) await Bun.write(values.json, JSON.stringify(graph) + '\n')
  if (values.out) await Bun.write(values.out, await render(graph, { ...values, views }))
  console.log(
    graph.nodes.filter((n) => n.kind === 'file').length,
    'files,',
    graph.nodes.length,
    'symbols and containers,',
    graph.links.length,
    'relationships',
  )
}

if (import.meta.main)
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
