/** What the panel shows, and the requests that change it. */
import { atom, derived, plugin, read, set, shell, update, type PanelContext } from 'orca'
import type { Match } from './match'
import type { Resolution } from './ntasks/api'
import type { Change, TaskDetail, TaskItem, TaskRef } from './ntasks/source'
import type { Answer, Board, Connection, FailureCode, StartOptions, StartResult } from './protocol'
import { MOST_TASKS } from './session'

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

/** How starting one session ended. */
export interface Outcome {
  readonly projectKey: string
  readonly taskIds: readonly string[]
  readonly answer: Answer<StartResult>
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
/** The ready tasks picked for one agent. */
export const selected = atom<readonly TaskRef[]>('selected', [], { persist: 'plugin' })
/** Why the selection is not what the person last made it. */
export const selectionNote = atom<string | null>(null)
/** How the sessions started from the selection ended, until the person puts it away. */
export const outcomes = atom<readonly Outcome[]>([])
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
  clearSelection()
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
  if (answer.value === null) return
  set(board, answer.value)
  keepReady(answer.value)
}

/** The ready tasks one can still start: not the ones an agent was started on from here. */
export function startable(now: Board): TaskItem[] {
  const started = new Set(now.sessions.flatMap(({ tasks }) => tasks.map(({ ref }) => ref.id)))
  return now.tasks.filter(({ state, ref }) => state === 'ready' && !started.has(ref.id))
}

/** Drops selected tasks that cannot be started any more. An Area that was not read this time says nothing. */
function keepReady(now: Board): void {
  const before = read(selected)
  if (before.length === 0) return
  const ready = new Set(startable(now).map(({ ref }) => ref.id))
  const unread = new Set(now.areas.filter(({ name }) => now.unread.includes(name)).map(({ areaId }) => areaId))
  const kept = before.filter(({ id, areaId }) => ready.has(id) || unread.has(areaId) || read(starting).has(id))
  const gone = before.filter((ref) => !kept.includes(ref)).map(({ id }) => id)
  if (gone.length > 0) {
    set(selected, kept)
    set(selectionNote, `${gone.join(', ')} ${gone.length === 1 ? 'is' : 'are'} no longer ready, so not selected.`)
  }
  void readSelectionLaunch()
}

/** Selects the tasks, or takes them out when every one is selected. */
export function toggle(refs: readonly TaskRef[]): void {
  const ids = new Set(refs.map(({ id }) => id))
  const before = read(selected)
  const others = before.filter(({ id }) => !ids.has(id))
  set(selectionNote, null)
  if (before.length - others.length === ids.size) return set(selected, others)
  const added = refs.filter(({ id }) => !before.some((ref) => ref.id === id))
  const room = MOST_TASKS - before.length
  set(selected, [...before, ...added.slice(0, room)])
  if (added.length > room) set(selectionNote, `Select up to ${MOST_TASKS} tasks at a time.`)
  void readSelectionLaunch()
}

export function clearSelection(): void {
  set(selected, [])
  set(selectionNote, null)
  set(outcomes, [])
  set(choosing, false)
}

/** Finds the project of each Area with a selected task, once. */
async function readSelectionLaunch(): Promise<void> {
  const known = read(launch)?.areas ?? {}
  const areaIds = [...new Set(read(selected).map(({ areaId }) => areaId))].filter((id) => known[id] === undefined)
  if (areaIds.length === 0) return
  set(launchFailure, null)
  await readLaunch(areaIds)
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

/** Starts the agent on one task, in the project of its Area. */
export async function start(ref: TaskRef): Promise<void> {
  const projectKey = read(launch)?.areas[ref.areaId]?.projectKey ?? null
  if (projectKey !== null) await run([{ projectKey, refs: [ref] }])
}

/** Starts one agent in each project, on the selected tasks that belong there. */
export async function startSelected(sessions: readonly RunSession[]): Promise<void> {
  set(outcomes, [])
  set(selectionNote, null)
  await run(sessions)
  if (read(task) === null && read(selected).length === 0) set(tab, 'started')
}

interface RunSession {
  readonly projectKey: string
  readonly refs: readonly TaskRef[]
}

async function run(sessions: readonly RunSession[]): Promise<void> {
  const agent = read(launch)?.agent
  const ids = sessions.flatMap(({ refs }) => refs.map(({ id }) => id))
  if (agent === undefined || ids.some((id) => read(starting).has(id))) return
  update(starting, (now) => new Set([...now, ...ids]))
  update(startNotes, (now) => Object.fromEntries(Object.entries(now).filter(([id]) => !ids.includes(id))))
  set(launchFailure, null)
  set(choosing, false)
  try {
    await plugin.request('start.run', { agent, sessions }, { timeoutMs: PATIENCE_MS })
    // The `start.ended` posts carry the answers, here and when this request gives up first.
  } catch (error) {
    if ((error as { code?: string }).code === 'timeout') return
    const message = error instanceof Error ? error.message : String(error)
    for (const { refs } of sessions)
      if (refs.some(({ id }) => read(starting).has(id)))
        await startEnded(
          refs.map(({ id }) => id),
          { ok: false, code: 'unexpected', message }
        )
  }
}

let claimTimer: ReturnType<typeof setTimeout> | undefined
async function startEnded(taskIds: readonly string[], answer: Answer<StartResult>): Promise<void> {
  update(starting, (now) => new Set([...now].filter((id) => !taskIds.includes(id))))
  const open = read(task)
  const here = open !== null && taskIds.includes(open.ref.id)
  const chosen = read(selected).filter(({ id }) => taskIds.includes(id))
  if (chosen.length > 0) {
    const projectKey = read(launch)?.areas[chosen[0]?.areaId ?? '']?.projectKey ?? ''
    update(outcomes, (now) => [...now, { projectKey, taskIds, answer }])
  }
  if (answer.ok) {
    const { agentProblem, taskIds: given, workspaceId, workspaceName } = answer.value
    // The ones it left out cannot be started either, and the outcome says why.
    update(selected, (now) => now.filter(({ id }) => !taskIds.includes(id)))
    if (agentProblem !== null)
      update(startNotes, (now) => ({ ...now, ...Object.fromEntries(given.map((id) => [id, agentProblem])) }))
    if (here && given.includes(open.ref.id)) {
      set(task, { ...open, started: { workspaceId, workspaceName } })
      clearTimeout(claimTimer)
      claimTimer = setTimeout(() => {
        if (read(task)?.ref.id === open.ref.id) void readTask(open.ref)
      }, CLAIM_CHECK_MS)
    }
  } else if (here) {
    const failure = await keep(answer)
    // The project is gone from Orca: another can fit now.
    if (failure.code === 'not_found') await readLaunch([open.ref.areaId])
    set(launchFailure, failure)
    if (failure.code === 'not_ready') {
      // The task read again has no Start button to hold the reason.
      update(startNotes, (now) => ({ ...now, [open.ref.id]: failure.message }))
      await readTask(open.ref)
    }
  } else if (answer.code === 'not_found') await readLaunch([...new Set(chosen.map(({ areaId }) => areaId))])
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
  ctx.subscriptions.push(plugin.on('start.ended', ({ taskIds, answer }) => void startEnded(taskIds, answer)))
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
