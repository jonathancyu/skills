import { chmodSync, readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import ts from 'typescript'

// Only ship the compiler declarations used by the authoring model.
const root = resolve(import.meta.dir, '..')
const resources: Record<string, string> = {}
const assets = [
  'compare.html',
  'single.html',
  'explorer.html',
  'explorer.css',
  'explorer.js',
  'page.html',
]
for (const name of ['scripts/model.ts', ...assets.map((f) => 'assets/' + f)]) {
  resources[name] = readFileSync(resolve(root, name), 'utf8')
}
const program = ts.createProgram([resolve(root, 'scripts/model.ts')], {
  types: [],
  lib: ['lib.es2019.d.ts'],
})
for (const f of program.getSourceFiles()) {
  if (f.isDeclarationFile) resources['node_modules/typescript/lib/' + basename(f.fileName)] = f.text
}

// Keep redistribution notices with the CLI when someone copies just the executable.
const notice = (pkg: string, files: string[]) => {
  const dir = resolve(root, 'node_modules', pkg)
  const { version, repository, license } = JSON.parse(
    readFileSync(resolve(dir, 'package.json'), 'utf8'),
  )
  const repo = repository.url.replace(/^git\+/, '').replace(/\.git$/, '')
  return [
    pkg + ' ' + version + ' (' + license + ')',
    'Source: ' + repo,
    ...files.map((file) => readFileSync(resolve(dir, file), 'utf8')),
  ].join('\n')
}
const notices = [
  notice('typescript', ['LICENSE.txt', 'ThirdPartyNoticeText.txt']),
  notice('elkjs', ['LICENSE.md']),
]
  .join('\n\n')
  .replace(/\r\n/g, '\n')
  .split('\n')
  .map((s) => ('// ' + s).trimEnd())
  .join('\n')

const result = await Bun.build({
  entrypoints: [resolve(root, 'scripts/cli.ts')],
  target: 'node',
  format: 'cjs',
  minify: true,
  define: {
    DIAGRAM_FILES: JSON.stringify(resources),
    'import.meta.dir': JSON.stringify('.'),
    __dirname: 'process.cwd()',
    __filename: 'process.argv[1]',
  },
  banner:
    '#!/usr/bin/env node\n// Built by scripts/bundle.ts. TypeScript and elkjs notices follow the program.',
  footer: notices,
})
if (!result.success || result.outputs.length !== 1) throw new AggregateError(result.logs)
const output = resolve(root, '../skills/visualize-architecture/bin/diagram.cjs')
await Bun.write(output, result.outputs[0])
chmodSync(output, 0o755)
console.log(output)
