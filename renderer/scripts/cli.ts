import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { loadDefinition, parseDefinition } from './definition.ts'
import { renderDiagrams } from './html.ts'
import { diagrams } from './map.ts'

const usage = `Usage: diagram [file.ts | --code <typescript>] [--out file.html] [--workspace directory]
Reads TypeScript from stdin by default. Prints the absolute path of the standalone HTML.
Use --out to choose a destination. Otherwise a private temporary directory is created.`

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      code: { type: 'string' },
      map: { type: 'string' },
      out: { type: 'string', short: 'o' },
      workspace: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) return console.log(usage)
  const inputs =
    positionals.length + Number(values.map !== undefined) + Number(values.code !== undefined)
  if (inputs > 1) throw new Error(usage)
  const file = values.map ?? positionals[0]
  if (values.out !== undefined && !/\.html?$/i.test(values.out))
    throw new Error('Choose an .html output file.')
  const workspace = values.workspace === undefined ? undefined : resolve(values.workspace)
  const fromFile = file !== undefined && file !== '-'
  if (!fromFile && values.code === undefined && process.stdin.isTTY) throw new Error(usage)
  const definition = fromFile
    ? await loadDefinition(file)
    : parseDefinition(values.code ?? readFileSync(0, 'utf8'))
  const html = renderDiagrams(await diagrams(workspace, definition))
  const dest = values.out
    ? resolve(values.out)
    : join(mkdtempSync(join(tmpdir(), 'diagram-')), 'diagram.html')
  mkdirSync(dirname(dest), { recursive: true })
  writeFileSync(dest, html, { mode: 0o600 })
  console.log(resolve(dest))
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
