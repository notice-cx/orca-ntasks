import type { OrcaWorkerApi } from 'orca/worker'
import { Boards, keepChecking, WaitingCount } from './board'
import { Connection } from './connection'
import { NtasksApi } from './ntasks/api'
import { NtasksError } from './ntasks/errors'
import type { Fetch } from './ntasks/http'
import { NtasksSource } from './ntasks/source'
import type { Answer, StartResult } from './protocol'
import { SignIn } from './sign-in'
import { NotReady, Starter } from './starter'

/** Under the 120 seconds Orca lets a panel wait for one answer. */
const WAIT_MS = 100_000

let stop: () => void = () => undefined

/** Orca is stopping the worker: closes the port an unfinished sign-in listens on. */
export const deactivate = (): void => stop()

export default function activate(orca: OrcaWorkerApi): void {
  const fetch: Fetch = (url, init) => globalThis.fetch(url, init)
  const waiting = new WaitingCount(orca)
  const boards = new Boards((list) => waiting.show(list.tasks.filter((task) => task.state === 'waiting').length))
  const connection = new Connection(orca, fetch, () => {
    // Another person, other Areas or nobody: nothing read before holds.
    source = null
    boards.forget()
    void count()
  })
  const signIn = new SignIn(connection, fetch)
  const starter = new Starter(orca)
  let source: { origin: string; tasks: NtasksSource } | null = null

  async function connected(): Promise<{ origin: string; tasks: NtasksSource }> {
    const session = await connection.session()
    if (session === null) {
      const { state } = await connection.read()
      throw state === 'signed_out'
        ? new NtasksError('signed_out', 'Your sign-in to Ntasks ended.')
        : new NotConnected('Connect to an Ntasks first.')
    }
    if (source?.origin !== session.origin)
      source = { origin: session.origin, tasks: new NtasksSource(new NtasksApi(session, fetch)) }
    return source
  }

  async function answer<T>(work: () => Promise<T>): Promise<Answer<T>> {
    try {
      return { ok: true, value: await work() }
    } catch (error) {
      if (error instanceof NotConnected) return { ok: false, code: 'not_connected', message: error.message }
      if (error instanceof NotReady) return { ok: false, code: 'not_ready', message: error.message }
      if (error instanceof NtasksError) return { ok: false, code: error.code, message: error.message }
      const message = error instanceof Error ? error.message : String(error)
      orca.log(message)
      return { ok: false, code: 'unexpected', message }
    }
  }

  /** Keeps the count when Ntasks cannot be reached, and takes it away when nobody is signed in. */
  async function count(): Promise<void> {
    try {
      if ((await connection.session()) === null) return waiting.show(0)
      await boards.get((await connected()).tasks, false)
    } catch (error) {
      if (!(error instanceof NtasksError)) orca.log(error instanceof Error ? error.message : String(error))
    }
  }

  orca.panels.handle('connection.read', () =>
    answer(async () => {
      if (!orca.host.has('workspace.create')) return { state: 'orca_too_old' as const }
      const { open } = signIn
      return open === null ? connection.read() : { state: 'signing_in' as const, ...open }
    })
  )
  orca.panels.handle('signIn.start', ({ address, change }) =>
    answer(async () => {
      if (!(await connection.canKeepSecrets()))
        return Promise.reject(
          new NtasksError(
            'refused',
            'Orca has no safe place to keep a sign-in on this computer. Turn on its keychain or keyring, then connect again.'
          )
        )
      return { url: await signIn.start(address, change) }
    })
  )
  orca.panels.handle('signIn.wait', () => answer(() => signIn.wait(WAIT_MS)))
  orca.panels.handle('signIn.cancel', () =>
    answer(async () => {
      signIn.cancel()
      return null
    })
  )
  orca.panels.handle('connection.end', () =>
    answer(async () => ({ revoked: await connection.end() }))
  )
  orca.panels.handle('tasks.list', ({ have }) =>
    answer(async () => {
      const { origin, tasks } = await connected()
      const { list, ...read } = await boards.get(tasks, have === null)
      return read.revision === have ? null : { ...list, ...read, sessions: await starter.sessions(tasks, origin, list) }
    })
  )
  orca.panels.handle('tasks.search', ({ words }) =>
    answer(async () => (await connected()).tasks.search(words))
  )
  orca.panels.handle('tasks.get', ({ ref }) =>
    answer(async () => {
      const { origin, tasks } = await connected()
      const [task, started] = await Promise.all([tasks.get(ref), starter.started(origin)])
      const { workspaceId, workspaceName } = started.get(ref.id) ?? {}
      return { task, started: workspaceId && workspaceName ? { workspaceId, workspaceName } : null }
    })
  )
  orca.panels.handle('task.change', ({ ref, change }) =>
    answer(async () => {
      await (await connected()).tasks.change(ref, change)
      return null
    })
  )
  orca.panels.handle('start.options', ({ areaIds }) =>
    answer(async () => {
      const { origin, tasks } = await connected()
      return starter.options(tasks, origin, areaIds)
    })
  )
  orca.panels.handle('start.choose', (choice) =>
    answer(async () => {
      await starter.choose((await connected()).origin, choice)
      return null
    })
  )
  orca.panels.handle('start.run', async ({ agent, sessions }) => {
    const ended: Answer<StartResult>[] = []
    for (const { projectKey, refs } of sessions) {
      // Orca shows the first workspace that is made, and leaves the person there.
      const open = !ended.some(({ ok }) => ok)
      const one = await answer(async () => {
        const { origin, tasks } = await connected()
        return starter.run(tasks, origin, { refs, projectKey, agent, open })
      })
      orca.panels.post('start.ended', { taskIds: refs.map(({ id }) => id), answer: one })
      ended.push(one)
    }
    return ended
  })
  orca.panels.handle('workspace.open', ({ workspaceId }) =>
    answer(async () => {
      await starter.open(workspaceId)
      return null
    })
  )
  const stopChecking = keepChecking(() => void count())
  stop = () => {
    stopChecking()
    signIn.cancel()
  }
}

class NotConnected extends Error {}
