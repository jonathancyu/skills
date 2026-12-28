---
name: visualize-architecture
description: Use whenever the user asks for any kind of diagram or a change to one. Create interactive diagrams from a prompt, notes, data, or code.
---

# Create a diagram

From this skill’s directory, pipe TypeScript into the CLI. It prints the absolute path of a standalone HTML file. Link that file to the user.

```sh
node bin/diagram.cjs <<'TS'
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

For an existing file, run `node bin/diagram.cjs diagram.ts`. Add `--out file.html` to choose where to save it.

See the [API](references/maps.md) for groups, drill-downs, sequences, side-by-side comparisons, and source references.
