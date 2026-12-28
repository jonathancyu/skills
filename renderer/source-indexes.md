# Optional source indexes

When a call or interface needs checking, extract into a private JSON index outside the target. The [diagram API](../skills/visualize-architecture/references/maps.md) works without an index. Run the commands below from the renderer directory.

```sh
bun run generate --workspace "$repo" --sources "$out/sources.json" --json "$out/graph.json"
```

Example `sources.json` for a mixed repository. Omit irrelevant keys. Use actual importable package roots and actual TypeScript configs, including the root config where appropriate.

```json
{"name":"Example","python":["src/service","tools"],"typescript":["ui/tsconfig.json"]}
```

Python runs the bundled AST visitor in isolated mode. Use Python 3.12+ matching the code's grammar. It resolves direct references, imports and some annotated collaborators. Inspect skip diagnostics. Runtime injection, dispatch by name, inherited behavior, decorator wiring and configuration must be verified in source. TypeScript uses the bundled compiler. Missing packages and unconfigured aliases can hide cross-file references.

For a single TS/JS program use `--project /absolute/path/to/tsconfig.json` instead of both workspace flags. Optional `--scope` selects a project-relative subset. For declared package.json workspaces with src/ folders, use `--workspace` without `--sources`. Tests and fixtures are normally excluded. Use `--tests` for a single TS project or package workspace.

The index contains `nodes` with stable `id`, `parent`, `kind`, `access` and optionally `line`. `links` have `from`, `to`, `kind` and `line`. Inspect selected IDs and direct callers with a short local query. Keep large indexes out of responses.

For a projection of selected symbols, `--graph graph.json --views views.json --out map.html` reuses an index. Rebuild it after source changes. This optional views file is an array with the same names, nodes and navigation as the map format. Replace `at` by `ref` with an exact index ID. References roll up to the nearest selected ancestor. Add `--types` only to include type-only links. Optional extra links use a single existing symbol ID in `via`. With `"relations":"declared"` only the supplied links are drawn. Use `--notes` for a separate JSON object mapping IDs to responsibility notes.
