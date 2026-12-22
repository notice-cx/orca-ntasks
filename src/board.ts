/** The list of tasks the panel and the status bar share, and the count in the status bar. */
import type { OrcaWorkerApi } from 'orca/worker'
import type { NtasksSource, TaskList } from './ntasks/source'

/**
 * One request to each workspace when nothing changed, so a day of checks takes 288 requests for
 * each: Ntasks's free plan allows 100,000.
 */
const CHECK_MS = 5 * 60_000
const ITEM = 'waiting'

export interface Read {
  readonly list: TaskList
  readonly readAt: number
  /** Goes up each time the list was read again, so a panel can tell whether it has this one. */
  readonly revision: number
}

export class Boards {
  private last: Read | null = null
  /** Starts at the time, so no revision of an earlier run of the worker comes back. */
  private revision = Date.now()
  /** Goes up when someone signs in or out: a list read before that is not kept. */
  private signIns = 0
  private turn: Promise<unknown> = Promise.resolve()

  constructor(private readonly read: (list: TaskList) => void) {}

  /**
   * One read at a time. The panel and the status bar both ask what changed, and a change is
   * reported once, so whoever asks second gets the list the first one read.
   */
  get(tasks: NtasksSource, fresh: boolean): Promise<Read> {
    const reading = this.turn.then(async () => {
      const { last: before, signIns } = this
      const list = fresh || before === null ? await tasks.list() : await tasks.listIfChanged()
      if (list === null && before !== null) return before
      const now = { list: list as TaskList, readAt: Date.now(), revision: ++this.revision }
      if (this.signIns !== signIns) return now
      this.last = now
      this.read(now.list)
      return now
    })
    this.turn = reading.catch(() => undefined)
    return reading
  }

  forget(): void {
    this.last = null
    this.signIns += 1
  }
}

/** The status bar item: how many tasks wait for the person, and hidden at none. */
export class WaitingCount {
  private shown: number | null = null

  constructor(private readonly orca: Pick<OrcaWorkerApi, 'host' | 'log'>) {}

  show(count: number): void {
    if (count === this.shown) return
    this.shown = count
    const some = `${count} ${count === 1 ? 'task waits' : 'tasks wait'} for you in Ntasks.`
    this.orca.host
      .call(
        'statusBar.update',
        count === 0
          ? { id: ITEM, visible: false }
          : { id: ITEM, visible: true, text: `${count} for you`, tooltip: `${some} Open Ntasks in the right sidebar.` }
      )
      .catch((error: unknown) => {
        // The next read tries again.
        this.shown = null
        this.orca.log(`The status bar was not updated: ${error instanceof Error ? error.message : String(error)}`)
      })
  }
}

/** Runs `check` now and every few minutes, until the returned function is called. */
export function keepChecking(check: () => void): () => void {
  check()
  const timer = setInterval(check, CHECK_MS)
  return () => clearInterval(timer)
}
