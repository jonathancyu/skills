---
name: visualize-architecture
description: Create interactive desktop diagrams to explain how an unfamiliar codebase works. Use for software architecture, system boundaries, responsibilities, dependencies, workflows, runtime wiring, or progressive drill-downs in any programming language.
---

# Visualize architecture

Design a map for someone trying to understand the system. Read the code and **choose the abstraction yourself**. Use the bundled renderer for layout, navigation and evidence checks. Never make a directory tree, symbol inventory or all-references graph the reader's starting point. Keep every click on a diagram.

**Design one continuous diagram.** The focused level is primary. Keep the owner and the next level visible in quieter colors. Start with the system and its principal collaborators. Opening a component should reveal the immediate parts that explain its job. Put those parts inside a labeled `groups` boundary whenever they share an owner. Repeat this rule as the reader descends. Keep outside collaborators at their boundary and route arrows between actual participants. Ownership is shown by enclosure. Arrows show dependencies or flow. An independent set of owned operations needs no invented arrows. If the map shows a method, put it inside its declaring type. A free function belongs outside that type.

## Decide what matters

1. Establish the revision and scope. Before picking an example, inventory the distinct processes, callers, entry points, state owners and dispatchers in scope. Trace from startup, bindings, deployment and registration code to the implementation. Treat README claims as leads. Account for each major boundary in the overview or a linked diagram. Disclose omissions.
2. Pick a coherent first question. For a system, show its distinct callers, running components and state owners. For a library or subsystem, show its clients, public operations, decisions and effects. Name a box by its job in this view. Anchor it to real code. If two folders own one decision, one box can represent both.
3. Design the first click around the component's responsibility. A router exposes operations, a worker serves jobs, a store enforces invariants and a class offers a contract. For a dispatcher, trace every registration group, including helpers that return registrations and separate processes that serve other jobs. Show the groups, then their registered operations and handlers. Distinguish registered work from available definitions and from calls made inside one job. Reconcile the set with the source. Disclose any sampling.
4. Trace an action across this same system, from trigger to observable result. Check both sides of dispatch, asynchronous boundaries, relevant branches and whether writes happen before notification. Find a decision with consequences. Show how at least one alternative changes what the caller sees, including the retry, rejection or recovery when evidenced. Prefer the behavior a symbol browser would miss. Omit glue that passes an argument through unchanged. Return to the overview and check that responsibilities outside the chosen action remain discoverable.
5. Connect these scopes with `open`. A selected component becomes the next scope's owner when showing its internals. Use one group per owner, even when a flow visits several owners. Split a crowded view by responsibility. End at meaningful operations or methods. Prefer short labels. Give each node a `note` of about 4–9 words starting with a concrete verb. This responsibility sits directly beneath the name. Use a real operation name where it explains the contract.

6. Start with just the system and its responsibilities. Put named sequences below it. Selecting one focuses the existing scope and highlights its real arrows in order. Give every step a concise title on the arrow and a corresponding sentence below it. When a handoff has multiple parts, group their links under one numbered parent with `substeps(parent, ...children)`. Each child gets a letter, its own title and a nested explanation. Use the same scope for alternative outcomes. Never add a separate action diagram. Provide matching projections into other scopes when they clarify the same behavior.

Keep the drawing to components, responsibilities and arrows. No phone previews, prose panels, file listings, metrics or decorative controls. A source connection demonstrates a dependency. An action sequence needs control-flow evidence. Keep configuration, registrations, direct calls and data flow distinct. Do not report static analysis as a live trace.

## Build

Read [the map format](references/maps.md). Write a reviewable `architecture.ts` next to the output, outside the target unless asked. Copy `scripts/model.ts` alongside it unchanged for the local helper import. The CLI checks types, topology and evidence, then reads the declaration without running it. Resolve paths before changing directories. Use Bun from this skill's directory. Run `bun install --frozen-lockfile` there only if dependencies are missing. No target process, install or code execution is required.

```sh
bun run generate --workspace "$repo" --map "$out/architecture.ts" --out "$out/map.html"
```

This works on text source in any language. When static reference resolution would help, [optional indexers](references/views.md) cover TypeScript, JavaScript and Python. They supply evidence. They do not decide what deserves a box.

## Verify

- Check every connection, especially callbacks, registration helpers and process boundaries. The renderer verifies source locations exist. You verify that they support the arrow. Mark uncertainty in your response or omit the claim. Keep private source text, credentials and personal records out of the result.
- Run `bun run verify "$out/map.html" "$out/screens"` with local Chrome or set `CHROME_PATH` to a Chromium executable. It opens the generated file offline, checks desktop geometry, tests navigation and saves screenshots if a directory was specified. Inspect the overview, an active sequence and a nested scope yourself. Match numbers and titles on the arrows to their explanations below. Check that the arrows encode the indicated order. Check arrow direction, readable labels and the meaning of each click. A component should expose the next useful level in context. Test zooming into a shared target and out through the surrounding scope. If a browser is unavailable, disclose which checks remain.
- Deliver the working diagram first. Provide a rebuild command, the revision or scope, and any material caveat. Given fixed reviewed inputs, verify repeatable rendering when requested. Different readers or fresh agents may legitimately choose different boundaries.
