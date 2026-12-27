import { readFileSync, realpathSync } from 'node:fs'
import { dirname, extname, resolve } from 'node:path'
import ts from 'typescript'
import type { MapInput } from './map.ts'
import { architecture, scope, sequence, steps, substeps } from './model.ts'

const modelPath = realpathSync(resolve(import.meta.dir, 'model.ts'))
const model = { architecture, scope, sequence, steps, substeps }
type AuthoringFunction = keyof typeof model

function typecheck(path: string, source: ts.SourceFile) {
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.Preserve,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    strict: true,
    noEmit: true,
    types: [],
    skipLibCheck: true,
  }
  const host = ts.createCompilerHost(options)
  const getSourceFile = host.getSourceFile.bind(host)
  host.getSourceFile = (fileName, ...args) =>
    fileName === path ? source : getSourceFile(fileName, ...args)
  const resolveModule = host.resolveModuleNameLiterals
  host.resolveModuleNameLiterals = (specifiers, containingFile, ...args) => {
    if (containingFile === path) {
      return specifiers.map(() => ({
        resolvedModule: { resolvedFileName: modelPath, extension: ts.Extension.Ts },
      }))
    }
    return resolveModule
      ? resolveModule(specifiers, containingFile, ...args)
      : specifiers.map(({ text }) => ts.resolveModuleName(text, containingFile, options, host))
  }
  const diagnostics = ts.getPreEmitDiagnostics(ts.createProgram([path], options, host))
  if (diagnostics.length) {
    throw new Error(
      ts
        .formatDiagnostics(diagnostics, {
          getCanonicalFileName: (name) => name,
          getCurrentDirectory: () => dirname(path),
          getNewLine: () => '\n',
        })
        .trimEnd(),
    )
  }
}

export function readDefinition(path: string): MapInput {
  path = resolve(path)
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
  const imports = new Map<string, AuthoringFunction>()
  const values = new Map<string, unknown>()
  const fail = (node: ts.Node, message: string): never => {
    const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source))
    throw new Error(`${path}:${line + 1}:${character + 1}: ${message}`)
  }
  for (const node of source.statements) {
    if (!ts.isImportDeclaration(node)) continue
    const specifier = node.moduleSpecifier
    const bindings = node.importClause?.namedBindings
    if (
      !ts.isStringLiteral(specifier) ||
      !/^(?:\/|\.\.?\/)/.test(specifier.text) ||
      node.importClause?.name ||
      node.importClause?.isTypeOnly ||
      !bindings ||
      !ts.isNamedImports(bindings) ||
      node.attributes
    ) {
      fail(node, 'Import named authoring functions from the architecture model.ts')
      continue
    }
    const importedPath = resolve(dirname(path), specifier.text)
    try {
      if (
        realpathSync(importedPath) !== modelPath &&
        readFileSync(importedPath, 'utf8') !== readFileSync(modelPath, 'utf8')
      ) {
        throw new Error('Model does not match')
      }
    } catch {
      fail(specifier, 'Import the architecture skill’s model.ts or an unchanged copy')
    }
    for (const element of bindings.elements) {
      const name = (element.propertyName ?? element.name).text
      if (element.isTypeOnly || !Object.hasOwn(model, name))
        fail(element, 'Unknown architecture authoring function: ' + name)
      imports.set(element.name.text, name as AuthoringFunction)
    }
  }
  typecheck(path, source)
  const architectures = new Set<unknown>()
  let result: MapInput | undefined
  const evaluate = (node: ts.Expression): unknown => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
    if (ts.isNumericLiteral(node)) return Number(node.text)
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false
    if (node.kind === ts.SyntaxKind.NullKeyword) return null
    if (ts.isParenthesizedExpression(node)) return evaluate(node.expression)
    if (ts.isArrayLiteralExpression(node)) return node.elements.map(evaluate)
    if (ts.isIdentifier(node) && values.has(node.text)) return values.get(node.text)
    if (ts.isObjectLiteralExpression(node)) {
      return Object.fromEntries(
        node.properties.map((property) => {
          if (ts.isShorthandPropertyAssignment(property))
            return [property.name.text, evaluate(property.name)]
          if (
            !ts.isPropertyAssignment(property) ||
            !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
          )
            return fail(property, 'Use a named property with a value')
          return [property.name.text, evaluate(property.initializer)]
        }),
      )
    }
    if (ts.isPropertyAccessExpression(node) && !node.questionDotToken) {
      const object = evaluate(node.expression)
      if (object && typeof object === 'object' && Object.hasOwn(object, node.name.text))
        return (object as Record<string, unknown>)[node.name.text]
      return fail(node, 'Unknown architecture property: ' + node.name.text)
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && !node.questionDotToken) {
      const name = imports.get(node.expression.text)
      if (name) {
        // The compiler checked arguments and the evaluator only passes local data and model results.
        const fn = model[name] as (...args: unknown[]) => unknown
        const value = fn(...node.arguments.map(evaluate))
        if (name === 'architecture') architectures.add(value)
        return value
      }
    }
    return fail(node, 'Use literals, const references, or architecture authoring calls')
  }

  for (const node of source.statements) {
    if (ts.isImportDeclaration(node)) continue
    if (
      ts.isVariableStatement(node) &&
      node.declarationList.flags & ts.NodeFlags.Const &&
      !node.modifiers?.length
    ) {
      for (const declaration of node.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || !declaration.initializer)
          return fail(declaration, 'Use a named const with an initializer')
        values.set(declaration.name.text, evaluate(declaration.initializer))
      }
      continue
    }
    if (ts.isExportAssignment(node) && !node.isExportEquals) {
      const value = evaluate(node.expression)
      if (!architectures.has(value))
        return fail(node, 'Export the architecture result as the default')
      result = value as MapInput
      continue
    }
    return fail(node, 'Use only model imports, const declarations, and a default export')
  }
  return result ?? fail(source, 'Export the architecture result as the default')
}

export async function loadDefinition(path: string): Promise<MapInput> {
  switch (extname(path)) {
    case '.ts':
      return readDefinition(path)
    case '.json':
      return Bun.file(path).json()
    default:
      throw new Error('Use a .ts architecture definition or a legacy .json map')
  }
}
