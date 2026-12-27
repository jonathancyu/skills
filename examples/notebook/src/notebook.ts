// A small, in-memory example. The architecture map cites this file directly.
export type Edit = { baseRevision: number; text: string }

export class Editor {
  constructor(private readonly documents: DocumentService) {}

  submit(edit: Edit) {
    this.documents.save(edit)
  }
}

export class DocumentService {
  private revisions: string[] = []

  constructor(
    private readonly feed: ChangeFeed,
    private readonly conflicts: ConflictBanner,
  ) {}

  save(edit: Edit) {
    if (!this.isCurrent(edit)) {
      this.conflicts.show(edit.text)
      return
    }
    const revision = this.append(edit.text)
    this.feed.publish(revision)
  }

  private isCurrent(edit: Edit) {
    return edit.baseRevision === this.revisions.length
  }

  private append(text: string) {
    return this.revisions.push(text)
  }
}

export class ChangeFeed {
  private readonly subscribers = new Set<(revision: number) => void>()

  subscribe(listener: (revision: number) => void) {
    this.subscribers.add(listener)
    return () => this.subscribers.delete(listener)
  }

  publish(revision: number) {
    for (const listener of this.subscribers) listener(revision)
  }
}

export class ConflictBanner {
  draft: string | undefined
  show(text: string) {
    this.draft = text
  }
}

export function createNotebook() {
  const feed = new ChangeFeed()
  const conflicts = new ConflictBanner()
  const badge = { revision: 0 }
  const history: number[] = []
  feed.subscribe((revision) => {
    badge.revision = revision
  })
  feed.subscribe((revision) => history.push(revision))

  return { editor: new Editor(new DocumentService(feed, conflicts)), conflicts, badge, history }
}
