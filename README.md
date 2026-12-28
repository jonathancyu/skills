# Visualize architecture

Explore a codebase as one interactive diagram. Open a component to see what it owns. Toggle **Sequences** in the upper right to follow an action across those same components.

**[Try the live demo](https://jonathancyu.github.io/skills/examples/notebook/map.html)** · [Follow a published edit](https://jonathancyu.github.io/skills/examples/notebook/map.html#publish-an-edit) · [Download for offline use](https://github.com/jonathancyu/skills/raw/refs/heads/main/examples/notebook/map.html)

The demo opens in your browser with no setup. Choose **Sequences** → **Publish an edit**, then open **Document service** to see how it checks the revision. Diagrams open left to right. Use the switch over the upper-right corner of the canvas for a top-down view. Your choice holds as you explore.

## Use it on your own project

Run this in your project with [Node.js](https://nodejs.org/) and Git installed. Choose your coding agent when prompted.

```sh
npx skills add jonathancyu/skills --skill visualize-architecture
```

Start a fresh agent session in that project and ask

> Use visualize-architecture to map this repo. Show what runs, who owns the data, and how a user action succeeds or fails. Give me a clickable HTML file.

The skill includes the renderer, TypeScript helpers, pinned dependencies and a working example. Your agent can fetch Bun through `npx` on first use. The resulting file works offline. Review it before sharing, since component names, paths and explanations can reveal project details.

[![Notebook demo showing the publish sequence and two subscribers](examples/notebook/preview.png)](https://jonathancyu.github.io/skills/examples/notebook/map.html#publish-an-edit)

## How it works

[Skill instructions](skills/visualize-architecture/SKILL.md) · [TypeScript API](skills/visualize-architecture/scripts/model.ts) · [Example definition](skills/visualize-architecture/examples/notebook/architecture.ts) · [Example source](skills/visualize-architecture/examples/notebook/src/notebook.ts)

The agent reads the source, chooses useful boundaries and writes a small [TypeScript definition](skills/visualize-architecture/references/maps.md). A scope contains components, ownership groups and named links. Each component shows its name, a small label for its kind and a sentence about its responsibility. Sequences refer to those links directly.

```ts
sequence('Publish an edit',
  steps(system,
    system.links.submit,
    substeps(system.links.publish, system.links.showBadge, system.links.logRevision),
  ),
  steps(documents, documents.links.check, documents.links.append),
)
```

The first path sets the initial focus. In this example the publish step is `2`, with individual subscribers `2a` and `2b`. The second path describes the same operation inside the document service. Each arrow gets a number and a short `label`. The side panel repeats both and adds the `description`. Collapse it to give the diagram the full window. Hover or focus a numbered arrow label to read the same explanation.

The generator checks types and reads a restricted set of TypeScript declarations. It checks source anchors and graph references, uses ELK for layout, then writes a standalone HTML file with SVG connections. Rebuilding the same definition with the same inputs is repeatable. Choosing what matters and verifying that a source line supports an arrow still require judgment.

<details>
<summary>Rebuild the example locally</summary>

From the root of a checkout, run

```sh
npx --yes bun@1.5.0 run --cwd skills/visualize-architecture demo
```

Open `skills/visualize-architecture/examples/notebook/map.html`. If you already have Bun 1.5.0, use `bun` in place of `npx --yes bun@1.5.0`. In an installed skill directory the command is simply `bun run demo`.

To update the hosted example, copy that file to `examples/notebook/map.html` at the repository root. From the skill directory, `bun run verify examples/notebook/map.html` checks both desktop layouts in local Chrome. Set `CHROME_PATH` for another Chromium executable. Run `bun run check` for TypeScript and unit tests, and `python3 -I -B scripts/python_graph_test.py` for the optional Python indexer.

</details>
