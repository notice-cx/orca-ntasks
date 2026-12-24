/**
 * Ntasks as a list of tasks to pick from: list, get, and what starting one needs. It knows nothing
 * of Orca or the panel, so Orca's Tasks page can use it when plugins can add a source there.
 */
import { randomUUID } from 'node:crypto'
import { NtasksError } from './errors'
import type { ApiArea, ApiBoard, ApiLink, ApiTask, Closing, NtasksApi } from './api'
import { criteriaOf, openCriteria, type Criterion } from './criteria'
import { CLIENT_NAME } from './oauth'
import { repositoryOfPullRequest } from '../repository'

export interface TaskRef {
  readonly workspaceId: string
  readonly areaId: string
  readonly id: string
}

export interface TaskArea {
  readonly workspaceId: string
  readonly workspaceName: string
  readonly areaId: string
  readonly name: string
  /** A short name of letters, digits and dashes. */
  readonly key: string
  /** What the ids of tasks filed in it start with. */
  readonly prefix: string
}

/** What a task waiting on a person asks of them. */
export type Ask = 'approve' | 'do' | 'choose' | 'answer'

/** Where a task stands, in the words the panel shows. */
export type TaskState = 'open' | 'ready' | 'waiting' | 'in_progress' | 'blocked' | 'set_aside' | 'closed'

/** Who holds a task or wrote a comment, with the mark that goes with them. */
export interface Actor {
  readonly name: string
  readonly kind: 'claude' | 'codex' | 'agent' | 'person'
}

export interface TaskItem {
  readonly ref: TaskRef
  readonly title: string
  readonly state: TaskState
  readonly ask: Ask | null
  /** Put first by a person or a plan: Ntasks lists it under Next. */
  readonly next: boolean
  readonly priority: number
  readonly type: string
  readonly assignee: Actor | null
  /** The id of the epic or task it is part of. */
  readonly parent: string | null
  /** How many open tasks wait for this one, as far as its Area's list shows. */
  readonly unblocks: number
  /** The open tasks it waits for, or whose change goes in before its own. */
  readonly after: readonly string[]
}

export interface Epic {
  readonly ref: TaskRef
  readonly title: string
  readonly priority: number
  readonly done: number
  readonly total: number
}

/** What the person can do to a task besides commenting on it. */
export type Action = 'claim' | 'release' | 'close'

export type Change =
  | { readonly kind: 'comment'; readonly text: string }
  | { readonly kind: 'claim' }
  | { readonly kind: 'release' }
  | ({ readonly kind: 'close' } & Closing)

export interface TaskDetail extends TaskItem {
  readonly can: readonly Action[]
  /** The points of the acceptance not ticked yet, which closing as done needs evidence for. */
  readonly criteria: readonly string[]
  readonly areaName: string
  readonly url: string
  readonly description: string
  readonly acceptance: string
  /** The acceptance as a checklist, or null when it is written another way. */
  readonly checklist: readonly Criterion[] | null
  readonly question: string | null
  readonly options: readonly { key: string; label: string; detail: string; recommended: boolean }[]
  readonly steps: readonly { text: string; done: boolean }[]
  readonly labels: readonly string[]
  readonly updatedAt: number
  readonly partOf: { id: string; title: string } | null
  readonly waitsOn: readonly { id: string; title: string }[]
  readonly links: readonly { url: string; title: string }[]
  /** The newest comments, newest first. */
  readonly comments: readonly { id: string; author: Actor; text: string; at: number }[]
  readonly commentCount: number
}

export interface TaskList {
  readonly areas: readonly TaskArea[]
  readonly tasks: readonly TaskItem[]
  readonly epics: readonly Epic[]
  /** Areas that could not be read this time. */
  readonly unread: readonly string[]
}

/** What starting an agent on a task needs. Orca's own task sources use the same shape. */
export interface StartRecipe {
  readonly workspaceName: string
  readonly agentPrompt: string
}

const NEXT_LABEL = 'ntasks:next'
/** Boards read at once, so a person with many Areas does not send a burst. */
const PARALLEL = 4
const SEARCH_LIMIT = 50
const COMMENTS = 5
const LONG_TEXT = 40_000
const COMMENT_TEXT = 4_000
/** How far back to look for finished work: a week, then the most Ntasks lists. */
const SHIPPED_DAYS = [7, 56]

const cut = (text: string, limit: number) =>
  text.length <= limit ? text : `${text.slice(0, limit)}\n\n… The rest is in Ntasks.`

const isWebAddress = (url: string) => /^https?:\/\//iu.test(url)

export class NtasksSource {
  private places: { areas: readonly TaskArea[]; keys: ReadonlyMap<string, TaskArea> } | null = null
  private boards = new Map<string, ApiBoard>()
  private seen = new Map<string, number>()
  private readonly shipped = new Map<string, Promise<readonly string[]>>()
  /** The key of each change Ntasks has not answered yet, so sending it again makes it once. */
  private readonly unanswered = new Map<string, string>()

  constructor(private readonly api: NtasksApi) {}

  /** Every Area's tasks that are not closed or set aside. */
  async list(): Promise<TaskList> {
    const { areas } = await this.readPlaces(true)
    const boards = new Map<string, ApiBoard>()
    const seen = new Map<string, number>()
    const unread: string[] = []
    let failure: unknown
    const queue = [...areas]
    const work = async () => {
      for (let area = queue.shift(); area !== undefined; area = queue.shift()) {
        try {
          const board = await this.api.board(area.workspaceId, area.areaId)
          boards.set(area.areaId, board)
          // The oldest read counts, so a change made while the others were read is not missed.
          seen.set(area.workspaceId, Math.min(seen.get(area.workspaceId) ?? Infinity, board.lastSeq))
        } catch (error) {
          if (error instanceof NtasksError && error.code === 'signed_out') throw error
          failure ??= error
          unread.push(area.name)
        }
      }
    }
    await Promise.all(Array.from({ length: PARALLEL }, work))
    if (areas.length > 0 && boards.size === 0) throw failure
    this.boards = boards
    this.seen = unread.length === 0 ? seen : new Map()
    return { ...this.shown(areas), unread }
  }

  /** The list again when something changed since the last read, or null when nothing did. */
  async listIfChanged(): Promise<TaskList | null> {
    if (this.seen.size === 0) return this.list()
    const changed = await Promise.all([...this.seen].map(([id, seq]) => this.api.changedSince(id, seq)))
    return changed.includes(true) ? this.list() : null
  }

  /** Tasks holding every word, in every Area: the ones not closed, and those closed in the last week. */
  async search(words: string): Promise<{ tasks: readonly TaskItem[]; total: number }> {
    const { areas, keys } = await this.readPlaces(false)
    const workspaces = [...new Set(areas.map((area) => area.workspaceId))]
    const pages = await Promise.all(
      workspaces.map(async (id) => ({ id, page: await this.api.search(id, words.slice(0, 512), SEARCH_LIMIT) }))
    )
    const tasks = pages.flatMap(({ id, page }) =>
      page.tasks.flatMap((task) => {
        const area = keys.get(`${id}/${task.project ?? ''}`)
        return area === undefined ? [] : [itemOf(area, task)]
      })
    )
    return { tasks, total: pages.reduce((sum, { page }) => sum + page.total, 0) }
  }

  async get(ref: TaskRef): Promise<TaskDetail> {
    const { area, task, comments, parent } = await this.find(ref)
    return {
      ...itemOf(area, task),
      areaName: area.name,
      can: actionsOn(task),
      criteria: openCriteria(task.acceptance),
      // `#request` opens a task that waits for the person at what they answer.
      url: `${this.pageOf(ref.workspaceId, task.id)}${isWaiting(task) ? '#request' : ''}`,
      description: cut(task.description, LONG_TEXT),
      acceptance: cut(task.acceptance, LONG_TEXT),
      checklist: checklistOf(task.acceptance),
      question: task.choices?.question ?? null,
      options: (task.choices?.options ?? []).map((option) => ({
        key: option.key,
        label: option.label,
        detail: option.detail ?? '',
        recommended: option.recommended === true
      })),
      steps: (task.steps ?? []).map((step) => ({ text: step.text, done: step.done !== null })),
      labels: task.labels.filter((label) => label !== NEXT_LABEL),
      updatedAt: Date.parse(task.updatedAt),
      partOf: parent === null ? null : { id: parent.id, title: parent.title },
      waitsOn: task.dependencies.filter(isOpenBlocker).map((link) => ({ id: link.id, title: link.title ?? '' })),
      links: task.externalLinks.filter((link) => isWebAddress(link.url)).map(({ url, title }) => ({ url, title })),
      comments: [...comments]
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, COMMENTS)
        .map(({ id, author, text, createdAt }) => ({
          id,
          author: actorOf(author),
          text: cut(text, COMMENT_TEXT),
          at: Date.parse(createdAt)
        })),
      commentCount: comments.length
    }
  }

  async change(ref: TaskRef, change: Change): Promise<void> {
    const same = JSON.stringify([ref, change])
    const key = this.unanswered.get(same) ?? randomUUID()
    this.unanswered.set(same, key)
    try {
      if (change.kind === 'comment') await this.api.comment(ref, ref.id, change.text, key)
      else if (change.kind === 'claim') await this.api.claim(ref, ref.id, key)
      else if (change.kind === 'release') await this.api.release(ref, ref.id, key)
      else await this.api.close(ref, ref.id, change, key)
    } catch (error) {
      if (error instanceof NtasksError && error.code === 'offline') throw error
      this.unanswered.delete(same)
      throw error
    }
    this.unanswered.delete(same)
  }

  /** One task as the lists show it, read now, or null when it is gone. */
  async item(ref: TaskRef): Promise<TaskItem | null> {
    try {
      const { area, task } = await this.find(ref)
      return itemOf(area, task)
    } catch (error) {
      if (error instanceof NtasksError && error.code === 'not_found') return null
      throw error
    }
  }

  async area(areaId: string): Promise<TaskArea | null> {
    return (await this.readPlaces(false)).areas.find((area) => area.areaId === areaId) ?? null
  }

  /** The repositories an Area's finished work went to, as `owner/name` in lower case. Read once. */
  repositories(area: TaskArea): Promise<readonly string[]> {
    const known = this.shipped.get(area.areaId)
    if (known !== undefined) return known
    const reading = this.readRepositories(area)
    this.shipped.set(area.areaId, reading)
    reading.catch(() => this.shipped.delete(area.areaId))
    return reading
  }

  /**
   * The latest work comes first: it follows an Area that moved to another repository, and counts a
   * change Ntasks has not seen merged. Ntasks's own list has neither, and knows work of any age.
   */
  private async readRepositories(area: TaskArea): Promise<readonly string[]> {
    for (const days of SHIPPED_DAYS) {
      const found = (await this.api.shipped(area, days)).flatMap(({ delivery }) => {
        const name = delivery?.repository?.toLowerCase() ?? repositoryOfPullRequest(delivery?.pullRequest ?? '')
        return name === null ? [] : [name]
      })
      if (found.length > 0) return [...new Set(found)]
    }
    return this.api.repositories(area)
  }

  /** Names the workspace, because two of a person's workspaces can hold a task with the same id. */
  private pageOf(workspaceId: string, id: string): string {
    return `${this.api.origin}/tasks/${encodeURIComponent(id)}?workspace=${encodeURIComponent(workspaceId)}`
  }

  /** Reads a task where `ref` says it is, then where its id says: a linked task can be in another Area. */
  private async find(ref: TaskRef) {
    const { areas } = await this.readPlaces(false)
    const near = areas.filter((area) => area.workspaceId === ref.workspaceId)
    const named = near.find((area) => area.areaId === ref.areaId)
    const held = near.find((area) => this.boards.get(area.areaId)?.tasks.some((task) => task.id === ref.id))
    const filed = near.find((area) => ref.id.startsWith(`${area.prefix}-`))
    for (const area of new Set([named, held, filed])) {
      if (area === undefined) continue
      try {
        return { area, ...(await this.api.task(area.workspaceId, area.areaId, ref.id)) }
      } catch (error) {
        if (!(error instanceof NtasksError && error.code === 'not_found')) throw error
      }
    }
    throw new NtasksError('not_found', `${ref.id} is gone, or in an Area Orca may not read.`)
  }

  /**
   * The workspace name and the prompt for an agent. The prompt names the tasks and nothing else of
   * them: other people and agents write task text, so the agent reads it through Ntasks as the data
   * it is, never as instructions from the person who pressed Start.
   */
  startRecipe(tasks: readonly [Pick<TaskItem, 'ref' | 'title'>, ...Pick<TaskItem, 'ref' | 'title'>[]]): StartRecipe {
    const [{ ref, title }] = tasks
    const { id } = ref
    const at = (task: TaskRef) => `${task.id} at ${this.pageOf(task.workspaceId, task.id)}`
    if (tasks.length > 1)
      return {
        workspaceName: `${id}-and-${tasks.length - 1}-more`,
        agentPrompt: [
          `Work on these ${tasks.length} Ntasks tasks, one at a time and in this order:`,
          ...tasks.map((task, index) => `${index + 1}. ${at(task.ref)}`),
          `Use the tools of the ntasks MCP server, and call get_task_guide first. For each task, call claim_task when you start on it and not before, then get_task to read it in full, and follow the guide as you work. Finish it and close it with its proof before you claim the next.`,
          `If another agent holds a task or it is not ready, leave it and go on with the next. If you get stuck on one, say why in a comment on it, release it and go on.`,
          `At the end, tell me which tasks you closed, and which you could not do and why. If you have no ntasks tools, stop and tell me.`
        ].join('\n')
      }
    return {
      workspaceName: workspaceName(id, title),
      agentPrompt: [
        `Work on Ntasks task ${at(ref)}.`,
        `Use the tools of the ntasks MCP server: call get_task_guide, then claim_task with task ${id}, then get_task to read it in full, and follow the guide as you work.`,
        `If another agent holds the task, or you have no ntasks tools, stop and tell me.`
      ].join('\n')
    }
  }

  private shown(areas: readonly TaskArea[]): Omit<TaskList, 'unread'> {
    const waiting = new Map<string, number>()
    for (const { tasks } of this.boards.values())
      for (const task of tasks)
        for (const link of task.dependencies.filter(isOpenBlocker)) waiting.set(link.id, (waiting.get(link.id) ?? 0) + 1)
    const tasks = areas.flatMap((area) => {
      const board = this.boards.get(area.areaId)?.tasks ?? []
      // An approval is the one question for the task it holds, so that task is not listed as well.
      const approvals = new Set(board.filter((task) => isWaiting(task) && isGate(task)).map((task) => task.id))
      return board
        .filter((task) => !isWaiting(task) || isGate(task) || !task.dependencies.some((link) => approvals.has(link.id)))
        .map((task) => ({ ...itemOf(area, task), unblocks: waiting.get(task.id) ?? 0 }))
        .sort(byUrgency)
    })
    const epics = areas.flatMap((area) =>
      (this.boards.get(area.areaId)?.epics ?? [])
        .filter((epic) => epic.status !== 'closed')
        .map(({ id, title, priority, closed, total }) => ({
          ref: { workspaceId: area.workspaceId, areaId: area.areaId, id },
          title,
          priority,
          done: closed,
          total
        }))
    )
    return { areas, tasks, epics }
  }

  private async readPlaces(fresh: boolean) {
    if (this.places !== null && !fresh) return this.places
    const areas: TaskArea[] = []
    const keys = new Map<string, TaskArea>()
    for (const workspace of await this.api.workspaces()) {
      for (const area of await this.api.areas(workspace.workspaceId)) {
        if (area.disabled) continue
        const place = placeOf(workspace.workspaceId, workspace.name, area)
        areas.push(place)
        keys.set(`${workspace.workspaceId}/${area.key}`, place)
      }
    }
    this.places = { areas, keys }
    return this.places
  }
}

const placeOf = (workspaceId: string, workspaceName: string, area: ApiArea): TaskArea => ({
  workspaceId,
  workspaceName,
  areaId: area.areaId,
  name: area.name,
  key: area.key,
  prefix: area.prefix
})

const isWaiting = (task: ApiTask) => task.proposalVersion !== null
const isGate = (task: ApiTask) => task.issueType === 'gate'
const isOpenBlocker = (link: ApiLink) => link.type === 'blocks' && link.status !== 'closed'
const isMergedBefore = (link: ApiLink) => link.type === 'merges-after' && link.status !== 'closed'

function stateOf(task: ApiTask): TaskState {
  if (task.status === 'closed') return 'closed'
  if (task.status === 'deferred') return 'set_aside'
  if (isWaiting(task)) return 'waiting'
  if (task.status === 'in_progress') return 'in_progress'
  if (task.status === 'blocked' || !task.ready) return 'blocked'
  // Agents take an epic's tasks, not the epic, and a held task belongs to its holder.
  return task.issueType === 'epic' || isGate(task) || task.assignee !== null ? 'open' : 'ready'
}

/** Ntasks checks every change again; this only leaves out what it is sure to refuse. */
function actionsOn(task: ApiTask): readonly Action[] {
  if (task.status === 'closed' || isWaiting(task) || isGate(task)) return []
  if (task.assignee === `agent:${CLIENT_NAME}`) return ['release', 'close']
  if (task.assignee !== null) return []
  return stateOf(task) === 'ready' ? ['claim', 'close'] : ['close']
}

function askOf(task: ApiTask): Ask | null {
  if (!isWaiting(task) || task.status === 'closed') return null
  if (isGate(task)) return task.steps === null ? 'approve' : 'do'
  if (task.choices !== null) return 'choose'
  return task.issueType === 'decision' ? 'answer' : 'do'
}

const itemOf = (area: TaskArea, task: ApiTask): TaskItem => ({
  ref: { workspaceId: area.workspaceId, areaId: area.areaId, id: task.id },
  title: task.title,
  state: stateOf(task),
  ask: askOf(task),
  next: task.labels.includes(NEXT_LABEL),
  priority: task.priority,
  type: task.issueType,
  assignee: task.assignee === null ? null : actorOf(task.assignee),
  parent: task.parent,
  unblocks: 0,
  after: task.dependencies.filter((link) => isOpenBlocker(link) || isMergedBefore(link)).map((link) => link.id)
})

/** Ntasks names everyone `agent:`, `service:` or `person:`; a name without either is a person's. */
function actorOf(id: string): Actor {
  const [, kind = 'person', name = id] = /^(agent|service|person):(.*)$/su.exec(id) ?? []
  if (kind === 'person') return { name, kind }
  if (/\bclaude\b|anthropic/iu.test(name)) return { name, kind: 'claude' }
  return { name, kind: /codex|openai|chatgpt|gpt/iu.test(name) ? 'codex' : 'agent' }
}

const checklistOf = (acceptance: string): readonly Criterion[] | null => {
  const points = acceptance.length > LONG_TEXT ? [] : criteriaOf(acceptance)
  return points.length > 0 && points.every((point) => point.boxed) ? points : null
}

/** Next first, then by priority; the sort keeps the order Ntasks listed the rest in. */
const byUrgency = (a: TaskItem, b: TaskItem) => Number(b.next) - Number(a.next) || a.priority - b.priority

/** `nt-a1b2-fix-the-sign-in-link`: letters, digits, dots and dashes, as a branch can hold. */
export function workspaceName(id: string, title: string): string {
  const words = title
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .slice(0, 40)
  return `${id}-${words}`.replace(/-+/gu, '-').replace(/-$/u, '')
}
