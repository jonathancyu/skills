;(() => {
  const root = document.getElementById('%%ROOT%%')
  const graph = JSON.parse(document.getElementById('%%ROOT%%-data').textContent)
  const el = (tag, cls, text) => {
    const e = document.createElement(tag)
    if (cls) e.className = cls
    if (text) e.textContent = text
    return e
  }
  const svg = (tag, attrs) => {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v)
    return e
  }

  const button = (label, action) => {
    const b = el('button', 'name cursor-interaction')
    b.type = 'button'
    const span = el('span')
    for (const [i, part] of label.split(/(?<=\.|_|\/)|(?<=[a-z])(?=[A-Z])/u).entries()) {
      if (i) span.append(el('wbr'))
      span.append(part)
    }
    b.append(span)
    b.addEventListener('click', action)
    return b
  }
  const surfaces = [...root.querySelectorAll('[data-map]')]
  const views = graph.views
  const index = new Map(views.map((v, i) => [v.name, i]))
  const standalone = !!root.closest('[data-architecture-page]')
  const pair = root.closest('[data-pair]')
  const hashes = views.map((v) =>
    encodeURIComponent(v.name.toLowerCase().trim().replace(/\s+/g, '-')),
  )
  const sequences = graph.sequences ?? []
  const slugs = sequences.map((s) =>
    encodeURIComponent(s.name.toLowerCase().trim().replace(/\s+/g, '-')),
  )
  const fromHash = () => {
    const [anchor, token] = (standalone ? location.hash.slice(1) : '').split('?sequence=')
    let view = hashes.indexOf(anchor)
    const j = token || view < 0 ? slugs.indexOf(token ?? anchor) : -1
    if (view < 0 && j >= 0) view = index.get(sequences[j].focus)
    if (view < 0) view = 0
    return { view, selected: null, sequence: j < 0 ? null : j }
  }
  const name = (i) => (i === -1 ? graph.name : views[i].name)
  const boxFor = (i, id) => views[i]?.layout.Ports.boxes.find((n) => n.id === id)
  const linksOf = (i) =>
    [...views[i].layout.Ports.boxes, ...(views[i].layout.Ports.groups ?? [])].filter((n) => n.open)
  // Each scope is placed once. Multiple paths and cycles navigate to the same
  // location. A cross-link never displaces a real enclosure.
  const roots = views.flatMap((v, i) => (v.detail ? [] : [i]))
  const parents = new Map(),
    order = roots.slice()
  const seen = new Set(roots)
  function descend() {
    for (const i of order) {
      for (const n of linksOf(i)) {
        const next = index.get(n.open)
        if (seen.has(next) || n.peek?.length === 0) continue
        seen.add(next)
        parents.set(next, { i, id: n.id })
        order.push(next)
      }
    }
  }
  descend()
  for (const i of order) {
    for (const n of linksOf(i)) {
      const next = index.get(n.open)
      if (!seen.has(next)) {
        seen.add(next)
        parents.set(next, { i, id: n.id })
        order.push(next)
        descend()
      }
    }
  }
  function lineage(i) {
    const path = []
    while (i != null && i >= 0) {
      path.unshift(i)
      i = parents.get(i)?.i
    }
    return path
  }
  let state = fromHash()
  let stack = []
  let scenes = [],
    keyboardMode = false
  root.addEventListener(
    'pointerdown',
    () => {
      keyboardMode = false
    },
    true,
  )
  root.addEventListener(
    'keydown',
    () => {
      keyboardMode = true
    },
    true,
  )
  const valid = (s) =>
    !!s &&
    Number.isInteger(s.view) &&
    (s.view === -1 || !!views[s.view]) &&
    (s.sequence === null || (Number.isInteger(s.sequence) && !!sequences[s.sequence])) &&
    (s.selected === null || !!boxFor(s.view, s.selected))
  function restore(snapshot) {
    const saved = snapshot?.privateContent
    if (saved?.key !== root.id || !valid(saved.state)) return
    state = saved.state
    stack = Array.isArray(saved.stack) ? saved.stack.filter(valid).slice(-18) : []
  }
  function save() {
    if (standalone) {
      const hash =
        '#' +
        (hashes[state.view] ?? '~') +
        (state.sequence !== null ? '?sequence=' + slugs[state.sequence] : '')
      if (location.hash !== hash)
        try {
          history.replaceState(null, '', hash)
        } catch {}
    }
    const snapshot = {
      modelContent: {
        diagram: name(state.view),
        sequence: sequences[state.sequence]?.name ?? null,
        component: boxFor(state.view, state.selected)?.name ?? null,
      },
      privateContent: { key: root.id, state, stack },
    }
    if (JSON.stringify(snapshot).length < 6000)
      window.openai?.setWidgetState?.(snapshot)?.catch(() => {})
  }
  // Match scopes by name and selections by local ID. A change on one side
  // must never turn a missing component into a different selection on the other.
  pair?.addEventListener('diagram:navigate', ({ detail }) => {
    if (detail.source === root) return
    const view = detail.home ? 0 : index.get(detail.scope)
    if (view === undefined) return
    const selected = boxFor(view, detail.id) ? detail.id : null
    const j = sequences.findIndex((item) => item.name === detail.sequence)
    stack = []
    move({ view, selected, sequence: j < 0 ? null : j }, false, true)
  })
  function move(next, push = true, mirrored = false) {
    const prev = state
    if (push && (prev.view !== next.view || prev.selected !== next.selected))
      stack = stack.slice(-17).concat({ ...prev, selected: null })
    state = { sequence: prev.sequence, ...next }
    draw(prev)
    if (mirrored) return
    save()
    pair?.dispatchEvent(
      new CustomEvent('diagram:navigate', {
        detail: {
          source: root,
          home: state.view === 0,
          scope: name(state.view),
          id: state.selected,
          sequence: sequences[state.sequence]?.name,
        },
      }),
    )
  }
  function go(view) {
    if (stack.length && stack.at(-1).view === view && state.view !== view)
      return move(stack.pop(), false)
    move({ view, selected: null })
  }
  function focusAncestor(view) {
    // Jumping several levels up also drops the skipped children from Escape history.
    if (view !== state.view) {
      const previous = stack.findLastIndex((entry) => entry.view === view)
      stack = previous < 0 || view < 0 || !views[view].detail ? [] : stack.slice(0, previous)
    }
    move({ view, selected: null }, false)
  }
  function up() {
    if (state.selected !== null) return move({ ...state, selected: null }, false)
    if (stack.length) return move(stack.pop(), false)
    move({ view: parents.get(state.view)?.i ?? 0, selected: null }, false)
  }
  const letters = (i) =>
    (i < 26 ? '' : letters(Math.floor(i / 26) - 1)) + String.fromCharCode(97 + (i % 26))
  function stepPairs(i = state.view) {
    const route = sequences[state.sequence]
    const key = name(i)
    if (!route || !Object.hasOwn(route.paths, key)) return []
    return route.paths[key].flatMap(([a, b, children = []], j) => {
      const id = String(j + 1)
      return [[a, b, id], ...children.map(([x, y], k) => [x, y, id + letters(k), id])]
    })
  }
  function chooseSequence(sequence) {
    if (sequence === state.sequence)
      return move({ ...state, sequence: null, selected: null }, false)
    const view = index.get(sequences[sequence].focus)
    move({ view, sequence, selected: null }, view !== state.view)
  }
  function numberMark(number) {
    const mark = el('span', 'order', String(number))
    mark.setAttribute('aria-hidden', 'true')
    return mark
  }
  function sequenceList(m) {
    const panel = el('aside', 'sequences')
    panel.id = root.id + '-' + m.dataset.map + '-sequences'
    panel.setAttribute('aria-label', 'Sequences')
    const toggle = button('Sequences', () => show(panel.hidden))
    toggle.classList.add('sequence-toggle')
    toggle.setAttribute('aria-controls', panel.id)
    const icon = svg('svg', {
      viewBox: '0 0 18 18',
      width: 17,
      height: 17,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 1.5,
      'aria-hidden': 'true',
    })
    icon.append(
      svg('rect', { x: 1.5, y: 2, width: 15, height: 14, rx: 2.5 }),
      svg('path', { d: 'M11 2v14' }),
    )
    toggle.prepend(icon)
    toggle.append(el('span', 'sequence-count', String(sequences.length)))
    const menu = el('div', 'sequence-menu')
    menu.setAttribute('role', 'group')
    menu.setAttribute('aria-label', 'Sequences')
    const controls = sequences.map((s, j) => {
      const b = button(s.name, () => chooseSequence(j))
      b.dataset.sequence = s.name
      menu.append(b)
      return b
    })
    const list = el('ol', 'steps')
    list.setAttribute('aria-live', 'polite')
    const viewport = el('div', 'sequence-viewport')
    const flow = el('div', 'sequence-flow')
    const pager = el('div', 'sequence-pager')
    const number = el('span')
    number.setAttribute('aria-live', 'polite')
    let current = 0
    const previous = button('Previous', () => turn(current - 1))
    const next = button('Next', () => turn(current + 1))
    previous.setAttribute('aria-label', 'Previous page')
    next.setAttribute('aria-label', 'Next page')
    pager.append(previous, number, next)
    viewport.append(flow)
    flow.append(menu, list)
    panel.append(viewport, pager)
    // A column is one page. Let the browser measure wrapped text, including
    // substeps, so the page boundary follows the actual fonts and available height.
    function pageCount() {
      return Math.max(1, Math.round(flow.scrollWidth / flow.clientWidth))
    }
    function turn(to) {
      if (!flow.clientWidth) return
      const count = pageCount()
      current = Math.min(count - 1, Math.max(0, to))
      previous.disabled = !current
      next.disabled = current === count - 1
      number.textContent = current + 1 + ' / ' + count
      flow.style.transform = 'translateX(' + -100 * current + '%)'
      if (flow.contains(menu)) {
        const bounds = viewport.getBoundingClientRect()
        for (const b of controls) {
          const x = b.getBoundingClientRect().left
          b.inert = x < bounds.left - 1 || x >= bounds.right - 1
        }
      }
    }
    function fit() {
      if (!panel.clientHeight) return
      pager.hidden = true
      menu.classList.toggle(
        'compact',
        !list.hidden && (controls.length > 3 || panel.clientHeight < 480),
      )
      if (pageCount() > 1) pager.hidden = false
      turn(current)
    }
    function show(open) {
      panel.hidden = !open
      toggle.setAttribute('aria-expanded', String(open))
      if (open) fit()
    }
    show(state.sequence !== null)
    new ResizeObserver(fit).observe(panel)
    function update(prev) {
      const active = sequences[state.sequence]
      if (active && prev?.sequence !== state.sequence) show(true)
      const pairs = stepPairs()
      const view = active && !pairs.length ? index.get(active.focus) : state.view
      const steps = stepPairs(view)
      const links = views[view]?.layout.Ports.links ?? []
      menu.querySelector('.locate')?.remove()
      if (active && !pairs.length) {
        const jump = button('Focus ' + name(view), () => go(view))
        jump.classList.add('locate')
        menu.append(jump)
      }
      for (const [j, b] of controls.entries()) {
        b.inert = false
        b.setAttribute('aria-pressed', String(j === state.sequence))
      }
      // Keep the active sequence in reach while paging through its steps.
      if (active && flow.contains(menu)) panel.prepend(menu)
      if (!active && !flow.contains(menu)) flow.prepend(menu)
      list.replaceChildren()
      list.hidden = !active
      list.setAttribute('aria-label', active ? active.name + ' · ' + name(view) : 'Sequence steps')
      let parent, children
      for (const [a, b, id, under] of steps) {
        const edge = links.find((e) => e.from === a && e.to === b)
        const item = el('li', 'step')
        const copy = el('div', 'step-copy')
        const heading = el('strong', 'step-name')
        heading.append(numberMark(id), el('span', 'step-title', edge.label))
        copy.append(heading, el('span', 'explanation', edge.description))
        item.append(copy)
        item.dataset.step = id
        item.setAttribute('aria-label', id + '. ' + edge.label + '. ' + edge.description)
        const highlight = (on) => {
          const target = [...m.querySelectorAll('.focused [data-order]')].find((b) =>
            b.dataset.order.split(',').includes(id),
          )
          target?.classList.toggle('inspect', on)
        }
        copy.onpointerenter = () => highlight(true)
        copy.onpointerleave = () => highlight(false)
        if (under) {
          if (!children) {
            children = el('ol', 'substeps')
            parent.append(children)
          }
          children.append(item)
        } else {
          list.append(item)
          parent = item
          children = undefined
        }
      }
      m.classList.toggle('tracing', !!active)
      current = 0
      fit()
    }
    return { panel, toggle, update }
  }
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  function header() {
    const head = el('div', 'top')
    const nav = el('nav')
    nav.setAttribute('aria-label', 'Diagram focus')
    const home = roots.length > 1 ? -1 : 0
    const project = button(graph.name, () => focusAncestor(home))
    project.dataset.ancestor = home
    project.classList.add('root-symbol')
    project.setAttribute('aria-label', 'Fit ' + graph.name)
    const trail = el('div', 'trail')
    nav.append(project, trail)
    head.append(nav)
    const tabs = el('div', 'perspectives')
    tabs.setAttribute('role', 'group')
    tabs.setAttribute('aria-label', 'Viewpoint')
    for (const [i, v] of views.entries()) {
      if (v.detail) continue
      const b = button(v.name, () => go(i))
      b.dataset.view = v.name
      tabs.append(b)
    }
    if (tabs.childElementCount > 1) head.append(tabs)
    let crumbs = []
    function update(animate) {
      const branch = lineage(state.view)
      for (const b of tabs.children)
        b.setAttribute('aria-pressed', String(branch[0] === index.get(b.dataset.view)))
      const path = branch.filter((i) => views[i].detail || (roots.length > 1 && i !== state.view))
      const motion = animate && !reducedMotion.matches
      // Reuse the common prefix. Outgoing labels overlay the strip until they fade,
      // so the header keeps its height even when moving across branches.
      let shared = 0
      while (shared < path.length && crumbs[shared]?.id === path[shared]) shared++
      for (const old of trail.querySelectorAll('.leaving')) old.remove()
      const removed = crumbs.splice(shared)
      const offsets = removed.map((c) => c.el.offsetLeft)
      for (const [n, c] of removed.entries()) {
        if (!motion) {
          c.el.remove()
          continue
        }
        const start = getComputedStyle(c.el).opacity
        c.el.inert = true
        c.el.classList.add('leaving')
        c.el.style.left = offsets[n] + 'px'
        c.el.animate(
          [
            { opacity: start, transform: 'translateX(0)' },
            { opacity: 0, transform: 'translateX(-8px)' },
          ],
          { duration: 155, easing: 'ease-out', fill: 'forwards' },
        ).onfinish = () => c.el.remove()
      }
      for (const [n, id] of path.slice(shared).entries()) {
        const wrap = el('span', 'crumb')
        const b = button(name(id), () => focusAncestor(id))
        b.dataset.ancestor = id
        const divider = el('span', 'separator', '/')
        divider.setAttribute('aria-hidden', 'true')
        wrap.append(divider, b)
        trail.append(wrap)
        crumbs.push({ id, el: wrap, b })
        if (motion)
          wrap.animate(
            [
              { opacity: 0, transform: 'translateX(-10px)' },
              { opacity: 1, transform: 'translateX(0)' },
            ],
            {
              duration: 285,
              delay: (removed.length ? 130 : 45) + Math.min(n, 4) * 35,
              easing: 'cubic-bezier(.2,.7,.25,1)',
              fill: 'backwards',
            },
          )
      }
      for (const c of crumbs) {
        if (c.id === state.view) c.b.setAttribute('aria-current', 'page')
        else c.b.removeAttribute('aria-current')
      }
      if (trail.scrollWidth > trail.clientWidth)
        trail.scrollTo({ left: trail.scrollWidth, behavior: motion ? 'smooth' : 'instant' })
    }
    return { head, update }
  }
  function miniature(box) {
    const child = views[index.get(box.open)].layout.Ports
    const groups = child.groups ?? []
    const all = [...child.boxes, ...groups]
    const members = new Set(groups.flatMap((g) => g.members))
    const parts = box.peek
      ? box.peek.map((id) => all.find((n) => n.id === id))
      : groups.length > 1
        ? [...groups, ...child.boxes.filter((n) => !members.has(n.id))]
        : child.boxes
    const peek = el('span', 'preview')
    peek.setAttribute('aria-hidden', 'true')
    for (const item of parts) {
      const tile = el('span', 'part', item.name)
      if (item.icon) tile.prepend(glyphFor(item))
      tile.dataset.part = item.id
      peek.append(tile)
    }
    return peek
  }
  function packageButton(box, i) {
    const b = button(box.name, () => {
      if (state.view !== i) return go(i)
      if (box.open) return go(index.get(box.open))
      move({ view: i, selected: state.selected === box.id ? null : box.id }, false)
    })
    b.dataset.symbol = box.id
    b.setAttribute('aria-label', box.name)
    if (box.note) b.append(el('span', 'responsibility', box.note))
    if (box.open) {
      b.dataset.open = box.open
      if (box.peek?.length !== 0) b.append(miniature(box))
      else b.classList.add('reference')
      const action = el('span', 'open-action', box.open === box.name ? 'Open' : 'Open ' + box.open)
      action.setAttribute('aria-hidden', 'true')
      b.append(action)
    } else b.setAttribute('aria-pressed', 'false')
    const label = b.firstElementChild
    label.classList.add('label')
    const text = el('span')
    text.append(...label.childNodes)
    describeKind(text, box)
    label.append(glyphFor(box), text)
    return b
  }
  function describeKind(text, box) {
    if (box.kind) text.append(' ', el('span', 'component-kind', box.kind))
  }
  function glyphFor(box) {
    const glyph = svg('svg', {
      viewBox: '0 0 24 24',
      'aria-hidden': true,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 1.65,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    })
    const marks = {
      browser: 'M3 4h18v16H3zM3 9h18M7 6.5h.1M10 6.5h.1',
      client:
        'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-5 4v-4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM7 9h10M7 13h6',
      worker: 'M13 2 4 14h7l-1 8 10-13h-8z',
      store:
        'M3 6a9 3.5 0 0 0 18 0a9 3.5 0 0 0-18 0Zm0 0v12a9 3.5 0 0 0 18 0V6M3 12a9 3.5 0 0 0 18 0',
      code: 'M7 7l-5 5 5 5m10 0 5-5-5-5M10 20l4-16',
      http: 'M2 7h18l-4-4m6 14H4l4 4',
      class:
        'M8 3H6Q4 3 4 6v3q0 3-3 3 3 0 3 3v3q0 3 2 3h2m8-18h2q2 0 2 3v3q0 3 3 3-3 0-3 3v3q0 3-2 3h-2M10 12h4',
      event: 'M2 12h5l3-9 4 18 3-9h5',
    }
    const shape =
      marks[box.icon] ||
      (box.icon === 'package' || (!box.icon && box.members)
        ? 'M3 7 12 2l9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10 M7.5 4.5l9 5'
        : box.icon === 'directory'
          ? 'M3 5h7l2 2h9v12H3z M3 10h18'
          : 'M6 2h8l5 5v15H6z M14 2v6h5 M9 12h7 M9 16h5')
    glyph.append(svg('path', { d: shape }))
    return glyph
  }
  function route(points, corner, arrow = true) {
    let d = 'M' + points[0].join(' ')
    for (let i = 1; i < points.length - 1; i++) {
      const [x, y] = points[i]
      const shorten = ([u, v]) => {
        const len = Math.hypot(x - u, y - v) || 1
        const cut = Math.min(corner, len / 2) / len
        return [x + cut * (u - x), y + cut * (v - y)].join(' ')
      }
      d += ' L' + shorten(points[i - 1]) + ' Q' + x + ' ' + y + ' ' + shorten(points[i + 1])
    }
    const [x, y] = points.at(-1),
      [u, v] = points.at(-2)
    if (!arrow) return d + ' L' + x + ' ' + y
    const angle = Math.atan2(y - v, x - u),
      dx = Math.cos(angle),
      dy = Math.sin(angle)
    const end = (along, across) =>
      [x + dx * along - dy * across, y + dy * along + dx * across].join(' ')
    return d + ' L' + end(-1, 0) + ' M' + end(-6, -3.5) + ' L' + end(-1, 0) + ' L' + end(-6, 3.5)
  }

  // Build each sheet once. Focusing changes the camera and emphasis only.
  function sheet(i, kind) {
    const panel = el('section', 'layout')
    panel.dataset.sheet = name(i)
    panel.setAttribute('aria-label', name(i))
    const controls = new Map()
    const frames = new Map()
    // Carry the enclosing component's identity into the child at the child's
    // scale. Its original, magnified label would otherwise sit outside the frame.
    const caption = el('div', 'scope-name')
    const parent = parents.get(i)
    const owner = parent && linksOf(parent.i).find((box) => box.id === parent.id)
    if (owner) {
      const text = el('span', 'scope-owner', owner.name)
      describeKind(text, owner)
      caption.append(glyphFor(owner), text)
      if (owner.name !== name(i)) caption.append(el('span', 'scope-detail', name(i)))
    } else caption.textContent = name(i)
    panel.append(caption)
    let data
    const paths = svg('svg', { class: 'traces', 'aria-hidden': true, preserveAspectRatio: 'none' })
    panel.append(paths)
    const place = (elem, b) => {
      elem.style.left = b.x + 'px'
      elem.style.top = b.y + 'px'
      elem.style.width = b.width + 'px'
      elem.style.height = b.height + 'px'
    }
    for (const group of views[i].layout.Ports.groups ?? []) {
      const frame = el('section', 'boundary')
      frame.dataset.owner = group.id
      if (group.change) frame.dataset.change = group.change
      frame.setAttribute('role', 'group')
      frame.setAttribute('aria-label', group.name)
      const title = group.open
        ? button(group.name, () => go(index.get(group.open)))
        : el('strong', '', group.name)
      title.classList.add('owner-name')
      describeKind(title, group)
      title.prepend(glyphFor(group))
      if (group.open) {
        title.dataset.open = group.open
        const action = el('span', 'open-action', 'Open')
        action.setAttribute('aria-hidden', 'true')
        title.append(action)
        frame.classList.add('expandable')
        frame.addEventListener('click', (event) => {
          if (!event.target.closest('button')) go(index.get(group.open))
        })
        title.setAttribute('aria-label', group.name)
        title.setAttribute(
          'aria-description',
          [group.kind, group.note, 'Open ' + group.open].filter(Boolean).join(' '),
        )
      }
      frame.append(title)
      if (group.note) {
        frame.classList.add('explained')
        frame.setAttribute('aria-description', group.note)
        frame.append(el('span', 'owner-role', group.note))
      }
      frames.set(group.id, frame)
      panel.append(frame)
    }
    const lines = []
    function light(id = state.view === i ? state.selected : null) {
      const neighbors = new Set()
      if (id) neighbors.add(id)
      for (const link of lines) {
        const active = link.from === id || link.to === id
        link.line.classList.toggle('hot', active)
        link.line.classList.toggle('dim', !!id && !active)
        if (active) {
          neighbors.add(link.from)
          neighbors.add(link.to)
        }
      }
      for (const group of views[i].layout.Ports.groups ?? []) {
        frames.get(group.id).classList.toggle(
          'engaged',
          group.members.some((key) => neighbors.has(key)),
        )
      }
      for (const [key, b] of controls) {
        b.classList.toggle('related', neighbors.has(key))
        b.classList.toggle('muted', !!id && !neighbors.has(key))
      }
    }

    for (const box of views[i].layout.Ports.boxes) {
      const b = packageButton(box, i)
      b.dataset.kind = box.icon || 'code'
      if (box.change) b.dataset.change = box.change
      b.id = root.id + '-' + kind + '-' + i + '-' + controls.size
      const diagram = views[i].layout.Ports
      const calls = diagram.links
        .filter((l) => l.from === box.id)
        .map((l) =>
          [l.label, '→', diagram.boxes.find((n) => n.id === l.to)?.name].filter(Boolean).join(' '),
        )
      const description = [box.change, box.kind, box.note, box.open && 'Open ' + box.open, ...calls]
        .filter(Boolean)
        .join(' ')
      if (description) b.setAttribute('aria-description', description)
      b.onpointerenter = () => light(box.id)
      b.onpointerleave = () => light()
      b.onfocus = () => {
        if (b.matches(':focus-visible')) light(box.id)
      }
      b.onblur = () => light()
      controls.set(box.id, b)
      panel.append(b)
    }
    for (const group of views[i].layout.Ports.groups ?? []) {
      frames
        .get(group.id)
        .setAttribute('aria-owns', group.members.map((id) => controls.get(id).id).join(' '))
    }
    const comparisonMarks = []
    function changeMark(line, change) {
      if (!change) return
      line.dataset.change = change
      const mark = el('span', 'change-mark', { added: '+', removed: '−', changed: '~' }[change])
      mark.dataset.change = change
      mark.setAttribute('aria-hidden', 'true')
      panel.append(mark)
      comparisonMarks.push({ line, mark })
    }
    const removed = views[i].layout.Ports.removed
    const retired = (removed?.boxes ?? []).map((box) => {
      const node = el('div', 'name')
      node.dataset.change = 'removed'
      const title = el('span', 'label')
      title.append(glyphFor(box), el('span', '', box.name))
      node.append(title, el('span', 'responsibility', 'Removed'))
      panel.append(node)
      return node
    })
    const retiredGroups = (removed?.groups ?? []).map((group) => {
      const frame = el('section', 'boundary')
      frame.dataset.change = 'removed'
      frame.append(el('strong', 'owner-name', group.name))
      panel.append(frame)
      return frame
    })
    const retiredLines = (removed?.links ?? []).map((e) => {
      const line = svg('path', { class: 'trace' })
      changeMark(line, 'removed')
      paths.append(line)
      const boxes = [...views[i].layout.Ports.boxes, ...removed.boxes]
      const label = (id) => boxes.find((box) => box.id === id)?.name ?? id
      panel.append(
        el('span', 'sr-only', 'Removed link from ' + label(e.from) + ' to ' + label(e.to)),
      )
      return line
    })
    for (const e of views[i].layout.Ports.links) {
      const line = svg('path', { class: 'trace ' + e.kind })
      changeMark(line, e.change)
      line.dataset.from = e.from
      line.dataset.to = e.to
      const badge = el('span', 'step-badge')
      badge.hidden = true
      if (e.description) {
        badge.tabIndex = 0
        badge.setAttribute('role', 'note')
        badge.dataset.tooltip = e.description
        badge.setAttribute('aria-description', e.description)
      }
      panel.append(badge)
      paths.append(line)
      lines.push({ ...e, line, badge })
    }
    function resize(next) {
      if (next === data) return
      data = next
      panel.style.width = data.width + 'px'
      panel.style.height = data.height + 'px'
      paths.setAttribute('viewBox', '0 0 ' + data.width + ' ' + data.height)
      for (const group of data.groups ?? []) place(frames.get(group.id), group)
      for (const n of data.boxes) place(controls.get(n.id), n)
      for (const [j, e] of data.links.entries()) {
        const d = route(e.points, kind === 'Ports' ? 18 : 0)
        if (e.caption) {
          lines[j].badge.style.left = e.caption.x + e.caption.width / 2 + 'px'
          lines[j].badge.style.top = e.caption.y + e.caption.height / 2 + 'px'
        }
        lines[j].line.setAttribute('d', d)
      }
      data.removed?.boxes.forEach((box, j) => place(retired[j], box))
      data.removed?.groups.forEach((group, j) => place(retiredGroups[j], group))
      data.removed?.links.forEach((e, j) =>
        retiredLines[j].setAttribute('d', route(e.points, 18, false)),
      )
      for (const { line, mark } of comparisonMarks) {
        const point = line.getPointAtLength(
          Math.max(0, line.getTotalLength() - (line.dataset.change === 'removed' ? 0 : 14)) / 2,
        )
        mark.style.left = point.x + 'px'
        mark.style.top = point.y + 'px'
      }
    }
    // Keep the next level readable. When labels run long, reserve the final
    // slot for the exact number available at the next scale.
    function fitParts() {
      for (const peek of panel.querySelectorAll('.preview')) {
        peek.querySelector('.more')?.remove()
        const items = Array.from(peek.children)
        for (const item of items) item.hidden = false
        const extra = el('span', 'more')
        let count = 0
        for (const item of items.slice().reverse()) {
          if (
            peek.scrollHeight <= peek.clientHeight + 1 &&
            peek.scrollWidth <= peek.clientWidth + 1
          )
            break
          item.hidden = true
          extra.textContent = '+' + ++count
          if (count === 1) peek.append(extra)
        }
      }
    }
    function setFocus(active, portal) {
      panel.classList.toggle('focused', active)
      panel.classList.toggle('outside', !!portal)
      panel.inert = !active
      const steps = active ? stepPairs(i) : []
      const included = new Set(steps.flatMap(([a, b]) => [a, b]))
      panel.classList.toggle('has-steps', steps.length > 0)
      for (const e of lines) {
        const numbers = steps.flatMap(([a, b, id]) => (e.from === a && e.to === b ? [id] : []))
        const used = !!numbers.length
        e.line.classList.toggle('in-path', used)
        e.badge.hidden = !used
        e.badge.classList.remove('inspect')
        if (used) {
          e.badge.dataset.order = numbers.join(',')
          e.badge.setAttribute('aria-label', numbers.join(', ') + '. ' + e.label)
          e.badge.replaceChildren(numberMark(numbers.join(', ')), el('span', 'step-title', e.label))
        } else delete e.badge.dataset.order
      }
      for (const [id, b] of controls) {
        b.classList.toggle('in-path', included.has(id))
        if (!b.dataset.open) b.setAttribute('aria-pressed', String(active && state.selected === id))
        b.classList.toggle('enclosing', portal?.id === id)
        b.classList.toggle(
          'within-host',
          !!portal && !!data?.groups?.find((g) => g.id === portal.id)?.members.includes(id),
        )
      }
      for (const [id, f] of frames) f.classList.toggle('enclosing', portal?.id === id)
      light()
    }
    return {
      i,
      panel,
      controls,
      frames,
      resize,
      fitParts,
      setFocus,
      get data() {
        return data
      },
    }
  }

  function directionControl(stage, arrange) {
    const group = el('div', 'layout-switch')
    group.setAttribute('role', 'group')
    group.setAttribute('aria-label', 'Diagram direction')
    const choices = [
      ['right', 'Left to right'],
      ['down', 'Top to bottom'],
    ]
    pair?.addEventListener('diagram:direction', (event) => choose(event.detail, true))
    function choose(direction, mirrored = false) {
      if (stage.dataset.direction === direction) return
      stage.dataset.direction = direction
      for (const b of group.children)
        b.setAttribute('aria-pressed', String(b.dataset.direction === direction))
      arrange()
      if (!mirrored)
        pair?.dispatchEvent(new CustomEvent('diagram:direction', { detail: direction }))
    }
    for (const [direction, label] of choices) {
      const b = el('button', 'cursor-interaction')
      b.type = 'button'
      b.dataset.direction = direction
      b.dataset.tooltip = label
      b.setAttribute('aria-label', label)
      const icon = svg('svg', {
        viewBox: '0 0 24 24',
        width: 20,
        height: 20,
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': 1.7,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'aria-hidden': true,
      })
      // One inlet, two outputs. Rotate the drawing independently of the theme.
      const drawing = svg('g', direction === 'down' ? { transform: 'rotate(90 12 12)' } : {})
      drawing.append(
        svg('rect', { x: 2, y: 9, width: 6, height: 6, rx: 1.4 }),
        svg('rect', { x: 16, y: 2.5, width: 6, height: 6, rx: 1.4 }),
        svg('rect', { x: 16, y: 15.5, width: 6, height: 6, rx: 1.4 }),
        svg('path', { d: 'M8 12h4m4-6.5h-2q-2 0-2 2v9q0 2 2 2h2' }),
      )
      icon.append(drawing)
      b.append(icon)
      b.addEventListener('click', () => choose(direction))
      group.append(b)
    }
    stage.prepend(group)
    choose('right')
  }

  function scene(m) {
    const kind = m.dataset.map
    const stage = el('div', 'overview')
    stage.setAttribute('aria-label', 'Diagram canvas')
    const planes = views.map((_, i) => sheet(i, kind))
    for (const p of planes) stage.append(p.panel)
    const announcement = el('span', 'sr-only')
    announcement.setAttribute('aria-live', 'polite')
    const traces = sequences.length ? sequenceList(m) : null
    const navigation = header()
    m.replaceChildren(navigation.head, stage, announcement)
    if (traces) {
      navigation.head.append(traces.toggle)
      m.append(traces.panel)
    }
    const boxes = new Map()
    let width = 0,
      height = 0,
      placedDirection,
      camera,
      animation,
      drag,
      ignoreClick = false
    const fit = (rect, gap) => Math.min((width - gap * 2) / rect.w, (height - gap * 2) / rect.h)
    function aim(i) {
      const rect = boxes.get(i)
      const gap =
        i === -1 ? 28 : parents.has(i) ? Math.min(70, width * 0.065) : Math.min(43, width * 0.04)
      const s = Math.min(fit(rect, gap), 1.23 / rect.k)
      return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, s }
    }
    const project = (point) => ({
      x: camera.x + (point.x - width / 2) / camera.s,
      y: camera.y + (point.y - height / 2) / camera.s,
    })
    // Keep child sheets above their parents during both directions of a zoom.
    const opacity = planes.map(() => 0)
    const depths = planes.map((p) => lineage(p.i).length)
    function transform(i, pose) {
      const r = boxes.get(i)
      const x = width / 2 + (r.x - pose.x) * pose.s
      const y = height / 2 + (r.y - pose.y) * pose.s
      return 'translate3d(' + x + 'px,' + y + 'px,0) scale(' + r.k * pose.s + ')'
    }
    function visibility(pose) {
      const target = state.view
      const path = lineage(target)
      const outer = path.at(-2)
      return planes.map(({ i }) => {
        const r = boxes.get(i)
        const x = width / 2 + (r.x - pose.x) * pose.s
        const y = height / 2 + (r.y - pose.y) * pose.s
        if (x >= width || y >= height || x + r.w * pose.s <= 0 || y + r.h * pose.s <= 0) return 0
        if (i === target) return 1
        if (i === outer) return pair ? 0.15 : 0.42
        const k = r.k * pose.s
        if ((!parents.has(i) && k < 2.6) || (path.includes(i) && k < 1.45))
          return target === -1 ? 0.9 : 0.32
        return 0
      })
    }
    function place(levels = visibility(camera)) {
      for (const { i, panel } of planes) {
        opacity[i] = levels[i]
        panel.classList.toggle('offstage', !levels[i])
        if (!levels[i]) continue
        panel.style.zIndex = depths[i] * 2 + Number(i === state.view)
        panel.style.opacity = String(levels[i])
        panel.style.transform = transform(i, camera)
      }
    }
    function stop() {
      animation?.()
    }
    function focus(instant) {
      stop()
      const goal = aim(state.view)
      if (!camera || instant || reducedMotion.matches) {
        camera = goal
        place()
        return
      }
      const start = camera
      const delta = Math.hypot(start.x - goal.x, start.y - goal.y)
      const zoom = Math.log(goal.s / start.s)
      if (delta * start.s < 0.1 && Math.abs(zoom) < 0.0001) {
        camera = goal
        place()
        return
      }
      const wide = Math.min(start.s, goal.s, width / (delta * 1.3 || 1))
      const away = Math.log(Math.min(start.s, goal.s) / wide)
      const duration = Math.min(720, 345 + 58 * Math.abs(zoom) + 90 * away)
      // Sample the log-scale camera once. Native transform and opacity animations
      // can continue on the compositor while the UI thread is busy.
      const from = opacity.slice(),
        to = visibility(goal)
      function frame(t) {
        const ease = t * t * (3 - 2 * t)
        const factor = Math.exp(zoom * ease)
        const s = start.s * factor * Math.exp(-4 * away * ease * (1 - ease))
        const mix = Math.abs(zoom) < 0.001 ? ease : (1 - 1 / factor) / (1 - start.s / goal.s)
        return {
          x: start.x + (goal.x - start.x) * mix,
          y: start.y + (goal.y - start.y) * mix,
          s,
          ease,
        }
      }
      const alpha = (i, f) => from[i] + (to[i] - from[i]) * f.ease
      const frames = Array.from({ length: 41 }, (_, k) => frame(k / 40))
      const playing = []
      stage.dataset.moving = 'true'
      for (const { i, panel } of planes) {
        if (!from[i] && !to[i]) continue
        panel.classList.remove('offstage')
        panel.style.zIndex = depths[i] * 2 + Number(i === state.view)
        playing.push(
          panel.animate(
            frames.map((f) => ({ transform: transform(i, f), opacity: alpha(i, f) })),
            { duration, fill: 'both' },
          ),
        )
      }
      function finish() {
        if (animation !== finish) return
        const t = Math.min(1, Math.max(0, (playing[0]?.currentTime ?? duration) / duration))
        const f = frame(t)
        camera = t === 1 ? goal : f
        place(t === 1 ? to : planes.map((p) => alpha(p.i, f)))
        animation = undefined
        for (const a of playing) a.cancel()
        delete stage.dataset.moving
      }
      animation = finish
      if (playing.length) playing[0].onfinish = finish
      else finish()
    }
    function arrange() {
      const w = stage.clientWidth,
        h = stage.clientHeight
      const direction = stage.dataset.direction
      if (w < 1 || h < 1 || (width === w && height === h && direction === placedDirection)) return
      stop()
      width = w
      height = h
      placedDirection = direction
      // Resize only the camera. Every scope uses the reader's chosen direction.
      for (const p of planes) {
        const layout = views[p.i].layout
        p.resize(direction === 'down' ? layout.Circuit : layout.Ports)
      }
      const count = Math.ceil(Math.sqrt(roots.length))
      const rect = (p) => ({ w: p.data.width + 28, h: p.data.height + 60 })
      const cellW = Math.max(...roots.map((i) => rect(planes[i]).w)) + 75
      const cellH = Math.max(...roots.map((i) => rect(planes[i]).h)) + 75
      for (const [j, i] of roots.entries()) {
        const { w, h } = rect(planes[i])
        boxes.set(i, {
          x: (j % count) * cellW + (cellW - w) / 2,
          y: Math.floor(j / count) * cellH + (cellH - h) / 2,
          w,
          h,
          k: 1,
        })
      }
      boxes.set(-1, {
        x: 0,
        y: 0,
        w: count * cellW,
        h: Math.ceil(roots.length / count) * cellH,
        k: 0.001,
      })
      for (const i of order) {
        const parent = parents.get(i)
        if (!parent) continue
        const data = planes[parent.i].data
        const host =
          data.boxes.find((b) => b.id === parent.id) ?? data.groups.find((g) => g.id === parent.id)
        const scene = boxes.get(parent.i)
        const { w, h } = rect(planes[i])
        const k = scene.k * Math.min((host.width - 10) / w, (host.height - 10) / h, 0.56)
        boxes.set(i, {
          x: scene.x + (14 + host.x + host.width / 2) * scene.k - (w * k) / 2,
          y: scene.y + (46 + host.y + host.height / 2) * scene.k - (h * k) / 2,
          w: w * k,
          h: h * k,
          k,
        })
      }
      for (const p of planes) p.fitParts()
      focus(true)
    }
    function update(prev) {
      if (prev) stage.dataset.interactive = 'true'
      if (prev?.view !== state.view || prev?.sequence !== state.sequence) traces?.update(prev)
      if (prev?.view !== state.view) {
        navigation.update(!!prev)
        announcement.textContent = name(state.view)
      }
      stage.classList.toggle('all', state.view === -1)
      const parent = parents.get(state.view)
      for (const p of planes) p.setFocus(p.i === state.view, parent?.i === p.i ? parent : null)
      if (width && (prev?.view !== state.view || prev?.selected === state.selected)) focus(!prev)
      if (!prev || !width || !keyboardMode || prev.sequence !== state.sequence) return
      const p = planes[state.view]
      const reverse = prev.view === state.view ? prev.selected : undefined
      const b =
        p?.controls.get(state.selected ?? reverse) ||
        [...(p?.panel.querySelectorAll('[data-open]') ?? [])].find(
          (el) => el.dataset.open === name(prev.view),
        ) ||
        m.querySelector('nav [aria-current=page],.perspectives [aria-pressed=true]') ||
        m.querySelector('nav button')
      const target = b?.matches('button')
        ? b
        : (p?.panel.querySelector('button') ?? m.querySelector('nav button'))
      target?.focus({ preventScroll: true })
    }
    // Compare the same point even when the two panes fit at different scales.
    const cameraScope = () => (state.view === 0 ? null : name(state.view))
    function placeManually() {
      place()
      if (!pair) return
      const base = aim(state.view)
      pair.dispatchEvent(
        new CustomEvent('diagram:camera', {
          detail: {
            source: stage,
            scope: cameraScope(),
            zoom: camera.s / base.s,
            dx: ((camera.x - base.x) * camera.s) / width,
            dy: ((camera.y - base.y) * camera.s) / height,
          },
        }),
      )
    }
    pair?.addEventListener('diagram:camera', ({ detail }) => {
      if (detail.source === stage || detail.scope !== cameraScope() || !width || !height) return
      if (detail.reset) return focus(false)
      stop()
      const base = aim(state.view)
      const s = base.s * detail.zoom
      camera = { x: base.x + (detail.dx * width) / s, y: base.y + (detail.dy * height) / s, s }
      place()
    })
    function point(e) {
      const b = stage.getBoundingClientRect()
      return { x: e.clientX - b.left, y: e.clientY - b.top }
    }
    const contains = (r, p) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h
    stage.addEventListener(
      'click',
      (e) => {
        if (ignoreClick && e.detail) {
          ignoreClick = false
          e.stopPropagation()
          e.preventDefault()
          return
        }
        if (e.target.closest('button,.layout-switch,.expandable,.step-badge')) return
        stop()
        const at = project(point(e))
        const other = roots.find((i) => i !== state.view && contains(boxes.get(i), at))
        if (other != null && !lineage(state.view).includes(other)) return go(other)
        if (state.selected !== null) return move({ ...state, selected: null }, false)
        if (state.view === -1) return
        const parent = parents.get(state.view)
        if (parent) return go(parent.i)
        if (!contains(boxes.get(state.view), at) && roots.length > 1) return go(-1)
        focus(false)
        pair?.dispatchEvent(
          new CustomEvent('diagram:camera', {
            detail: { source: stage, scope: cameraScope(), reset: true },
          }),
        )
      },
      true,
    )
    if (standalone) {
      stage.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || !e.isPrimary) return
        ignoreClick = false
        if (e.target.closest('.layout-switch')) return
        drag = { x: e.clientX, y: e.clientY, id: e.pointerId, camera }
      })
      stage.addEventListener('pointermove', (e) => {
        if (!drag || drag.id !== e.pointerId) return
        const dx = e.clientX - drag.x,
          dy = e.clientY - drag.y
        if (!ignoreClick && Math.hypot(dx, dy) < 5) return
        if (!ignoreClick) {
          stop()
          drag.camera = camera
          stage.setPointerCapture(e.pointerId)
          ignoreClick = true
          stage.classList.add('dragging')
        }
        camera = { x: drag.camera.x - dx / camera.s, y: drag.camera.y - dy / camera.s, s: camera.s }
        placeManually()
      })
      const endDrag = () => {
        drag = undefined
        stage.classList.remove('dragging')
      }
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'])
        stage.addEventListener(t, endDrag)
      stage.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault()
          stop()
          const pt = point(e),
            fixed = project(pt)
          const amount = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1)
          const s = Math.min(
            aim(state.view).s * 3.2,
            Math.max(aim(-1).s * 0.85, camera.s * Math.exp(-amount * (e.ctrlKey ? 0.01 : 0.002))),
          )
          camera = { x: fixed.x - (pt.x - width / 2) / s, y: fixed.y - (pt.y - height / 2) / s, s }
          placeManually()
        },
        { passive: false },
      )
    }
    directionControl(stage, arrange)
    new ResizeObserver(arrange).observe(stage)
    return { update, arrange, planes }
  }
  function draw(prev) {
    if (standalone)
      document.title =
        pair?.querySelector('h1').textContent ||
        name(state.view) + (state.view >= 0 ? ' · ' + graph.name : '')
    for (const s of scenes) s.update(prev)
  }
  ;(standalone ? document : root).addEventListener('keydown', (e) => {
    if (
      pair &&
      !(pair.contains(e.target)
        ? root.contains(e.target)
        : pair.querySelector(':scope > div') === root)
    )
      return
    if (e.key === 'Escape') {
      e.preventDefault()
      up()
    }
  })
  if (standalone)
    window.addEventListener('hashchange', () => {
      stack = []
      move(fromHash(), false)
    })
  restore(window.openai?.widgetState)
  scenes = surfaces.map(scene)
  draw()
  document.fonts?.ready.then(() => scenes.forEach((s) => s.planes.forEach((p) => p.fitParts())))
  window.addEventListener('openai:set_globals', (event) => {
    const snapshot = event.detail?.globals?.widgetState
    if (snapshot?.privateContent?.key !== root.id) return
    restore(snapshot)
    draw()
  })
})()
