# Renderer

This directory contains the source for [diagram.cjs](../skills/visualize-architecture/bin/diagram.cjs). The skill includes a built copy and runs offline with Node.js.

## Release checks

From this directory with Bun 1.5.0 and Node.js, rebuild the distributable and both hosted examples.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run demo
bun run check
bun run verify ../examples/notebook/map.html
```

The browser check uses local Chrome. Set `CHROME_PATH` to select a different Chromium executable. For the optional [source indexer](source-indexes.md), run `python3 -I -B scripts/python_graph_test.py` with Python 3.12 or later.

[Model](scripts/model.ts) · [Definition reader](scripts/definition.ts) · [Layout](scripts/overview.ts) · [Comparison](scripts/paired-layout.ts) · [Browser](assets/explorer.js) · [Packaging](scripts/bundle.ts)
