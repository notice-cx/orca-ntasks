/** What the panel shows, and the requests that change it. */
import { atom, derived, plugin, read, set, shell, update, type PanelContext } from 'orca'
import type { Match } from './match'
import type { Resolution } from './ntasks/api'
import type { Change, TaskDetail, TaskItem, TaskRef } from './ntasks/source'
import type { Answer, Board, Connection, FailureCode, StartOptions } from './protocol'

export type Tab = 'ready' | 'waiting' | 'started'

export interface Failure {
  readonly code: FailureCode
  readonly message: string
}

export interface OpenTask {
  readonly ref: TaskRef
  /** From the row that was pressed, until the whole task arrives. */
  readonly title: string
  readonly detail: TaskDetail | null
  readonly started: { readonly workspaceId: string; readonly workspaceName: string } | null
  readonly failure: Failure | null
}

/** What the person fills in to close a task. */
export interface CloseForm {
  readonly resolution: Resolution
  readonly reason: string
  /** Evidence by the criterion it proves. */
  readonly evidence: Readonly<Record<string, string>>
}

const PATIENCE_MS = 120_000
/** An agent claims its task soon after it starts. */
const CLAIM_CHECK_MS = 20_000
const CHECK_MS = 60_000
const RETRY_MS = 3_000
const SEARCH_DELAY_MS = 300
export const PAGE = 5
export const ALL_AREAS = 'all'

/** Null until the worker first answers. */
export const connection = atom<Connection | null>(null)
export const address = atom('')
export const connectFailure = atom<Failure | null>(null)
export const connecting = atom(false)
/** True while the person looks at the connection rather than at tasks. */
export const showConnection = atom(false)
export const notRevoked = atom(false)

export const board = atom<Board | null>(null)
export const boardFailure = atom<Failure | null>(null)
export const refreshing = atom(false)
export const tab = atom<Tab>('tab', 'ready', { persist: 'plugin' })
export const area = atom<string>('area', ALL_AREAS, { persist: 'plugin' })
/** How many rows each Area shows, by tab and Area. */
export const shown = atom<Readonly<Record<string, number>>>({})

export const words = atom('')
export const found = atom<{ words: string; tasks: readonly TaskItem[]; total: number } | null>(null)
export const searchFailure = atom<Failure | null>(null)

export const task = atom<OpenTask | null>(null)
/** The open task, so the panel comes back to it. */
const openRef = atom<TaskRef | null>('open', null, { persist: 'plugin' })
/** The projects, the agents and what is chosen, for every Area asked about so far. */
export const launch = atom<StartOptions | null>(null)
export const launchFailure = atom<Failure | null>(null)
/** True while the person changes the project or the agent. */
export const choosing = atom(false)
/** Tasks an agent is being started on, by id. */
export const starting = atom<ReadonlySet<string>>(new Set())
/** What a start that ended left to say, by task id. */
export const startNotes = atom<Readonly<Record<string, string>>>({})
export const openFailure = atom<string | null>(null)

/** Comments not sent yet, by task id. */
export const drafts = atom<Readonly<Record<string, string>>>({})
export const closeForm = atom<CloseForm | null>(null)
/** The change Ntasks is making to the open task. */
export const changing = atom<Change['kind'] | null>(null)
export const changeFailure = atom<{ readonly kind: Change['kind']; readonly message: string } | null>(null)
/** Where the person asked to change a task with a sign-in that only reads. */
export const askingAccess = atom<'actions' | 'comment' | null>(null)

/** The Area picked, or all of them when it is not one of this Ntasks's. */
export const pickedArea = derived(() => {
  const picked = read(area)
  return read(board)?.areas.some((one) => one.areaId === picked) ? picked : ALL_AREAS
})

async function ask<T>(request: Promise<Answer<T>>): Promise<Answer<T>> {
  try {
    return await request
  } catch (error) {
    const code = (error as { code?: string }).code
    return {
      ok: false,
      code: 'unexpected',
      message:
        code === 'timeout' ? 'Ntasks took too long to answer.' : error instanceof Error ? error.message : String(error)
    }
  }
}

/** A failure that ends the connection shows the connection; any other stays where it happened. */
async function keep(failure: Failure): Promise<Failure> {
  if (failure.code === 'signed_out' || failure.code === 'not_connected') await readConnection()
  return failure
}

export async function readConnection(): Promise<void> {
  const answer = await ask(plugin.request('connection.read', {}))
  if (!answer.ok) {
    set(connectFailure, answer)
    update(connection, (now): Connection => now ?? { state: 'not_connected', address: '' })
    return
  }
  const { value } = answer
  set(connection, value)
  if (value.state === 'orca_too_old') return
  if (read(address) === '') set(address, value.address)
  if (value.state === 'signing_in') void waitForApproval()
}

/** With `change`, asks Ntasks to let Orca change tasks too. */
export async function connect(change: boolean): Promise<void> {
  if (read(connecting)) return
  const now = read(connection)
  if (now?.state === 'signed_out' && now.address !== read(address)) set(openRef, null)
  set(connecting, true)
  set(connectFailure, null)
  set(notRevoked, false)
  const answer = await ask(plugin.request('signIn.start', { address: read(address), change }))
  set(connecting, false)
  if (!answer.ok) return set(connectFailure, answer)
  await readConnection()
}

let waiting = false
async function waitForApproval(): Promise<void> {
  if (waiting) return
  waiting = true
  try {
    for (;;) {
      const answer = await ask(plugin.request('signIn.wait', {}, { timeoutMs: PATIENCE_MS }))
      if (answer.ok && answer.value.state === 'pending') continue
      if (!answer.ok && answer.code === 'unexpected') {
        // The worker, not the sign-in, failed: give it a moment before asking where things stand.
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
      } else if (!answer.ok) set(connectFailure, answer)
      break
    }
  } finally {
    waiting = false
  }
  await readConnection()
  if (read(connection)?.state !== 'connected') return
  // Back to the task the person was on: they may have signed in again only to change it.
  const ref = read(openRef)
  clearTasks()
  set(showConnection, false)
  if (ref !== null) await openTask(ref, '')
  await refresh()
}

/** Needs the press that called it: Orca opens a browser only for the person. */
export function openApproval(): Promise<unknown> {
  const now = read(connection)
  return now?.state === 'signing_in' ? openInBrowser(now.url) : Promise.resolve()
}

export async function cancelSignIn(): Promise<void> {
  await ask(plugin.request('signIn.cancel', {}))
}

export async function disconnect(): Promise<void> {
  const answer = await ask(plugin.request('connection.end', {}))
  if (!answer.ok) return set(connectFailure, answer)
  set(notRevoked, !answer.value.revoked)
  clearTasks()
  set(showConnection, false)
  await readConnection()
}

function clearTasks(): void {
  set(board, null)
  set(boardFailure, null)
  set(shown, {})
  set(words, '')
  set(found, null)
  set(task, null)
  set(openRef, null)
  set(launch, null)
  set(launchFailure, null)
  set(choosing, false)
  clearChanges()
}

function clearChanges(): void {
  set(closeForm, null)
  set(changeFailure, null)
  set(askingAccess, null)
}

export async function refresh(onlyChanges = false): Promise<void> {
  if (read(refreshing) || read(connection)?.state !== 'connected') return
  set(refreshing, true)
  const have = onlyChanges ? (read(board)?.revision ?? null) : null
  const answer = await ask(plugin.request('tasks.list', { have }, { timeoutMs: PATIENCE_MS }))
  set(refreshing, false)
  if (!answer.ok) return set(boardFailure, await keep(answer))
  set(boardFailure, null)
  if (answer.value !== null) set(board, answer.value)
}

let searchTimer: ReturnType<typeof setTimeout> | undefined
export function type(value: string): void {
  set(words, value)
  clearTimeout(searchTimer)
  set(searchFailure, null)
  if (value.trim() === '') return set(found, null)
  searchTimer = setTimeout(() => void search(), SEARCH_DELAY_MS)
}

export async function search(): Promise<void> {
  clearTimeout(searchTimer)
  const sent = read(words).trim()
  if (sent === '') return
  const answer = await ask(plugin.request('tasks.search', { words: sent }))
  // The person typed on while Ntasks looked: the later search answers.
  if (read(words).trim() !== sent) return
  if (answer.ok) set(found, { words: sent, ...answer.value })
  else set(searchFailure, await keep(answer))
}

export async function openTask(ref: TaskRef, title: string): Promise<void> {
  set(launchFailure, null)
  set(choosing, false)
  set(openFailure, null)
  clearChanges()
  set(openRef, ref)
  set(task, { ref, title, detail: null, started: null, failure: null })
  await readTask(ref)
}

export async function readTask(ref: TaskRef): Promise<void> {
  const answer = await ask(plugin.request('tasks.get', { ref }))
  const failure = answer.ok ? null : await keep(answer)
  update(task, (now) => {
    if (now?.ref.id !== ref.id) return now
    return answer.ok
      ? { ...now, title: answer.value.task.title, detail: answer.value.task, started: answer.value.started, failure }
      : { ...now, failure }
  })
  if (!answer.ok || answer.value.started !== null || answer.value.task.state !== 'ready') return
  // The task's own Area: a linked task can be in another than the one it was opened from.
  const { areaId } = answer.value.task.ref
  if (read(launch) === null) set(launchFailure, null)
  if (read(launch)?.areas[areaId]?.projectKey == null) await readLaunch([areaId])
}

/** Makes one change to the open task, then shows the task as Ntasks has it, whatever the answer. */
export async function change(asked: Change): Promise<void> {
  const open = read(task)
  if (open === null || read(changing) !== null) return
  const { ref } = open
  set(changing, asked.kind)
  set(changeFailure, null)
  const answer = await ask(plugin.request('task.change', { ref, change: asked }))
  const here = () => read(task)?.ref.id === ref.id
  if (answer.ok) {
    // Only what was sent: the person may have typed on.
    if (asked.kind === 'comment')
      update(drafts, (now) => ({ ...now, [ref.id]: now[ref.id]?.trim() === asked.text ? '' : (now[ref.id] ?? '') }))
    if (asked.kind === 'close' && here()) set(closeForm, null)
  } else {
    const failure = await keep(answer)
    if (here()) set(changeFailure, { kind: asked.kind, message: failure.message })
  }
  if (here() && read(connection)?.state === 'connected') await readTask(ref)
  set(changing, null)
}

/** Runs `work` when Orca may change tasks, and otherwise shows how to let it. */
export function whenAllowed(at: 'actions' | 'comment', work: () => void): void {
  const now = read(connection)
  if (now?.state === 'connected' && now.canChange) return work()
  set(connectFailure, null)
  set(askingAccess, at)
}

export function closeTask(): void {
  set(task, null)
  set(openRef, null)
  set(launchFailure, null)
  set(choosing, false)
  clearChanges()
  void refresh(true)
}

/** Asks which project each Area's tasks belong to, and keeps what is known of other Areas. */
async function readLaunch(areaIds: readonly string[]): Promise<void> {
  const answer = await ask(plugin.request('start.options', { areaIds }))
  if (!answer.ok) return set(launchFailure, await keep(answer))
  update(launch, (now) => ({ ...answer.value, areas: { ...now?.areas, ...answer.value.areas } }))
}

/** Keeps the project for every task of the Area from now on, not only when one is started. */
export async function chooseProject(areaId: string, projectKey: string): Promise<void> {
  // The choice stays open, so what the person is using does not go away under them.
  set(choosing, true)
  const chosen: Match = { projectKey, why: 'chosen', likely: [] }
  update(launch, (now) => (now === null ? now : { ...now, areas: { ...now.areas, [areaId]: chosen } }))
  await choose({ areaId, projectKey })
}

export async function chooseAgent(agent: string): Promise<void> {
  update(launch, (now) => (now === null ? now : { ...now, agent }))
  await choose({ agent })
}

async function choose(choice: { areaId: string; projectKey: string } | { agent: string }): Promise<void> {
  const answer = await ask(plugin.request('start.choose', choice))
  set(launchFailure, answer.ok ? null : await keep(answer))
}

export async function start(ref: TaskRef): Promise<void> {
  const now = read(launch)
  const projectKey = now?.areas[ref.areaId]?.projectKey ?? null
  if (now === null || projectKey === null || read(starting).has(ref.id)) return
  update(starting, (last) => new Set(last).add(ref.id))
  update(startNotes, ({ [ref.id]: _, ...others }) => others)
  set(launchFailure, null)
  set(choosing, false)
  try {
    await plugin.request('start.run', { ref, projectKey, agent: now.agent }, { timeoutMs: PATIENCE_MS })
    // The `start.ended` post carries the answer, here and when this request gives up first.
  } catch (error) {
    if ((error as { code?: string }).code === 'timeout') return
    const message = error instanceof Error ? error.message : String(error)
    await startEnded(ref.id, { ok: false, code: 'unexpected', message })
  }
}

let claimTimer: ReturnType<typeof setTimeout> | undefined
async function startEnded(
  taskId: string,
  answer: Answer<{ workspaceId: string; workspaceName: string; agentProblem: string | null }>
): Promise<void> {
  update(starting, (now) => new Set([...now].filter((id) => id !== taskId)))
  const open = read(task)
  if (answer.ok) {
    const { agentProblem, ...started } = answer.value
    if (agentProblem !== null) update(startNotes, (now) => ({ ...now, [taskId]: agentProblem }))
    if (open?.ref.id === taskId) {
      set(task, { ...open, started })
      clearTimeout(claimTimer)
      claimTimer = setTimeout(() => {
        if (read(task)?.ref.id === taskId) void readTask(open.ref)
      }, CLAIM_CHECK_MS)
    }
  } else if (open?.ref.id === taskId) {
    const failure = await keep(answer)
    // The project is gone from Orca: another can fit now.
    if (failure.code === 'not_found') await readLaunch([open.ref.areaId])
    set(launchFailure, failure)
    if (failure.code === 'not_ready') {
      // The task read again has no Start button to hold the reason.
      update(startNotes, (now) => ({ ...now, [taskId]: failure.message }))
      await readTask(open.ref)
    }
  }
  await refresh()
}

export async function openWorkspace(workspaceId: string): Promise<void> {
  set(openFailure, null)
  const answer = await ask(plugin.request('workspace.open', { workspaceId }))
  if (!answer.ok) set(openFailure, answer.message)
}

export const openInBrowser = (url: string): Promise<unknown> => shell.openExternal(url)

export function setup(ctx: PanelContext): void {
  // A wait the last run of the panel left open does not count for this one.
  waiting = false
  ctx.subscriptions.push(plugin.on('start.ended', ({ taskId, answer }) => void startEnded(taskId, answer)))
  const timer = setInterval(() => {
    if (!read(ctx.visible)) return
    const open = read(task)
    if (open === null) void refresh(true)
    else if (open.detail !== null && read(changing) === null) void readTask(open.ref)
  }, CHECK_MS)
  ctx.subscriptions.push({ dispose: () => clearInterval(timer) })
  ctx.subscriptions.push({ dispose: () => clearTimeout(searchTimer) })
  ctx.subscriptions.push({ dispose: () => clearTimeout(claimTimer) })
  void readConnection().then(() => {
    const ref = read(openRef)
    if (read(connection)?.state === 'connected' && ref !== null) void openTask(ref, '')
    return refresh()
  })
}
