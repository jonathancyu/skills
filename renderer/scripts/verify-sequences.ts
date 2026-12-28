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
  const toggle = page.locator('.sequence-toggle')
  if (!sequences.length) {
    if (await toggle.count()) failures.push('Empty sequence panel')
    return { count: 0, failures }
  }
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click()
  const sidebar = page.locator('.sequences')
  const visible = page.locator('.step-badge:visible,.steps .step:visible,.trace.in-path')
  if (await visible.count()) failures.push('Steps visible before selecting a sequence')
  const slug = (s: string) => encodeURIComponent(s.trim().replace(/\s+/g, '-').toLowerCase())
  const settle = async () =>
    page.evaluate(async () => {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      )
    })
  const next = sidebar.getByRole('button', { name: 'Next page' })
  const previous = sidebar.getByRole('button', { name: 'Previous page' })
  async function checkPages(title: string, expected: number) {
    const visited = new Set<string>()
    for (let p = 0; p < expected; p++) {
      const items = await sidebar.evaluate((panel) => {
        const bounds = panel.querySelector('.sequence-viewport')!.getBoundingClientRect()
        const visible: string[] = []
        for (const copy of panel.querySelectorAll<HTMLElement>('.step-copy')) {
          const rect = copy.getBoundingClientRect()
          if (rect.right <= bounds.left + 1 || rect.left >= bounds.right - 1) continue
          if (
            rect.top < bounds.top - 1 ||
            rect.bottom > bounds.bottom + 1 ||
            rect.left < bounds.left - 1 ||
            rect.right > bounds.right + 1 ||
            copy.scrollWidth > copy.clientWidth + 1
          )
            throw new Error('Step explanation clipped or split at ' + copy.innerText)
          visible.push(copy.closest<HTMLElement>('[data-step]')!.dataset.step!)
        }
        return visible
      })
      if (!items.length) failures.push('Empty sequence page in ' + title)
      for (const id of items) visited.add(id)
      if (!(await next.isVisible()) || (await next.isDisabled())) break
      await next.click()
    }
    if (visited.size !== expected) failures.push('Inaccessible steps in ' + title)
    for (
      let k = 0;
      k < expected && (await previous.isVisible()) && (await previous.isEnabled());
      k++
    )
      await previous.click()
  }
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
      if (j === 0) {
        for (
          let k = 0;
          k < sequences.length && (await control.evaluate((b) => b.hasAttribute('inert')));
          k++
        )
          await next.click()
        await control.click()
      } else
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
              b.dataset.tooltip !== e.description ||
              b.tabIndex !== 0 ||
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
          const side = document.querySelector('.sequences')!.getBoundingClientRect()
          if (
            area.right > side.left + 1 ||
            side.right > innerWidth + 1 ||
            side.bottom > innerHeight + 1 ||
            document.documentElement.scrollHeight > innerHeight + 1 ||
            document.documentElement.scrollWidth > innerWidth + 1
          )
            issues.push('Sequence panel must fit beside the diagram')
          return issues
        },
        { name, groups: sequence.paths[name] },
      )
      failures.push(
        ...issues.map((problem) => sequence.name + ' / ' + name + ' at ' + width + ': ' + problem),
      )
      await checkPages(
        sequence.name,
        sequence.paths[name].reduce((sum, step) => sum + 1 + (step[2]?.length ?? 0), 0),
      )
      if (shots && j === 0)
        await page.screenshot({
          path: resolve(shots, width + '-sequence-' + i + '.png'),
          fullPage: true,
        })
      if (j === 0 && width === 1024) {
        await toggle.click()
        await settle()
        const badge = page.locator('.focused .step-badge:visible').first()
        await badge.hover()
        const tip = page.getByRole('tooltip')
        if (
          !(await tip.isVisible()) ||
          (await tip.innerText()) !== (await badge.getAttribute('data-tooltip'))
        )
          failures.push('Missing step tooltip with the panel closed in ' + name)
        await toggle.click()
        await settle()
      }
      await control.click()
      await settle()
      if (await visible.count()) failures.push('Failed to clear ' + sequence.name)
      if (before !== (await geometry()))
        failures.push('Sequence changed component layout in ' + name)
    }
  }
  await toggle.click()
  await settle()
  if (
    (await sidebar.isVisible()) ||
    (await page.locator('.overview').evaluate((el) => el.clientWidth)) < width - 2
  )
    failures.push('Closing the sequence panel did not restore the full diagram')
  return { count: sequences.length, failures }
}
