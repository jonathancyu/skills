# Diagram API

The CLI accepts TypeScript on stdin, as `--code "$typescript"`, or from a file. It resolves the named helpers exported by `'visualize-architecture'`. Use literal objects, arrays, `const` bindings, property access, helper calls, and one default export.

## Scopes

`architecture(title, [first, ...others], sequences?)` opens at the first scope. Define each with `scope(name, { nodes, links, groups? })`. Keys in these objects are local IDs.

| Field | Value |
| --- | --- |
| `nodes` | 1–24 entries with a `label` and a `note` describing the role. Optional `kind` appears beside the label. |
| `links` | Each `from` and `to` names a different node. Use each direction once per pair. Use `{}` for no links. |
| `groups` | Each group has a `label` and a nonempty `members` array of node IDs. A node can belong to one group. |

Nodes and groups accept `icon` (`browser`, `client`, `worker`, `store`, `code`, `http`, `class`, or `event`) and `open` (the exact name of a child scope). Every scope must be reachable from the first. A node's `peek` can list child IDs to preview or be `[]` to hide the preview.

## Sequences

Give each sequenced link a short `label` and a `description`. Pass the named links to `steps` in order. The first path sets the focus. Each additional path shows the same sequence inside another scope.

```ts
sequence('Publish an edit',
  steps(system,
    system.links.submit,
    substeps(system.links.publish, system.links.showBadge, system.links.logRevision),
  ),
  steps(documents, documents.links.check, documents.links.append),
)
```

`substeps(parent, ...children)` numbers the children 2a, 2b, etc. See the [complete example](../examples/notebook/architecture.ts).

## Before and after

`comparison(title, before, after)` takes two `architecture()` results. The first is on the left. Match scopes by name and nodes by ID. A link matches by its `from` and `to` IDs. The right side marks additions, removals, and edits. See the [publishing example](../examples/publishing/diagram.ts).

## Source references

For a source-backed diagram, pass `--workspace "$root"` to the CLI. Supply `at` on every node and group and `via` on every link. Each accepts a workspace-relative `path:line` (one-based), `path::unique text`, or an array of these. Without a workspace, omit both fields.
