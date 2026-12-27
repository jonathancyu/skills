# Skills

## Visualize architecture

Explore a codebase as one interactive diagram. Start with its running components and their responsibilities. Open a component to see the next layer. Select a sequence below the diagram to follow an action across the same components.

[Skill instructions](skills/visualize-architecture/SKILL.md) · [TypeScript API](skills/visualize-architecture/scripts/model.ts) · [Example definition](examples/notebook/architecture.ts) · [Example source](examples/notebook/src/notebook.ts) · [Download the offline diagram](https://github.com/jonathancyu/skills/raw/refs/heads/main/examples/notebook/map.html)

![Notebook diagram with a stale edit highlighted and two numbered steps explained below](examples/notebook/preview.png)

### Try it locally

Clone the repository, install [Bun](https://bun.sh/) and run the example. The skill pins Bun 1.5.0. You can open the checked-in `examples/notebook/map.html` directly in a desktop browser without installing anything.

```sh
git clone https://github.com/jonathancyu/skills.git
cd skills/skills/visualize-architecture
bun install --frozen-lockfile
example="$(cd ../../examples/notebook && pwd)"
bun run generate --workspace "$example" --map "$example/architecture.ts" --out "$example/map.html"
bun run verify "$example/map.html"
```

The browser check uses local Chrome. Set `CHROME_PATH` to use another Chromium executable. It checks navigation, layout and sequence labels at two desktop sizes.

### Use with Codex

To install from the checkout, link the skill directory into your personal skills directory. From the repository root, run

```sh
mkdir -p "$HOME/.agents/skills"
ln -s "$PWD/skills/visualize-architecture" "$HOME/.agents/skills/visualize-architecture"
```

Open a fresh session and try

> Use $visualize-architecture to map this project. Show the main running components, who owns the data, and what happens when someone submits an edit. Let me follow a conflict on the same diagram.

### How it works

The agent reads the source, chooses useful boundaries and writes a small [TypeScript definition](skills/visualize-architecture/references/maps.md). A scope contains components, ownership groups and named links. Sequences refer to those links directly.

```ts
sequence('Publish an edit',
  steps(system,
    system.links.submit,
    substeps(system.links.publish, system.links.showBadge, system.links.logRevision),
  ),
  steps(documents, documents.links.check, documents.links.append),
)
```

The first path sets the initial focus. In this example the publish step is `2`, with individual subscribers `2a` and `2b`. The second path describes the same operation inside the document service. Each arrow gets a number and a short `label`. The list below repeats both and adds the `description`.

The generator checks types and reads a restricted set of TypeScript declarations. It checks source anchors and graph references, uses ELK for layout, then writes a standalone HTML file with SVG connections. Rebuilding the same definition with the same inputs is repeatable. Choosing what matters and verifying that a source line supports an arrow still require judgment.

The diagram can contain private names, paths and explanations. Review it before sharing. The included example uses a small, self-contained notebook implementation.

### Development

Run `bun run check` inside the skill directory. For the optional Python indexer, run `python3 -I -B scripts/python_graph_test.py`. The main authoring path accepts source anchors in any text-based language.
