import {
  architecture,
  scope,
  sequence,
  steps,
  substeps,
} from '../../scripts/model.ts'

const system = scope('System', {
  nodes: {
    editor: {
      label: 'Editor',
      kind: 'class',
      note: 'Submits text with its base revision.',
      icon: 'browser',
      at: 'src/notebook.ts::class Editor',
    },
    documents: {
      label: 'Document service',
      kind: 'class',
      note: 'Accepts edits to the current version.',
      icon: 'class',
      open: 'Document service',
      at: 'src/notebook.ts::class DocumentService',
    },
    feed: {
      label: 'Change feed',
      kind: 'class',
      note: 'Sends revision numbers to subscribers.',
      icon: 'event',
      at: 'src/notebook.ts::class ChangeFeed',
    },
    badge: {
      label: 'Revision badge',
      kind: 'object',
      note: 'Shows the latest saved revision.',
      icon: 'browser',
      at: 'src/notebook.ts::const badge =',
    },
    history: {
      label: 'History',
      kind: 'array',
      note: 'Keeps the sequence of published revisions.',
      icon: 'store',
      at: 'src/notebook.ts::const history:',
    },
    conflicts: {
      label: 'Conflict banner',
      kind: 'class',
      note: 'Keeps the unsaved draft for review.',
      icon: 'browser',
      at: 'src/notebook.ts::class ConflictBanner',
    },
  },
  links: {
    submit: {
      from: 'editor',
      to: 'documents',
      via: 'src/notebook.ts::this.documents.save(edit)',
      label: 'Submit',
      description: 'The editor sends the text and the revision it was based on.',
    },
    publish: {
      from: 'documents',
      to: 'feed',
      via: 'src/notebook.ts::this.feed.publish(revision)',
      label: 'Publish',
      description: 'After saving the edit, the service publishes the new revision number.',
    },
    showBadge: {
      from: 'feed',
      to: 'badge',
      via: ['src/notebook.ts::listener(revision)', 'src/notebook.ts::badge.revision = revision'],
      label: 'Show latest',
      description: 'The first listener replaces the previous badge number.',
    },
    logRevision: {
      from: 'feed',
      to: 'history',
      via: ['src/notebook.ts::listener(revision)', 'src/notebook.ts::history.push(revision)'],
      label: 'Log revision',
      description: 'The second listener adds the revision to the end of the history.',
    },
    conflict: {
      from: 'documents',
      to: 'conflicts',
      via: 'src/notebook.ts::this.conflicts.show(edit.text)',
      label: 'Keep draft',
      description:
        'If the revision is stale, the banner keeps the text and the service skips the write.',
    },
  },
})

const documents = scope('Document service', {
  groups: {
    documentService: {
      label: 'DocumentService',
      kind: 'class',
      icon: 'class',
      at: 'src/notebook.ts::class DocumentService',
      members: ['save', 'check', 'append'],
    },
  },
  nodes: {
    save: {
      label: 'save()',
      kind: 'method',
      icon: 'code',
      note: 'Chooses whether to store the edit.',
      at: 'src/notebook.ts::save(edit: Edit)',
    },
    check: {
      label: 'isCurrent()',
      kind: 'private method',
      icon: 'code',
      note: 'Compares base and latest revisions.',
      at: 'src/notebook.ts::private isCurrent',
    },
    append: {
      label: 'append()',
      kind: 'private method',
      icon: 'code',
      note: 'Stores text and returns its revision.',
      at: 'src/notebook.ts::private append',
    },
  },
  links: {
    check: {
      from: 'save',
      to: 'check',
      via: 'src/notebook.ts::this.isCurrent(edit)',
      label: 'Compare',
      description:
        'The service checks the proposed base revision against the length of its history.',
    },
    append: {
      from: 'save',
      to: 'append',
      via: 'src/notebook.ts::this.append(edit.text)',
      label: 'Append',
      description: 'A match lets the service add the text to its in-memory history.',
    },
  },
})

export default architecture(
  'Notebook',
  [system, documents],
  [
    sequence(
      'Publish an edit',
      steps(
        system,
        system.links.submit,
        substeps(system.links.publish, system.links.showBadge, system.links.logRevision),
      ),
      steps(documents, documents.links.check, documents.links.append),
    ),
    sequence(
      'Handle a stale edit',
      steps(system, system.links.submit, system.links.conflict),
      steps(documents, documents.links.check),
    ),
  ],
)
