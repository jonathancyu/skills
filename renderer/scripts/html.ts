import { createHash } from 'node:crypto'
import type { diagrams } from './map.ts'
import { resource } from './resource.ts'

const styles = ['Ports', 'Circuit', 'Outline']
const asset = (name: string) => resource('assets/' + name)

type Document = Awaited<ReturnType<typeof diagrams>>
type Options = { style?: string; fragment?: boolean; compare?: boolean }

export function renderDiagrams(data: Document, options: Options = {}) {
  let content: string
  if ('pair' in data && data.pair) {
    const { pair, ...first } = data
    const title = data.name.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    const before = explorer({ ...first, name: pair.before }, options, '-before')
    const after = explorer(pair.after, options, '-after')
    content = `<main data-pair>
      <header><h1>${title}</h1><div class="change-key" aria-label="Changes in the second diagram">
        <span data-change="removed">− Removed</span><span data-change="added">+ Added</span><span data-change="changed">~ Changed</span>
      </div></header>${before}${after}</main>`
  } else content = explorer(data, options)
  if (options.fragment) {
    if (Buffer.byteLength(content) >= 1_000_000)
      throw new Error(
        'Choose a narrower --scope for inline rendering, or omit --fragment for a standalone map.',
      )
    return content
  }
  return asset('page.html').replace('%%EXPLORER%%', () => content)
}

function explorer(data: Document, options: Options, suffix = '') {
  const style = options.style ?? styles[0]
  if (!styles.includes(style)) throw new Error('Unknown style. Choose ' + styles.join(', '))
  if (options.compare && (!options.fragment || options.style))
    throw new Error('Use --compare with --fragment and without --style.')
  const payload = JSON.stringify(data)
  // Put untrusted symbol names and optional user notes in an inert JSON element.
  const safe = payload.replaceAll('<', '\\u003c').replaceAll('>', '\\u003e')
  const root =
    'arch-' +
    createHash('sha256')
      .update(payload + (options.compare ? 'compare' : style))
      .digest('hex')
      .slice(0, 16) +
    suffix
  const layout = asset(options.compare ? 'compare.html' : 'single.html')
  const [template, css, js] = ['explorer.html', 'explorer.css', 'explorer.js'].map(asset)
  const fragment = template
    .replace('%%LAYOUT%%', () => layout)
    .replace('%%CSS%%', () => css)
    .replace('%%JS%%', () => js)
    .replaceAll('%%ROOT%%', root)
    .replaceAll('%%STYLE%%', style)
    .replace('%%GRAPH%%', () => safe)
  return fragment
}
