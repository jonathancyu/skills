import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { checkRoutes } from './verify-sequences.ts'

/** Exercise a generated, trusted standalone page. Never start or import a target app. */
async function verify(file: string, shots?: string) {
  if (!file) throw new Error('Usage: bun run verify map.html [screenshot-directory]')
  if (shots) mkdirSync(shots, { recursive: true, mode: 0o700 })
  const url = pathToFileURL(resolve(file)).href
  const browser = await chromium.launch({
    ...(process.env.CHROME_PATH
      ? { executablePath: process.env.CHROME_PATH }
      : { channel: 'chrome' }),
    args: [
      '--disable-background-networking',
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND',
    ],
  })
  try {
    const page = await browser.newPage({ offline: true, reducedMotion: 'reduce' })
    page.setDefaultTimeout(4000)
    const failures: string[] = []
    page.on('pageerror', (e) => failures.push(e.message))
    await page.route(/^https?:/, async (route) => {
      failures.push('External resource requested')
      await route.abort()
    })
    await page.goto(url)
    const variants = (await page.evaluate(() => {
      const graph = JSON.parse(
        document.querySelector('script[type="application/json"]')!.textContent!,
      )
      return graph.views.map((v: any) => ({
        name: v.name,
        hash: encodeURIComponent(v.name.toLowerCase().trim().replace(/\s+/g, '-')),
        nodes: v.layout.Ports.boxes.map((n: any) => ({ id: n.id, open: n.open })),
        links: v.layout.Ports.links.length,
      }))
    })) as { name: string; hash: string; nodes: { id: string; open?: string }[]; links: number }[]
    const allPanels = page.locator('.overview > [data-sheet]')
    if (
      (await allPanels.count()) !== variants.length ||
      (await page.locator('nav .root-symbol').count()) !== 1 ||
      (await page.getByRole('button', { name: 'Back', exact: true }).count()) !== 0
    )
      throw new Error('Expected one continuous board with breadcrumb navigation.')
    await allPanels.evaluateAll((els) =>
      els.forEach((el) => el.setAttribute('data-mounted', 'yes')),
    )
    // Cross-links can land under a different owner. Escape follows the actual visit.
    const returnTo = async (i: number) => {
      const crumb = page.locator('nav button[data-ancestor="' + i + '"]')
      if (await crumb.count()) await crumb.click()
      else await page.keyboard.press('Escape')
    }
    const buttons = page.locator('.layout.focused > [data-symbol]:visible')
    const state = async () =>
      buttons.evaluateAll((bs) => bs.map((b) => b.getAttribute('data-symbol')).join('\n'))
    const expected = (i: number) => variants[i].nodes.map((n) => n.id).join('\n')
    let sequences = 0,
      jumps = 0,
      leaves = 0
    const directions = page.getByRole('group', { name: 'Diagram direction' })
    const activeDirection = () =>
      directions.locator('[aria-pressed="true"]').getAttribute('data-direction')
    if ((await activeDirection()) !== 'right') throw new Error('Start diagrams left to right.')
    for (const [width, direction] of [
      [1024, 'right'],
      [1440, 'down'],
      [1024, 'down'],
      [1440, 'right'],
    ] as const) {
      const primary = direction === 'right'
      const screenshots = shots && (primary ? shots : resolve(shots, 'top-down'))
      if (screenshots) mkdirSync(screenshots, { recursive: true, mode: 0o700 })
      const beforeResize = await activeDirection()
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ colorScheme: width === 1024 ? 'light' : 'dark' })
      if ((await activeDirection()) !== beforeResize)
        failures.push('Resize changed the diagram direction')
      if (beforeResize !== direction)
        await directions
          .getByRole('button', { name: primary ? 'Left to right' : 'Top to bottom' })
          .click()
      for (const [i, v] of variants.entries()) {
        const tag = v.name + ' at ' + width + ' (' + direction + ')'
        await page.evaluate((hash) => {
          location.hash = hash
        }, v.hash)
        await page.waitForFunction(
          ([ids, name]) =>
            document.querySelector('.layout.focused')?.getAttribute('data-sheet') === name &&
            [...document.querySelectorAll('.layout.focused > [data-symbol]')]
              .map((b) => b.getAttribute('data-symbol'))
              .join('\n') === ids,
          [expected(i), v.name],
        )
        await page.mouse.move(0, 0)
        await page.evaluate(async () => {
          await document.fonts.ready
          await new Promise((r) => requestAnimationFrame(r))
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
        })
        if (screenshots)
          await page.screenshot({
            path: resolve(screenshots, width + '-' + i + '.png'),
            fullPage: true,
          })
        const problems = await page.evaluate(
          ({ count, direction }) => {
            const issues: string[] = []
            const panel = document.querySelector<HTMLElement>('.layout.focused')!
            const canvas = panel.closest<HTMLElement>('.overview')!
            const caption = panel.querySelector<HTMLElement>('.scope-name')!
            const graph = JSON.parse(
              document.querySelector('script[type="application/json"]')!.textContent!,
            )
            const view = graph.views.find((v: any) => v.name === panel.dataset.sheet)
            const data = view.layout[direction === 'right' ? 'Ports' : 'Circuit']
            if (
              canvas.dataset.direction !== direction ||
              Math.abs(parseFloat(panel.style.width) - data.width) > 0.1 ||
              Math.abs(parseFloat(panel.style.height) - data.height) > 0.1
            )
              issues.push('Wrong layout for selected direction')
            if (
              view.detail &&
              (!caption.querySelector('.scope-owner') || !caption.querySelector('svg'))
            )
              issues.push('Missing enclosing title or icon')
            if (
              caption.scrollWidth > caption.clientWidth + 1 ||
              caption.scrollHeight > caption.clientHeight + 1
            )
              issues.push('Scope title overflow')
            const overlay = canvas.querySelector('.layout-switch')!.getBoundingClientRect()
            const area = canvas.getBoundingClientRect()
            if (
              overlay.right > area.right ||
              area.right - overlay.right > 22 ||
              overlay.top < area.top ||
              overlay.top - area.top > 22
            )
              issues.push('Direction control is not in the top right of the canvas')
            for (const trigger of document.querySelectorAll('.focused [data-open]')) {
              const action = trigger.querySelector('.open-action')
              if (
                !action ||
                !action.getBoundingClientRect().width ||
                !action.textContent?.startsWith('Open')
              )
                issues.push('Missing visible Open action')
            }
            const nodes = [
              ...document.querySelectorAll<HTMLButtonElement>('.layout.focused > [data-symbol]'),
            ]
            const rects = nodes.map((n) => n.getBoundingClientRect())
            if (
              document.documentElement.scrollWidth > innerWidth + 1 ||
              document.documentElement.scrollHeight > innerHeight + 1
            )
              issues.push('page overflow')
            for (const [k, b] of nodes.entries()) {
              if (
                !b.clientWidth ||
                b.scrollWidth > b.clientWidth + 1 ||
                b.scrollHeight > b.clientHeight + 1
              )
                issues.push('clipped ' + b.textContent)
              const kind = b.querySelector<HTMLElement>('.component-kind')
              const expected = data.boxes[k].kind
              if (
                kind?.textContent !== expected ||
                (kind && (!kind.offsetWidth || getComputedStyle(kind).fontWeight !== '400'))
              )
                issues.push('Wrong kind label for ' + b.dataset.symbol)
              const a = rects[k]
              if (
                a.right > overlay.left &&
                a.top < overlay.bottom &&
                a.left < overlay.right &&
                a.bottom > overlay.top
              )
                issues.push('Direction switch covers ' + b.dataset.symbol)
              if (
                a.left < -1 ||
                a.top < -1 ||
                a.right > innerWidth + 1 ||
                a.bottom > innerHeight + 1
              )
                issues.push('missed fit ' + b.dataset.symbol)
              const preview = b.querySelector<HTMLElement>('.preview')
              if (
                preview &&
                (preview.scrollWidth > preview.clientWidth + 1 ||
                  preview.scrollHeight > preview.clientHeight + 1)
              )
                issues.push('preview overflow ' + b.dataset.symbol)
              if (
                rects
                  .slice(0, k)
                  .some(
                    (r) =>
                      Math.min(a.right, r.right) - Math.max(a.left, r.left) > 1 &&
                      Math.min(a.bottom, r.bottom) - Math.max(a.top, r.top) > 1,
                  )
              )
                issues.push('overlap at ' + b.textContent)
            }
            for (const frame of document.querySelectorAll<HTMLElement>('.focused .boundary')) {
              const area = frame.getBoundingClientRect()
              const title = frame.querySelector<HTMLElement>('.owner-name')!
              const label = title.getBoundingClientRect()
              const extended =
                frame.querySelector<HTMLElement>('.owner-role')?.getBoundingClientRect() ?? label
              const owned = new Set(frame.getAttribute('aria-owns')?.split(' '))
              if (
                !owned.size ||
                title.scrollWidth > title.clientWidth + 1 ||
                label.right > area.right ||
                label.bottom > area.bottom
              )
                issues.push('invalid group ' + title.textContent)
              for (const [i, b] of nodes.entries()) {
                const r = rects[i]
                if (owned.has(b.id)) {
                  if (
                    r.top < extended.bottom - 1 ||
                    r.bottom > area.bottom + 1 ||
                    r.left < area.left - 1 ||
                    r.right > area.right + 1
                  )
                    issues.push('member outside owner or hitting title ' + b.textContent)
                } else if (
                  r.right > area.left + 1 &&
                  r.left < area.right - 1 &&
                  r.top < area.bottom - 1 &&
                  r.bottom > area.top + 1
                )
                  issues.push('unowned component inside ' + title.textContent)
              }
            }
            const labels = [
              ...document.querySelectorAll<HTMLElement>(
                '.focused .owner-name,.focused .owner-role',
              ),
            ]
            const protectedRects = [
              ...rects,
              ...labels.map((label) => label.getBoundingClientRect()),
            ]
            const paths = document.querySelectorAll<SVGPathElement>('.layout.focused path.trace')
            if (
              panel.querySelector('.traces [data-tooltip],.wire-hit') ||
              [...paths].some((path) => getComputedStyle(path).pointerEvents !== 'none')
            )
              issues.push('An edge responds to hover')
            if (paths.length !== count) issues.push('connection count changed')
            for (const path of paths) {
              const matrix = path.getScreenCTM()
              if (!matrix) {
                issues.push('invisible connection')
                continue
              }
              const length = path.getTotalLength()
              for (let px = 0; px < length; px += 4) {
                const point = path.getPointAtLength(px).matrixTransform(matrix)
                const k = protectedRects.findIndex(
                  (b) =>
                    point.x > b.left + 2 &&
                    point.x < b.right - 2 &&
                    point.y > b.top + 2 &&
                    point.y < b.bottom - 2,
                )
                if (k !== -1) {
                  issues.push(
                    'connection crosses ' + (nodes[k] ?? labels[k - nodes.length]).textContent,
                  )
                  break
                }
              }
            }
            return issues
          },
          { count: v.links, direction },
        )
        failures.push(...problems.map((p) => tag + ': ' + p))
        if (width !== 1024 || !primary) continue
        const headings = page.locator('.focused button.owner-name[data-open]')
        const targets = await headings.evaluateAll((bs) =>
          bs.map((b) => b.getAttribute('data-open')),
        )
        for (const [k, target] of targets.entries()) {
          await headings.nth(k).click()
          if ((await state()) !== expected(variants.findIndex((x) => x.name === target)))
            throw new Error('Failed heading ' + target)
          await returnTo(i)
          if ((await state()) !== expected(i)) throw new Error('Could not return from ' + target)
          jumps++
        }
        for (const [k, n] of v.nodes.entries()) {
          await buttons.nth(k).click()
          if (n.open) {
            jumps++
            const target = variants.findIndex((v) => v.name === n.open)
            if ((await state()) !== expected(target))
              failures.push('Wrong diagram opened from ' + n.id)
          } else {
            leaves++
            if ((await buttons.nth(k).getAttribute('aria-pressed')) !== 'true')
              failures.push('Missing highlight for ' + n.id)
          }
          if (n.open && jumps % 2 === 0) await returnTo(i)
          else await page.keyboard.press('Escape')
          if (
            (await state()) !== expected(i) ||
            (await buttons.nth(k).getAttribute('aria-pressed')) === 'true'
          )
            throw new Error('Could not return from ' + n.id + ' in ' + v.name)
        }
      }
      const routes = await checkRoutes(page, width, screenshots)
      if ((await activeDirection()) !== direction)
        failures.push('Navigation changed the diagram direction')
      failures.push(...routes.failures)
      sequences = routes.count
    }
    if ((await page.locator('[data-mounted=yes]').count()) !== variants.length)
      throw new Error('Replaced the canvas while changing focus.')
    if (failures.length) throw new Error(failures.join('\n'))
    console.log(
      variants.length +
        ' diagrams in both directions at 1024 and 1440 px, ' +
        jumps +
        ' drill-downs, ' +
        leaves +
        ' highlights, ' +
        sequences +
        ' sequences, breadcrumbs and Escape passed.',
    )
  } finally {
    await browser.close()
  }
}
if (import.meta.main) await verify(process.argv[2], process.argv[3])
