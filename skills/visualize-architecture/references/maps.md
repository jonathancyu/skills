# Author the architecture in TypeScript

Save `architecture.ts` next to the output and copy the skill's `scripts/model.ts` unchanged alongside it. An absolute import of that same file in the skill also works. For a runnable example, see [Notebook](../examples/notebook/architecture.ts) and run `bun run demo` from the skill directory. The compact example below uses invented paths. Replace them with real evidence.

```ts
import { architecture, scope, sequence, steps } from './model.ts'

const system = scope('System', {
  nodes: {
    editor: { label: 'Editor', kind: 'component', note: 'Collects edits for a document.', at: 'editor.ext:1', icon: 'browser' },
    service: { label: 'Documents', kind: 'service', note: 'Validates and stores each revision.', at: 'documents.ext:1', open: 'Document service' },
    feed: { label: 'Change feed', kind: 'publisher', note: 'Distributes newly published revisions.', at: 'feed.ext:1', icon: 'event' },
  },
  links: {
    submit: { from: 'editor', to: 'service', via: 'editor.ext:2', label: 'Submit', description: 'The editor sends the proposed revision for validation.' },
    notify: { from: 'service', to: 'feed', via: 'documents.ext:4', label: 'Notify', description: 'After the write succeeds, the service publishes the new revision.' },
  },
})

const documents = scope('Document service', {
  groups: {
    owner: { label: 'DocumentService', kind: 'class', icon: 'class', at: 'documents.ext:1', members: ['save', 'append'] },
  },
  nodes: {
    save: { label: 'save()', kind: 'method', icon: 'code', note: 'Checks the supplied revision number.', at: 'documents.ext:2' },
    append: { label: 'append()', kind: 'method', icon: 'code', note: 'Persists the next valid revision.', at: 'documents.ext:5' },
  },
  links: {
    write: { from: 'save', to: 'append', via: 'documents.ext:3', label: 'Commit', description: 'A matching revision lets the service append this edit.' },
  },
})

export default architecture('Notebook', [system, documents], [
  sequence('Publish an edit',
    steps(system, system.links.submit, system.links.notify),
    steps(documents, documents.links.write)),
])
```

## Names and responsibilities

A reader should be able to point at any box and identify the thing, its kind and its job. For example, `publish()` with kind `method` and note “Sends the revision to each listener” describes a callable. `ChangeFeed` with kind `class` names its owner. An object constructed from that class might be `feed` with kind `instance`. A grouping spanning the publisher and its listeners might be `Notifications` with kind `subsystem`. Choose the one identity that fits this level.

- Use a short, stable `label`. Use the local symbol inside a named owner. Qualify a collaborator’s name when it would otherwise be ambiguous. Avoid names like “Processing” that only describe an action.
- Write `kind` as a short, plain noun phrase using project terminology. It accepts any nonblank, single-line string. Check the source for the distinction between definitions, instances, protocols, operations and logical roles. Avoid repeating the title or inferring the kind from the icon. Omit the field when the label alone is unambiguous and a kind would add no information.
- Give `note` a concrete verb and object. Use it to explain responsibility. For a multi-part concept cite the relevant pieces in `at`. A scope can add a descriptive title while keeping the enclosing component’s identity.

## Definition

- The first `scope` is the initial system. Every additional scope must be reachable via `open` using its exact unique name. Keep each level focused, often 4–8 nodes, maximum 24. A scope represents real components or the internals of an owner. Make sequences reuse those components. There is no separate sequence drawing.
- `nodes`, `groups` and `links` are objects keyed by local IDs. Each node gets a short `label`, a `kind` where useful, an inline `note` describing its responsibility and source evidence in `at`. Optional icons include `browser`, `client`, `worker`, `store`, `code`, `http`, `class` and `event`. Use `peek` to choose IDs or groups in the child scope to preview. `peek: []` means a cross-reference with no nested preview.
- Enclose members of one owner in a group with its own local key, `label`, optional `kind` and `icon`, `at`, nonempty `members` of node keys and optional short `note` or `open`. Each node can belong to one group in a scope. Put independently owned collaborators outside. Keep member names local and use another scope for deeper nesting.
- Every directed link connects two different local **node** keys via `from` and `to`. Each ordered pair may appear once. Give each link a meaningful key. Anchor the interaction in `via`. Draw from consumer to provider for dependencies or sender to receiver for data flow. Use `links: {}` for independent grouped operations.
- `at` and `via` accept one string or an array. Use a canonical repository-relative path followed by `:` and a nonblank 1-based line number, or `::` and a literal substring matching exactly one line. Include both sides of indirect wiring. Keep private literals out of the file.

## Sequences

- Use `sequence(name, steps(scope, scope.links.key, ...))`. Pass the actual named links in execution order. The first `steps` sets the camera focus. Additional `steps` express the same sequence when zoomed to another scope. Each scope appears at most once per sequence. Numbering restarts at that level.
- Give **every** sequenced link a `label` and a `description`. The label is the step title on the arrow. Use one or two short words such as “Check revision”. Leave numbering to the renderer. The right-hand Sequences panel repeats its number and title alongside the description. Write a short sentence explaining the specific handoff, decision or state change. Put payload details and conditions there. Check the rendered fit.
- To explain part of a handoff in more detail, import `substeps` from the same model. Use `steps(system, system.links.submit, substeps(system.links.publish, system.links.updateBadge, system.links.updateHistory), system.links.finish)`. The first link in the group is the main step. The others are its ordered details. This example shows 1, 2, 2a, 2b, 3. Every child uses an existing link from this scope with its own title, evidence and explanation. Omit the group when a step stands alone. Use separate paths for mutually exclusive outcomes.
- A branch can be a second sequence sharing a common prefix of links with the first. Give each outcome a distinct name. Avoid combining mutually exclusive routes into a single run. Reuse the same scope and edges. Any skipped handoff needs a reason supported by code.

## Supported syntax

The CLI type-checks TypeScript and reads a declarative subset without executing the file. Use named imports from `model.ts`, plain `const` bindings, literal objects and arrays, strings, numbers, booleans, property access, the diagram helpers and one default export. Use valid identifier keys for links so you can reference them with a dot. Avoid loops, casts, spreads, methods, arbitrary calls, computed keys or other imports. The default standalone HTML works offline. `--style Circuit` switches to orthogonal paths. All styles start left to right. The direction switch in the upper-right corner of the canvas selects left to right or top to bottom for every scope. Changing the viewport or the sequence panel only refits the diagram.
