# Interactive diagrams

Turn a prompt, notes, data, or source code into a standalone HTML diagram. Explore the parts of a system, follow a sequence, or compare two versions side by side.

**[Explore a notebook](https://jonathancyu.github.io/skills/examples/notebook/map.html)** · **[Compare a publishing workflow](https://jonathancyu.github.io/skills/examples/publishing/map.html)**

## Use with an agent

Install [visualize-architecture](https://skills.sh/jonathancyu/skills/visualize-architecture) in your project.

```sh
npx skills add jonathancyu/skills --skill visualize-architecture
```

Then ask your agent for a diagram.

> Diagram our publishing workflow before and after the change. Show both versions side by side and give me the HTML file.

**Before** shows the original. **After** highlights additions in green, removals in dashed red, and edits in yellow. Pan, zoom, or open a shared component to compare the same area in both panes.

[![Publishing workflow before and after](examples/publishing/preview.png)](https://jonathancyu.github.io/skills/examples/publishing/map.html)

## Use the CLI directly

Download [diagram.cjs](https://github.com/jonathancyu/skills/raw/refs/heads/main/skills/visualize-architecture/bin/diagram.cjs) and run it with [Node.js](https://nodejs.org/). The file includes the renderer and TypeScript compiler and works offline.

```sh
node diagram.cjs <<'TS'
import { architecture, scope } from 'visualize-architecture'

const review = scope('Review', {
  nodes: {
    author: { label: 'Author', note: 'Submits a draft.' },
    editor: { label: 'Editor', note: 'Reviews the draft.' },
  },
  links: { submit: { from: 'author', to: 'editor' } },
})

export default architecture('Publishing', [review])
TS
```

Open the HTML path it prints. You can also run `node diagram.cjs --code "$typescript"` or `node diagram.cjs diagram.ts --out diagram.html`. The CLI reads declarative TypeScript. Review the visible names and descriptions before sharing a diagram.

[Diagram API](skills/visualize-architecture/references/maps.md) · [Side-by-side source](skills/visualize-architecture/examples/publishing/diagram.ts) · [Notebook source](skills/visualize-architecture/examples/notebook/architecture.ts) · [Skill instructions](skills/visualize-architecture/SKILL.md) · [Renderer source](renderer)
