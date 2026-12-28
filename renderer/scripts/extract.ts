import { realpathSync } from 'node:fs'
import { basename, dirname, relative, resolve, sep } from 'node:path'
import ts from 'typescript'

export type NodeKind =
  | 'scope'
  | 'package'
  | 'directory'
  | 'file'
  | 'export'
  | 'namespace'
  | 'class'
  | 'interface'
  | 'type'
  | 'enum'
  | 'function'
  | 'value'
  | 'method'
  | 'constructor'
  | 'accessor'
  | 'field'

export type NodeAccess = 'public' | 'protected' | 'private' | 'local'

export interface GraphNode {
  id: string
  name: string
  kind: NodeKind
  parent: string | null
  access: NodeAccess
  line?: number
  static?: true
  note?: string
  signature?: string
}

export type LinkKind =
  | 'call'
  | 'new'
  | 'read'
  | 'write'
  | 'type'
  | 'exposes'
  | 'implements'
  | 'dependency'
  | 'import'
  | 'artifact'

export interface GraphLink {
  from: string
  to: string
  kind: LinkKind
  line: number
  path?: string
}

export interface ArchitectureGraph {
  version: 1
  typescript: string
  python?: string
  nodes: GraphNode[]
  links: GraphLink[]
}

export interface ExtractOptions {
  project: string
  scope?: string
  tests?: boolean
  notes?: Readonly<Record<string, string>>
}

const testPath =
  /(?:^|\/)(?:__tests__|tests?|spec|__fixtures__|fixtures)(?:\/|$)|(?:^|[./-])(?:test|spec|fixture)(?:[.-]|$)/
const sourceExtension = /\.(?:[cm]?[jt]s|[jt]sx)$/i
export const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
export const slash = (path: string) => path.split(sep).join('/')

export function isImplementation(path: string, tests = false) {
  return (
    path !== '..' &&
    !path.startsWith('../') &&
    sourceExtension.test(path) &&
    !/\.d\.[cm]?ts$/i.test(path) &&
    !path.split('/').some((part) => part === 'node_modules' || part === 'dist') &&
    basename(path) !== 'routeTree.gen.ts' &&
    (tests || !testPath.test(path))
  )
}

export function lineOf(node: ts.Node, file = node.getSourceFile()) {
  return file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind) {
  return (
    ts.canHaveModifiers(node) &&
    Boolean(ts.getModifiers(node)?.some((modifier) => modifier.kind === kind))
  )
}

function memberAccess(node: ts.NamedDeclaration): NodeAccess {
  if (
    (node.name && ts.isPrivateIdentifier(node.name)) ||
    hasModifier(node, ts.SyntaxKind.PrivateKeyword)
  ) {
    return 'private'
  }
  return hasModifier(node, ts.SyntaxKind.ProtectedKeyword) ? 'protected' : 'public'
}

function nameText(node: ts.Node | undefined) {
  if (
    node &&
    (ts.isIdentifier(node) ||
      ts.isPrivateIdentifier(node) ||
      ts.isStringLiteralLike(node) ||
      ts.isNumericLiteral(node))
  ) {
    return node.text
  }
}

function declarationName(node: ts.NamedDeclaration) {
  if (ts.isConstructorDeclaration(node)) return 'constructor'
  if (ts.isCallSignatureDeclaration(node)) return 'call'
  if (ts.isConstructSignatureDeclaration(node)) return 'new'
  if (ts.isIndexSignatureDeclaration(node)) return '[index]'
  if (ts.isExportAssignment(node)) return 'default'
  if (node.name && ts.isComputedPropertyName(node.name)) {
    const expression = node.name.expression
    if (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression)) {
      return '[' + expression.expression.text + '.' + expression.name.text + ']'
    }
    return nameText(expression)
  }
  return (
    nameText(node.name) ?? (hasModifier(node, ts.SyntaxKind.DefaultKeyword) ? 'default' : undefined)
  )
}

function unwrap(expression: ts.Expression) {
  while (
    ts.isAsExpression(expression) ||
    ts.isSatisfiesExpression(expression) ||
    ts.isParenthesizedExpression(expression) ||
    ts.isNonNullExpression(expression)
  ) {
    expression = expression.expression
  }
  return expression
}

export function diagnosticError(diagnostic: ts.Diagnostic): never {
  throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '))
}

function isReferenceName(node: ts.Identifier): boolean {
  const parent = node.parent
  if (ts.isQualifiedName(parent)) return parent.right !== node
  if (ts.isPropertyAccessExpression(parent)) return parent.name !== node
  return !('name' in parent && parent.name === node)
}

function referenceKind(node: ts.Node, typeOnly: boolean): LinkKind {
  if (typeOnly) return 'type'
  let expression = node
  let parent = expression.parent
  while (
    ts.isParenthesizedExpression(parent) ||
    ts.isNonNullExpression(parent) ||
    ts.isAsExpression(parent) ||
    ts.isSatisfiesExpression(parent)
  ) {
    expression = parent
    parent = parent.parent
  }
  if (
    (ts.isCallExpression(parent) || ts.isTaggedTemplateExpression(parent)) &&
    (ts.isCallExpression(parent) ? parent.expression : parent.tag) === expression
  )
    return 'call'
  if (ts.isNewExpression(parent) && parent.expression === expression) return 'new'
  if (
    ts.isBinaryExpression(parent) &&
    parent.left === expression &&
    parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
    parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment
  )
    return 'write'
  if (
    (ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) &&
    (parent.operator === ts.SyntaxKind.PlusPlusToken ||
      parent.operator === ts.SyntaxKind.MinusMinusToken)
  )
    return 'write'
  if (ts.isDeleteExpression(parent)) return 'write'
  return 'read'
}

type SourceMember = ts.ClassElement | ts.TypeElement | ts.ObjectLiteralElementLike | ts.EnumMember
type TopDeclaration =
  | ts.ClassDeclaration
  | ts.InterfaceDeclaration
  | ts.TypeAliasDeclaration
  | ts.EnumDeclaration
  | ts.FunctionDeclaration
  | ts.ModuleDeclaration
  | ts.VariableDeclaration
  | ts.ExportAssignment

function topKind(node: TopDeclaration, checker: ts.TypeChecker): NodeKind {
  if (ts.isClassDeclaration(node)) return 'class'
  if (ts.isInterfaceDeclaration(node)) return 'interface'
  if (ts.isTypeAliasDeclaration(node)) return 'type'
  if (ts.isEnumDeclaration(node)) return 'enum'
  if (ts.isFunctionDeclaration(node)) return 'function'
  if (ts.isModuleDeclaration(node)) return 'namespace'
  const expression = ts.isExportAssignment(node) ? node.expression : node.initializer
  if (!expression) return 'value'
  const initializer = unwrap(expression)
  if (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) return 'function'
  const type = checker.getTypeAtLocation(node)
  if (!type.isUnion() && checker.getSignaturesOfType(type, ts.SignatureKind.Call).length)
    return 'function'
  return 'value'
}

function isTopDeclaration(node: ts.Node): node is TopDeclaration {
  return (
    ts.isClassDeclaration(node) ||
    ts.isInterfaceDeclaration(node) ||
    ts.isTypeAliasDeclaration(node) ||
    ts.isEnumDeclaration(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isModuleDeclaration(node) ||
    ts.isVariableDeclaration(node) ||
    ts.isExportAssignment(node)
  )
}

function isDeclarationWithin(node: ts.Node, branches: readonly ts.Node[]) {
  for (let parent: ts.Node | undefined = node; parent; parent = parent.parent) {
    if (branches.includes(parent)) return true
  }
  return false
}

// Parse and resolve the project without loading its source as executable code or running its plugins.
export function extract({
  project,
  scope = '.',
  tests = false,
  notes = {},
}: ExtractOptions): ArchitectureGraph {
  const config = realpathSync(project)
  const root = realpathSync(resolve(dirname(config), scope))
  const parsed = ts.getParsedCommandLineOfConfigFile(
    config,
    { noEmit: true },
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: diagnosticError,
    },
  )
  if (!parsed) throw new Error('Could not parse ' + config)
  if (parsed.errors.length) diagnosticError(parsed.errors[0])
  const program = ts.createProgram({
    rootNames: [...parsed.fileNames].sort(compare),
    options: parsed.options,
    projectReferences: parsed.projectReferences,
  })
  const graph = extractProgram({ program, root, tests })
  if (graph.nodes.length === 1)
    throw new Error('No implementation files in scope. Choose a tsconfig that includes the source.')
  return annotate(graph, notes)
}

interface ProgramExtractOptions {
  program: ts.Program
  root: string
  tests: boolean
  include?: (path: string) => boolean
  analyze?: (path: string) => boolean
  workspaceOwner?: (path: string) => string | undefined
}

export function extractProgram({
  program,
  root,
  tests,
  include,
  analyze,
  workspaceOwner,
}: ProgramExtractOptions): ArchitectureGraph {
  const checker = program.getTypeChecker()
  const files = program
    .getSourceFiles()
    .filter((file) => {
      const path = slash(relative(root, file.fileName))
      return !file.isDeclarationFile && isImplementation(path, tests) && (!include || include(path))
    })
    .sort((a, b) => compare(a.fileName, b.fileName))

  const nodes = new Map<string, GraphNode>()
  const owners = new Map<ts.Node, string>()
  const filesByPath = new Map<ts.SourceFile, string>()
  const links = new Map<string, GraphLink>()
  const serviceMembers = new Set<string>()

  function put(node: GraphNode) {
    const existing = nodes.get(node.id)
    if (existing) return existing
    nodes.set(node.id, node)
    return node
  }

  put({ id: '.', name: basename(root), kind: 'scope', parent: null, access: 'public' })

  function folder(path: string): string {
    if (!nodes.has(path)) {
      put({
        id: path,
        name: basename(path),
        kind: 'directory',
        parent: folder(slash(dirname(path))),
        access: 'public',
      })
    }
    return path
  }

  function moduleExports(node: ts.SourceFile | ts.ModuleDeclaration) {
    const symbol = checker.getSymbolAtLocation(ts.isSourceFile(node) ? node : node.name)
    return symbol ? checker.getExportsOfModule(symbol) : []
  }

  function declarations(symbol: ts.Symbol) {
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
    return target.declarations ?? []
  }

  function signature(node: ts.NamedDeclaration, kind: NodeKind) {
    const flags = ts.TypeFormatFlags.NoTruncation
    if (ts.isFunctionLike(node)) {
      const resolved = checker.getSignatureFromDeclaration(node)
      if (resolved) return checker.signatureToString(resolved, node, flags)
    }
    if (kind === 'field' || kind === 'accessor' || kind === 'method' || kind === 'function') {
      const symbol = node.name && checker.getSymbolAtLocation(node.name)
      if (symbol)
        return checker.typeToString(checker.getTypeOfSymbolAtLocation(symbol, node), node, flags)
    }
  }

  function declare(
    node: ts.NamedDeclaration,
    parent: GraphNode,
    kind: NodeKind,
    access: NodeAccess,
    name = declarationName(node),
  ) {
    if (!name) return
    const isStatic = hasModifier(node, ts.SyntaxKind.StaticKeyword)
    const separator = parent.kind === 'file' ? '#' : '.'
    const id = parent.id + separator + (isStatic ? 'static:' : '') + name
    const graphNode = put({
      id,
      name,
      kind,
      parent: parent.id,
      access,
      line: lineOf(node),
      ...(isStatic ? { static: true as const } : {}),
      signature: signature(node, kind),
    })
    owners.set(node, id)
    if (node.name) owners.set(node.name, id)
    return graphNode
  }

  function addMember(node: SourceMember, parent: GraphNode) {
    if (ts.isClassStaticBlockDeclaration(node) || ts.isSpreadAssignment(node)) return
    if (ts.isConstructorDeclaration(node)) {
      for (const parameter of node.parameters) {
        if (ts.isParameterPropertyDeclaration(parameter, node)) {
          declare(parameter, parent, 'field', memberAccess(parameter))
        }
      }
    }
    const initializer =
      ts.isPropertyDeclaration(node) || ts.isPropertyAssignment(node) ? node.initializer : undefined
    const value = initializer && unwrap(initializer)
    let kind: NodeKind = 'field'
    if (ts.isConstructorDeclaration(node)) {
      kind = 'constructor'
    } else if (ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)) {
      kind = 'accessor'
    } else if (
      ts.isMethodDeclaration(node) ||
      ts.isMethodSignature(node) ||
      ts.isCallSignatureDeclaration(node) ||
      ts.isConstructSignatureDeclaration(node) ||
      (ts.isPropertySignature(node) && node.type && ts.isFunctionTypeNode(node.type)) ||
      (value && (ts.isArrowFunction(value) || ts.isFunctionExpression(value)))
    ) {
      kind = 'method'
    }
    const member = declare(node, parent, kind, memberAccess(node))
    if (member && value && ts.isObjectLiteralExpression(value)) {
      for (const property of value.properties) addMember(property, member)
    }
    return member
  }

  function addServiceMembers(node: ts.ClassDeclaration, component: GraphNode) {
    if (!node.name || !node.heritageClauses?.length) return
    const classSymbol = checker.getSymbolAtLocation(node.name)
    if (!classSymbol) return
    const staticType = checker.getTypeOfSymbolAtLocation(classSymbol, node)
    const service = checker.getPropertyOfType(staticType, 'Service')
    if (!service) return
    const serviceType = checker.getTypeOfSymbolAtLocation(service, node)
    for (const property of checker.getPropertiesOfType(serviceType)) {
      for (const declaration of declarations(property)) {
        // The factory supplies the contract type. Only expose members declared in this class's own heritage.
        if (
          (ts.isPropertySignature(declaration) || ts.isMethodSignature(declaration)) &&
          isDeclarationWithin(declaration, node.heritageClauses)
        ) {
          const member = addMember(declaration, component)
          if (member) serviceMembers.add(member.id)
        }
      }
    }
  }

  function addBinding(
    node: ts.BindingName,
    parent: GraphNode,
    exported: ReadonlyMap<string, readonly ts.Declaration[]>,
  ) {
    if (ts.isIdentifier(node)) return
    for (const element of node.elements) {
      if (!ts.isBindingElement(element)) continue
      if (ts.isIdentifier(element.name)) {
        declare(
          element,
          parent,
          'value',
          exported.get(element.name.text)?.includes(element) ? 'public' : 'local',
        )
      } else {
        addBinding(element.name, parent, exported)
      }
    }
  }

  function addTopLevel(
    node: ts.Node,
    parent: GraphNode,
    exported: ReadonlyMap<string, readonly ts.Declaration[]>,
    exportedStatement = false,
  ) {
    if (ts.isVariableStatement(node)) {
      for (const declaration of node.declarationList.declarations) {
        addTopLevel(declaration, parent, exported, hasModifier(node, ts.SyntaxKind.ExportKeyword))
      }
      return
    }
    if (!isTopDeclaration(node)) return
    if (ts.isVariableDeclaration(node) && !ts.isIdentifier(node.name)) {
      addBinding(node.name, parent, exported)
      return
    }
    const name = declarationName(node)
    if (!name) return
    const publicName = hasModifier(node, ts.SyntaxKind.DefaultKeyword) ? 'default' : name
    const isPublic =
      exported.get(publicName)?.includes(node) ||
      ts.isExportAssignment(node) ||
      exportedStatement ||
      hasModifier(node, ts.SyntaxKind.ExportKeyword)
    const component = declare(
      node,
      parent,
      topKind(node, checker),
      isPublic ? 'public' : 'local',
      name,
    )
    if (!component) return

    if (
      ts.isClassDeclaration(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isEnumDeclaration(node)
    ) {
      for (const member of node.members) addMember(member, component)
    }
    if (ts.isClassDeclaration(node)) addServiceMembers(node, component)
    if (ts.isTypeAliasDeclaration(node) && ts.isTypeLiteralNode(node.type)) {
      for (const member of node.type.members) addMember(member, component)
    }
    const init = ts.isVariableDeclaration(node)
      ? node.initializer
      : ts.isExportAssignment(node)
        ? node.expression
        : undefined
    const value = init && unwrap(init)
    if (value && ts.isObjectLiteralExpression(value)) {
      for (const property of value.properties) addMember(property, component)
    }
    if (ts.isModuleDeclaration(node) && node.body && ts.isModuleBlock(node.body)) {
      const namespaceExports = new Map(
        moduleExports(node).map((symbol) => [symbol.name, declarations(symbol)]),
      )
      for (const statement of node.body.statements)
        addTopLevel(statement, component, namespaceExports)
    }
  }

  for (const file of files) {
    const id = slash(relative(root, file.fileName))
    const component = put({
      id,
      name: basename(id),
      kind: 'file',
      parent: folder(slash(dirname(id))),
      access: 'public',
    })
    owners.set(file, id)
    filesByPath.set(file, id)
    const exports = moduleExports(file)
    const exported = new Map(exports.map((symbol) => [symbol.name, declarations(symbol)]))
    for (const statement of file.statements) addTopLevel(statement, component, exported)
    for (const symbol of exports) {
      const exportId = id + '#' + symbol.name
      const origin = symbol.declarations?.[0]
      if (nodes.has(exportId) || !origin) continue
      const local = origin.getSourceFile() === file
      put({
        id: exportId,
        name: symbol.name,
        kind: 'export',
        parent: id,
        access: 'public',
        ...(local ? { line: lineOf(origin) } : {}),
      })
      if (local && ts.isExportSpecifier(origin)) owners.set(origin, exportId)
    }
  }

  function targets(symbol: ts.Symbol | undefined) {
    if (!symbol) return []
    const resolved = declarations(symbol)
      .map((node) => owners.get(node))
      .filter((id) => id !== undefined)
    return [
      ...new Set(
        resolved.length
          ? resolved
          : checker
              .getRootSymbols(symbol)
              .flatMap(declarations)
              .map((node) => owners.get(node))
              .filter((id) => id !== undefined),
      ),
    ]
  }

  function addLink(from: string, to: string, kind: LinkKind, node: ts.Node, path?: string) {
    if (from === to) return
    const key = [from, to, kind, path ?? ''].join('\0')
    if (!links.has(key))
      links.set(key, { from, to, kind, line: lineOf(node), ...(path ? { path } : {}) })
  }

  function referenceSymbol(node: ts.Node) {
    if (ts.isPropertyAccessExpression(node)) return checker.getSymbolAtLocation(node.name)
    if (ts.isElementAccessExpression(node)) {
      const argument = unwrap(node.argumentExpression)
      if (ts.isStringLiteralLike(argument) || ts.isNumericLiteral(argument)) {
        return checker.getPropertyOfType(checker.getTypeAtLocation(node.expression), argument.text)
      }
      return
    }
    if (ts.isShorthandPropertyAssignment(node))
      return checker.getShorthandAssignmentValueSymbol(node)
    if (ts.isQualifiedName(node) || (ts.isIdentifier(node) && isReferenceName(node))) {
      return checker.getSymbolAtLocation(node)
    }
  }

  function implementationTarget(node: ts.Node, from: string) {
    if (
      !ts.isPropertyAssignment(node) &&
      !ts.isShorthandPropertyAssignment(node) &&
      !ts.isMethodDeclaration(node)
    )
      return
    if (!ts.isObjectLiteralExpression(node.parent)) return
    const name = nameText(node.name)
    if (!name) return
    const contextual = checker.getContextualType(node.parent)
    if (!contextual) return
    const property = checker.getPropertyOfType(contextual, name)
    const matching = targets(property).filter((target) => serviceMembers.has(target))
    if (matching.length !== 1) return
    const target = matching[0]
    const owner = nodes.get(from)
    if (!owner?.static || owner.parent !== nodes.get(target)?.parent) return
    return target
  }

  function addImportLink(node: ts.Node, from: string) {
    const module =
      ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
        ? node.moduleSpecifier
        : undefined
    if (!workspaceOwner || !module || !ts.isStringLiteralLike(module)) return
    const owner = workspaceOwner(from)
    const clause = ts.isImportDeclaration(node) ? node.importClause : undefined
    const typeOnly =
      clause?.isTypeOnly ||
      (clause?.namedBindings &&
        !clause.name &&
        ts.isNamedImports(clause.namedBindings) &&
        clause.namedBindings.elements.length > 0 &&
        clause.namedBindings.elements.every((binding) => binding.isTypeOnly)) ||
      (ts.isExportDeclaration(node) && node.isTypeOnly)
    for (const to of targets(checker.getSymbolAtLocation(module))) {
      const targetOwner = workspaceOwner(to)
      if (targetOwner && targetOwner !== owner)
        addLink(from, to, typeOnly ? 'type' : 'import', node)
    }
  }

  function addArtifactLink(node: ts.Node, from: string) {
    if (
      !workspaceOwner ||
      !ts.isNewExpression(node) ||
      !ts.isIdentifier(node.expression) ||
      node.expression.text !== 'URL' ||
      node.arguments?.length !== 2
    )
      return
    const [location, base] = node.arguments
    if (
      !ts.isStringLiteralLike(location) ||
      !/^\.\.?\//.test(location.text) ||
      !ts.isPropertyAccessExpression(base) ||
      base.name.text !== 'url' ||
      !ts.isMetaProperty(base.expression) ||
      base.expression.keywordToken !== ts.SyntaxKind.ImportKeyword
    )
      return
    const symbol = checker.getSymbolAtLocation(node.expression)
    if (
      symbol &&
      declarations(symbol).some((declaration) => !declaration.getSourceFile().isDeclarationFile)
    )
      return
    const path = slash(
      relative(root, resolve(dirname(node.getSourceFile().fileName), location.text)),
    )
    const target = workspaceOwner(path)
    if (
      target &&
      target !== workspaceOwner(from) &&
      (path === target + '/dist' || path.startsWith(target + '/dist/'))
    ) {
      addLink(from, target, 'artifact', node, path)
    }
  }

  function walk(node: ts.Node, owner: string, typeOnly = false) {
    if (
      ts.isImportDeclaration(node) ||
      ts.isImportEqualsDeclaration(node) ||
      ts.isExportDeclaration(node)
    ) {
      addImportLink(node, owner)
      return
    }
    let from = owners.get(node) ?? owner
    const implemented = implementationTarget(node, from)
    if (implemented) {
      addLink(from, implemented, 'implements', node)
      from = implemented
    }
    addArtifactLink(node, from)
    const inType = typeOnly || ts.isTypeNode(node)
    const symbol = referenceSymbol(node)
    if (symbol) {
      const kind = referenceKind(node, inType)
      for (const target of targets(symbol)) addLink(from, target, kind, node)
    }
    ts.forEachChild(node, (child) => walk(child, from, inType))
  }

  for (const [file, path] of filesByPath) {
    if (analyze && !analyze(path)) continue
    for (const symbol of moduleExports(file)) {
      const id = path + '#' + symbol.name
      if (nodes.get(id)?.kind !== 'export') continue
      const origin = symbol.declarations?.[0]
      const location = origin?.getSourceFile() === file ? origin : file
      for (const target of targets(symbol)) addLink(id, target, 'exposes', location)
    }
    walk(file, path)
  }

  return {
    version: 1,
    typescript: ts.version,
    nodes: [...nodes.values()].sort((a, b) => compare(a.id, b.id)),
    links: [...links.entries()].sort(([a], [b]) => compare(a, b)).map(([, link]) => link),
  }
}

export function annotate(graph: ArchitectureGraph, notes: Readonly<Record<string, string>>) {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]))
  for (const [id, note] of Object.entries(notes)) {
    const node = nodes.get(id)
    if (!node || typeof note !== 'string') throw new Error('Invalid annotation for ' + id)
    node.note = note
  }
  return graph
}
