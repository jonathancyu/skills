import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { basename, isAbsolute, join, relative } from 'node:path'
import ts from 'typescript'
import {
  annotate,
  compare,
  diagnosticError,
  extractProgram,
  isImplementation,
  lineOf,
  slash,
  type ArchitectureGraph,
  type GraphLink,
  type GraphNode,
} from './extract.ts'

export interface WorkspaceOptions {
  workspace: string
  tests?: boolean
  notes?: Readonly<Record<string, string>>
}

const dependencySections = [
  'dependencies',
  'optionalDependencies',
  'peerDependencies',
  'devDependencies',
]
const sourceExtensions = ['.ts', '.tsx', '.cts', '.mts', '.js', '.jsx', '.cjs', '.mjs']

interface Manifest {
  name?: string
  workspaces?: string[] | { packages?: string[] }
}

interface WorkspacePackage {
  id: string
  name: string
  manifest: ts.JsonSourceFile
}

function readManifest(path: string) {
  const content = readFileSync(path, 'utf8')
  return {
    json: JSON.parse(content) as Manifest,
    source: ts.parseJsonText(path, content),
  }
}

function discoverPackages(root: string, workspaces: Manifest['workspaces']) {
  const patterns = Array.isArray(workspaces) ? workspaces : (workspaces?.packages ?? [])
  const packages: WorkspacePackage[] = []
  const excluded = patterns.filter((p) => p.startsWith('!')).map((p) => new Bun.Glob(p.slice(1)))
  const selected = new Set<string>()
  for (const pattern of patterns) {
    if (pattern.startsWith('!')) continue
    if (isAbsolute(pattern) || pattern.split('/').includes('..'))
      throw new Error('Workspace glob must be repository-relative.')
    const manifests = new Bun.Glob(pattern.replace(/\/$/, '') + '/package.json')
    for (const path of manifests.scanSync({ cwd: root, onlyFiles: true, followSymlinks: false })) {
      const id = slash(path)
        .replace(/\/package.json$/, '')
        .replace(/^\.\//, '')
      if (
        selected.has(id) ||
        id.split('/').includes('node_modules') ||
        excluded.some((e) => e.match(id))
      )
        continue
      selected.add(id)
      const { json, source } = readManifest(join(root, path))
      if (typeof json.name === 'string' && json.name)
        packages.push({ id, name: json.name, manifest: source })
    }
  }
  return packages.sort((a, b) => compare(a.id, b.id))
}

function manifestLinks(
  workspacePackage: WorkspacePackage,
  packagesByName: ReadonlyMap<string, string>,
) {
  const statement = workspacePackage.manifest.statements[0]
  if (
    !statement ||
    !ts.isExpressionStatement(statement) ||
    !ts.isObjectLiteralExpression(statement.expression)
  )
    return []
  const links: GraphLink[] = []
  for (const section of statement.expression.properties) {
    if (
      !ts.isPropertyAssignment(section) ||
      !ts.isStringLiteral(section.name) ||
      !dependencySections.includes(section.name.text) ||
      !ts.isObjectLiteralExpression(section.initializer)
    )
      continue
    for (const entry of section.initializer.properties) {
      if (
        !ts.isPropertyAssignment(entry) ||
        !ts.isStringLiteral(entry.name) ||
        !ts.isStringLiteral(entry.initializer)
      )
        continue
      const target = packagesByName.get(entry.name.text)
      if (!target || target === workspacePackage.id) continue
      links.push({
        from: workspacePackage.id,
        to: target,
        kind: 'dependency',
        line: lineOf(entry, workspacePackage.manifest),
        path: workspacePackage.id + '/package.json',
      })
    }
  }
  return links
}

function fallbackHost(
  root: string,
  options: ts.CompilerOptions,
  packagesByName: ReadonlyMap<string, string>,
) {
  const host = ts.createCompilerHost(options)
  const fileExists = host.fileExists.bind(host)
  const readFile = host.readFile.bind(host)
  const directoryExists = host.directoryExists?.bind(host) ?? ts.sys.directoryExists
  const realpath = host.realpath?.bind(host) ?? ts.sys.realpath ?? realpathSync

  function workspaceEquivalent(path: string) {
    const parts = slash(relative(root, path)).split('/')
    if (parts[0] === '..') return
    const index = parts.lastIndexOf('node_modules') + 1
    if (!index || !parts[index]) return
    const end = index + (parts[index].startsWith('@') ? 2 : 1)
    const name = parts.slice(index, end).join('/')
    const target = packagesByName.get(name)
    if (target) return join(root, target, ...parts.slice(end))
    // Let TypeScript inspect a local package's scope even before package installation.
    if (end > parts.length && [...packagesByName.keys()].some((pkg) => pkg.startsWith(name + '/')))
      return root
  }

  host.fileExists = (path) => fileExists(path) || fileExists(workspaceEquivalent(path) ?? path)
  host.readFile = (path) => readFile(path) ?? readFile(workspaceEquivalent(path) ?? path)
  host.directoryExists = (path) => {
    if (directoryExists(path)) return true
    const equivalent = workspaceEquivalent(path)
    return (
      Boolean(equivalent && directoryExists(equivalent)) ||
      /(?:^|\/)node_modules$/.test(slash(relative(root, path)))
    )
  }
  host.realpath = (path) =>
    realpath(fileExists(path) || directoryExists(path) ? path : (workspaceEquivalent(path) ?? path))
  return host
}

function packageProgram(
  root: string,
  directory: string,
  source: string,
  tests: boolean,
  packagesByName: ReadonlyMap<string, string>,
) {
  const roots = ts.sys
    .readDirectory(source, sourceExtensions, ['**/node_modules/**', '**/dist/**'])
    .filter((file) => isImplementation(slash(relative(source, file)), tests))
    .sort(compare)
  if (!roots.length) return
  const config = join(directory, 'tsconfig.json')
  const configured = existsSync(config)
    ? ts.getParsedCommandLineOfConfigFile(
        config,
        { noEmit: true, allowJs: true },
        {
          ...ts.sys,
          onUnRecoverableConfigFileDiagnostic: diagnosticError,
        },
      )
    : undefined
  const problem = configured?.errors.find((error) => error.code !== 18003)
  if (problem) diagnosticError(problem)
  const options: ts.CompilerOptions = configured?.options ?? {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    types: [],
    allowJs: true,
    noEmit: true,
    skipLibCheck: true,
  }
  // Include configured declaration files even when they are outside src.
  const rootNames = [
    ...new Set([
      ...roots,
      ...(configured?.fileNames.filter((file) => /\.d\.[cm]?ts$/i.test(file)) ?? []),
    ]),
  ]
  return ts.createProgram({
    rootNames,
    options,
    projectReferences: configured?.projectReferences,
    host: fallbackHost(root, options, packagesByName),
  })
}

function portableSignature(signature: string, root: string) {
  return signature.replace(/import\("([^"]+)"\)/g, (match, path: string) => {
    if (!isAbsolute(path)) return match
    const workspaceRelative = slash(relative(root, path))
    const packagePath = workspaceRelative.split('/node_modules/').at(-1) ?? workspaceRelative
    return 'import("' + (packagePath.startsWith('../') ? basename(path) : packagePath) + '")'
  })
}

export function extractWorkspace({
  workspace,
  tests = false,
  notes = {},
}: WorkspaceOptions): ArchitectureGraph {
  if (!isAbsolute(workspace)) throw new Error('Workspace must be an absolute directory path.')
  const root = realpathSync(workspace)
  const { json } = readManifest(join(root, 'package.json'))
  const packages = discoverPackages(root, json.workspaces)
  if (!packages.length)
    throw new Error('No workspace packages found. Supply --project or --workspace with --sources.')
  const packagesByName = new Map<string, string>()
  const packageIds = new Set<string>()
  for (const { id, name } of packages) {
    if (packagesByName.has(name)) throw new Error('Duplicate workspace package name ' + name)
    packagesByName.set(name, id)
    packageIds.add(id)
  }

  function workspaceOwner(path: string) {
    const parts = path.split('/')
    if (parts[0] === 'scripts') return 'scripts'
    for (let i = parts.length; i > 0; i--) {
      const candidate = parts.slice(0, i).join('/')
      if (packageIds.has(candidate)) return candidate
    }
  }

  function inWorkspaceSource(path: string) {
    const owner = workspaceOwner(path)
    return Boolean(
      owner &&
      (owner === 'scripts' ? path.startsWith('scripts/') : path.startsWith(owner + '/src/')),
    )
  }

  const nodes = new Map<string, GraphNode>()
  nodes.set('.', {
    id: '.',
    name: json.name || basename(root),
    kind: 'scope',
    parent: null,
    access: 'public',
  })
  for (const { id, name } of packages)
    nodes.set(id, { id, name, kind: 'package', parent: '.', access: 'public' })

  const links = new Map<string, GraphLink>()
  function addLink(link: GraphLink) {
    const key = [link.from, link.to, link.kind, link.path ?? ''].join('\0')
    if (!links.has(key)) links.set(key, link)
  }
  for (const workspacePackage of packages) {
    for (const link of manifestLinks(workspacePackage, packagesByName)) addLink(link)
  }

  const units = packages.map(({ id }) => ({ id, source: id + '/src' }))
  units.push({ id: 'scripts', source: 'scripts' })
  for (const unit of units) {
    const program = packageProgram(
      root,
      join(root, unit.id),
      join(root, unit.source),
      tests,
      packagesByName,
    )
    if (!program) continue
    if (unit.id === 'scripts')
      nodes.set('scripts', {
        id: 'scripts',
        name: 'Scripts',
        kind: 'directory',
        parent: '.',
        access: 'public',
      })
    const graph = extractProgram({
      program,
      root,
      tests,
      include: inWorkspaceSource,
      workspaceOwner,
      analyze: (path) => workspaceOwner(path) === unit.id,
    })
    for (const node of graph.nodes) {
      if (workspaceOwner(node.id) !== unit.id || node.id === unit.id || node.id === unit.source)
        continue
      if (node.parent === unit.source) node.parent = unit.id
      if (node.signature) node.signature = portableSignature(node.signature, root)
      nodes.set(node.id, node)
    }
    for (const link of graph.links) addLink(link)
  }

  return annotate(
    {
      version: 1,
      typescript: ts.version,
      nodes: [...nodes.values()].sort((a, b) => compare(a.id, b.id)),
      links: [...links.entries()]
        .sort(([a], [b]) => compare(a, b))
        .map(([, link]) => link)
        .filter((link) => nodes.has(link.from) && nodes.has(link.to)),
    },
    notes,
  )
}
