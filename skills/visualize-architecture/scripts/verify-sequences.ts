import type { SequenceStep } from './model.ts'
import type { Page } from 'playwright-core'
import { resolve } from 'node:path'

// The viewport and edge geometry are fixed before a route is chosen.
// Exercise the public controls and each authored projection on the same board.
export async function checkRoutes(page: Page, width: number, shots?: string) {
  const failures: string[] = []
  const sequences = await page.evaluate(() => {
    const graph = JSON.parse(
      document.querySelector('script[type="application/json"]')!.textContent!,
    )
    return (graph.sequences ?? []) as {
      name: string
      focus: string
      paths: Record<string, SequenceStep[]>
    }[]
  })
  const menu = page.locator('.sequence-menu [data-sequence]')
  if ((await menu.count()) !== sequences.length)
    throw new Error('Sequence menu does not match the model')
  const visible = page.locator('.step-badge:visible,.steps .step:visible,.trace.in-path')
  if (await visible.count()) failures.push('Steps visible before selecting a sequence')
  const slug = (s: string) => encodeURIComponent(s.trim().replace(/\s+/g, '-').toLowerCase())
  const settle = async () =>
    page.evaluate(async () => {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      )
    })
  const geometry = () =>
    page.evaluate(() =>
      JSON.stringify(
        [
          ...document.querySelectorAll('.layout.focused > [data-symbol],.layout.focused .trace'),
        ].map((n) => [n.getAttribute('style'), n.getAttribute('d')]),
      ),
    )
  for (const [i, sequence] of sequences.entries()) {
    const control = menu.nth(i)
    const names = [
      sequence.focus,
      ...Object.keys(sequence.paths).filter((n) => n !== sequence.focus),
    ]
    for (const [j, name] of names.entries()) {
      if (j === 0) await control.click()
      else
        await page.evaluate(
          (hash) => {
            location.hash = hash
          },
          slug(name) + '?sequence=' + slug(sequence.name),
        )
      await page.waitForFunction(
        ([name, sequence]) =>
          document.querySelector('.layout.focused')?.getAttribute('data-sheet') === name &&
          document
            .querySelector('.sequence-menu [aria-pressed=true]')
            ?.getAttribute('data-sequence') === sequence,
        [name, sequence.name],
      )
      await settle()
      const before = await geometry()
      const issues = await page.evaluate(
        ({ name, groups }) => {
          const pairs = groups.flatMap(([a, b, children = []], j) => {
            const id = String(j + 1)
            return [
              { from: a, to: b, label: id, parent: undefined as string | undefined },
              ...children.map(([from, to], k) => {
                let suffix = ''
                for (let x = k + 1; x > 0; x = Math.floor((x - 1) / 26))
                  suffix = String.fromCharCode(97 + ((x - 1) % 26)) + suffix
                return { from, to, label: id + suffix, parent: id }
              }),
            ]
          })
          const issues: string[] = []
          const graph = JSON.parse(
            document.querySelector('script[type="application/json"]')!.textContent!,
          )
          const links = graph.views.find((v: any) => v.name === name).layout.Ports.links
          const panel = document.querySelector('.layout.focused')!
          const area = document.querySelector('.overview')!.getBoundingClientRect()
          const items = [...document.querySelectorAll<HTMLElement>('.steps li.step')]
          const badges = [...panel.querySelectorAll<HTMLElement>('.step-badge:not([hidden])')]
          const paths = [...panel.querySelectorAll<SVGPathElement>('.trace.in-path')]
          const boxes = [
            ...panel.querySelectorAll<HTMLElement>('[data-symbol],.owner-name,.owner-role'),
          ]
          const protectedRects = boxes.map((n) => n.getBoundingClientRect())
          const unique = new Set(pairs.map((p) => JSON.stringify([p.from, p.to])))
          if (
            items.length !== pairs.length ||
            badges.length !== unique.size ||
            paths.length !== unique.size
          )
            issues.push('Step, edge or badge count differs from definition')
          for (const [k, { from, to, label, parent }] of pairs.entries()) {
            const e = links.find((l: any) => l.from === from && l.to === to)
            const path = paths.find((p) => p.dataset.from === from && p.dataset.to === to)
            const b = badges.find((b) => b.dataset.order?.split(',').includes(label))
            const item = items[k]
            if (
              !e?.label ||
              !e.description ||
              !path ||
              !b ||
              b.querySelector('.step-title')?.textContent !== e.label ||
              !b.querySelector('.order')?.textContent?.split(', ').includes(label) ||
              item?.dataset.step !== label ||
              item.parentElement?.closest<HTMLElement>('.step')?.dataset.step !== parent ||
              item.querySelector('.step-title')?.textContent !== e.label ||
              item.querySelector('.explanation')?.textContent !== e.description ||
              item.querySelector('.order')?.textContent !== label ||
              !item.getBoundingClientRect().height
            )
              issues.push('Step ' + label + ' needs a matching number, arrow title and explanation')
          }
          for (const [k, b] of badges.entries()) {
            const r = b.getBoundingClientRect()
            const within = (a: DOMRect) =>
              Math.min(a.right, r.right) - Math.max(a.left, r.left) > 1 &&
              Math.min(a.bottom, r.bottom) - Math.max(a.top, r.top) > 1
            if (
              !r.width ||
              r.top < area.top - 1 ||
              r.bottom > area.bottom + 1 ||
              r.left < area.left - 1 ||
              r.right > area.right + 1 ||
              b.scrollWidth > b.clientWidth + 1
            )
              issues.push('Clipped edge title ' + b.textContent)
            const other = protectedRects.findIndex(within)
            if (other !== -1)
              issues.push('Edge title ' + b.textContent + ' overlaps ' + boxes[other].textContent)
            if (badges.slice(0, k).some((b) => within(b.getBoundingClientRect())))
              issues.push('Overlapping edge titles at ' + b.textContent)
          }
          if (document.documentElement.scrollWidth > innerWidth + 1)
            issues.push('Sequence overflows page')
          return issues
        },
        { name, groups: sequence.paths[name] },
      )
      failures.push(
        ...issues.map((problem) => sequence.name + ' / ' + name + ' at ' + width + ': ' + problem),
      )
      if (shots && j === 0)
        await page.screenshot({
          path: resolve(shots, width + '-sequence-' + i + '.png'),
          fullPage: true,
        })
      await control.click()
      await settle()
      if (await visible.count()) failures.push('Failed to clear ' + sequence.name)
      if (before !== (await geometry()))
        failures.push('Sequence changed component layout in ' + name)
    }
  }
  return { count: sequences.length, failures }
}
