import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// The distributable embeds the same templates and compiler inputs used in development.
declare const DIAGRAM_FILES: Record<string, string> | undefined
const files = typeof DIAGRAM_FILES === 'undefined' ? undefined : DIAGRAM_FILES

export function resource(name: string): string {
  if (!files) return readFileSync(resolve(import.meta.dir, '..', name), 'utf8')
  if (!Object.hasOwn(files, name)) throw new Error('Missing diagram resource: ' + name)
  return files[name]
}
