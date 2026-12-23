/** Creates a workspace for a task and starts an agent in it. */
import type { OrcaWorkerApi } from 'orca/worker'
import { matchProject, type Match, type Project } from './match'
import { NtasksError } from './ntasks/errors'
import type { Actor, NtasksSource, TaskItem, TaskList, TaskRef } from './ntasks/source'
import { launch, type NewAgent } from './orca-command'
import type { StartedSession, StartOptions, StartResult } from './protocol'
import { remotesAt } from './repository'
import { inOrder, MOST_TASKS } from './session'

const CHOICES = 'choices'
const LINKS = 'started'

/** The agents Orca can start, by the ids it takes. */
const AGENTS = [
  { id: 'claude', name: 'Claude Code' },
  { id: 'codex', name: 'Codex' },
  { id: 'gemini', name: 'Gemini CLI' },
  { id: 'opencode', name: 'OpenCode' },
  { id: 'cursor', name: 'Cursor' },
  { id: 'copilot', name: 'GitHub Copilot' },
  { id: 'amp', name: 'Amp' },
  { id: 'droid', name: 'Droid' },
  { id: 'grok', name: 'Grok' },
  { id: 'kimi', name: 'Kimi' },
  { id: 'pi', name: 'Pi' },
  { id: 'qwen-code', name: 'Qwen Code' }
] as const

interface Choices {
  readonly agent?: string
  /** The project last chosen for each Area. */
  readonly projects?: Record<string, string>
}

type Choice = { readonly areaId: string; readonly projectKey: string } | { readonly agent: string }

interface OrcaProject {
  readonly key: string
  readonly id: string
  readonly hostId: string | null
  readonly name: string
  /** With where it is, when another project has the same name. */
  readonly label: string
  readonly path: string
  /** Whether Orca's command can name it: it takes the id alone, which a copy on another computer can share. */
  readonly byCommand: boolean
}

interface Link {
  readonly workspaceId: string
  readonly areaId: string
  readonly agent?: string
}

export class NotReady extends Error {}
/** Orca may have started the agent, and did not say. */
class Unconfirmed extends Error {}

const agentName = (id: string) => AGENTS.find((agent) => agent.id === id)?.name ?? id
const actor = (id: string | null): Actor | null =>
  id === null ? null : { name: agentName(id), kind: id === 'claude' || id === 'codex' ? id : 'agent' }
const areaKey = (origin: string, areaId: string) => `${origin} ${areaId}`
const taskKey = (origin: string, taskId: string) => `${origin} ${taskId}`
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const isHere = (hostId: string | null) => hostId === null || hostId === 'local'

/** Why a task cannot be started, for the states other than ready. */
const WHY_NOT: Record<Exclude<TaskItem['state'], 'ready'>, string> = {
  open: 'This task is not one to start now',
  waiting: 'This task waits for a person now',
  in_progress: 'Someone is working on this task now',
  blocked: 'This task is not ready to start any more',
  set_aside: 'This task was set aside',
  closed: 'This task is closed now'
}

/** Sessions with nothing left on the lists that are still shown: what was done last. */
const FINISHED = 5

interface StartInput {
  readonly refs: readonly TaskRef[]
  readonly projectKey: string
  readonly agent: string
  /** Shows the workspace in Orca once it is made. */
  readonly open: boolean
}

interface Place {
  readonly workspaceId: string
  readonly workspaceName: string
  readonly areaId: string
  readonly agent: string | null
}

export class Starter {
  private turn: Promise<unknown> = Promise.resolve()
  private writing: Promise<unknown> = Promise.resolve()
  /** Started tasks that are closed, by task key, so each is read once. */
  private readonly closed = new Map<string, TaskItem>()

  constructor(private readonly orca: Pick<OrcaWorkerApi, 'host' | 'storage' | 'log'>) {}

  /** The projects and agents to choose from, and the project each Area's tasks belong to. */
  async options(source: NtasksSource, origin: string, areaIds: readonly string[]): Promise<StartOptions> {
    const [projects, choices] = await Promise.all([this.projects(), this.choices()])
    const chosen = (areaId: string) => {
      const last = choices.projects?.[areaKey(origin, areaId)]
      return projects.some(({ key }) => key === last) ? (last ?? null) : null
    }
    // Only an Area with no project yet needs a look at the projects' repositories.
    const known = areaIds.every((areaId) => chosen(areaId) !== null) ? [] : await Promise.all(projects.map(withRemotes))
    const areas: Record<string, Match> = {}
    for (const areaId of new Set(areaIds)) {
      const last = chosen(areaId)
      areas[areaId] =
        last !== null ? { projectKey: last, why: 'chosen', likely: [] } : await match(source, areaId, known)
    }
    return {
      projects: projects.map(({ key, label }) => ({ key, name: label })),
      areas,
      agents: AGENTS,
      agent: AGENTS.some((agent) => agent.id === choices.agent) ? (choices.agent ?? 'claude') : 'claude'
    }
  }

  choose(origin: string, choice: Choice): Promise<void> {
    return this.save((now) =>
      'agent' in choice
        ? { ...now, agent: choice.agent }
        : { ...now, projects: { ...now.projects, [areaKey(origin, choice.areaId)]: choice.projectKey } }
    )
  }

  /** The workspaces this Orca started tasks in that still exist, by task id, the oldest first. */
  async started(origin: string): Promise<ReadonlyMap<string, Place>> {
    const links = await this.links()
    const found = new Map<string, Place>()
    if (!Object.keys(links).some((key) => key.startsWith(`${origin} `))) return found
    const { workspaces, truncated } = await this.orca.host.call('workspace.list')
    const names = new Map(workspaces.map((workspace) => [workspace.id, workspace.name]))
    for (const [key, { workspaceId, areaId, agent }] of Object.entries(links)) {
      const name = names.get(workspaceId)
      if (name === undefined && !truncated) continue
      if (!key.startsWith(`${origin} `)) continue
      found.set(key.slice(origin.length + 1), {
        workspaceId,
        workspaceName: name ?? 'Workspace',
        areaId,
        agent: agent ?? null
      })
    }
    return found
  }

  /**
   * The started tasks by the agent they were given to. A task started alone goes once it is closed.
   * Tasks started together stay, closed ones too, so it shows how many are done.
   */
  async sessions(source: NtasksSource, origin: string, list: TaskList): Promise<StartedSession[]> {
    const listed = new Map(list.tasks.map((task) => [task.ref.id, task]))
    const workspaceOf = new Map(list.areas.map((area) => [area.areaId, area.workspaceId]))
    const groups = new Map<string, { place: Place; refs: TaskRef[] }>()
    for (const [id, place] of await this.started(origin)) {
      const workspaceId = workspaceOf.get(place.areaId)
      if (workspaceId === undefined) continue
      const group = groups.get(place.workspaceId) ?? { place, refs: [] }
      group.refs.push({ workspaceId, areaId: place.areaId, id })
      groups.set(place.workspaceId, group)
    }
    let finished = 0
    const shown = [...groups.values()].reverse().filter(({ refs }) => {
      if (refs.some(({ id }) => listed.has(id))) return true
      return refs.length > 1 && ++finished <= FINISHED
    })
    const sessions = await Promise.all(
      shown.map(async ({ place: { workspaceId, workspaceName, agent }, refs }) => {
        const tasks = await Promise.all(refs.map((ref) => listed.get(ref.id) ?? this.unlisted(source, origin, ref)))
        return { workspaceId, workspaceName, agent: actor(agent), tasks: tasks.filter((task) => task !== null) }
      })
    )
    return sessions.filter(({ tasks }) => tasks.length > 0)
  }

  /** A started task the lists leave out. Null when it cannot be read: the rest is still worth showing. */
  private async unlisted(source: NtasksSource, origin: string, ref: TaskRef): Promise<TaskItem | null> {
    const key = taskKey(origin, ref.id)
    const known = this.closed.get(key)
    if (known !== undefined) return known
    const task = await source.item(ref).catch((error: unknown) => {
      if (error instanceof NtasksError && error.code !== 'signed_out') return null
      throw error
    })
    if (task?.state === 'closed') this.closed.set(key, task)
    return task
  }

  /** One start at a time. A second press then finds the tasks started, and answers their workspace. */
  run(source: NtasksSource, origin: string, input: StartInput): Promise<StartResult> {
    const start = this.turn.then(() => this.start(source, origin, input))
    this.turn = start.catch(() => undefined)
    return start
  }

  private async start(source: NtasksSource, origin: string, input: StartInput): Promise<StartResult> {
    const { refs, projectKey, agent } = input
    if (refs.length === 0 || refs.length > MOST_TASKS)
      throw new NtasksError('refused', `Choose 1 to ${MOST_TASKS} tasks for one agent.`)
    const started = await this.started(origin)
    const before = started.get(refs[0]?.id ?? '')
    if (before !== undefined && refs.every(({ id }) => started.get(id)?.workspaceId === before.workspaceId)) {
      const { workspaceId, workspaceName } = before
      return { workspaceId, workspaceName, taskIds: refs.map(({ id }) => id), skipped: [], agentProblem: null }
    }
    if (!AGENTS.some((one) => one.id === agent)) throw new NtasksError('refused', 'Choose an agent.')
    const project = (await this.projects()).find((one) => one.key === projectKey)
    if (project === undefined) throw new NtasksError('not_found', 'That project is no longer in Orca. Choose another.')
    const { ready, skipped } = await readyNow(source, refs, started)
    const [first, ...others] = inOrder(ready)
    if (first === undefined)
      throw new NotReady(
        skipped.length === 1
          ? `${skipped[0]?.why}, so no agent was started.`
          : `None of these tasks can start now. ${skipped.map(({ id, why }) => `${id}: ${why}.`).join(' ')}`
      )
    const tasks = [first, ...others] as const
    for (const areaId of new Set(tasks.map(({ ref }) => ref.areaId))) await this.choose(origin, { areaId, projectKey })
    await this.choose(origin, { agent })
    const { workspaceName, agentPrompt } = source.startRecipe([first, ...others])
    const result = { taskIds: tasks.map(({ ref }) => ref.id), skipped, workspaceName }
    const known = new Set((await this.orca.host.call('workspace.list')).workspaces.map((one) => one.id))
    try {
      const wanted = { projectId: project.id, name: workspaceName, agent, prompt: agentPrompt, open: input.open }
      const workspaceId = await this.create(project, wanted)
      await this.link(origin, tasks, workspaceId, agent)
      return { ...result, workspaceId, agentProblem: null }
    } catch (error) {
      const made = await this.madeBefore(error, known, project.id, workspaceName)
      const [none, half] =
        error instanceof Unconfirmed
          ? ['did not confirm that it created a workspace', `did not confirm that ${agentName(agent)} started in it`]
          : ['did not create a workspace', `could not start ${agentName(agent)} in it`]
      const why = messageOf(error) === '' ? '.' : `: ${messageOf(error)}`
      if (made === null) throw new NtasksError('refused', `Orca ${none}${why}`)
      await this.link(origin, tasks, made, agent)
      return { ...result, workspaceId: made, agentProblem: `The workspace is there, but Orca ${half}${why}` }
    }
  }

  /** Creates a workspace with the agent in it, and answers its id. */
  private async create({ hostId, byCommand }: OrcaProject, wanted: NewAgent): Promise<string> {
    if (byCommand) {
      const answer = await launch(wanted)
      if (answer.kind === 'started') {
        const { workspaces } = await this.orca.host.call('workspace.list')
        return workspaces.find(({ id }) => answer.workspaceIds.includes(id))?.id ?? answer.workspaceIds[0]
      }
      if (answer.kind === 'unconfirmed') throw new Unconfirmed(answer.why ?? '')
      this.orca.log(`The agent opens in a terminal, whatever is chosen in Orca: ${answer.why}`)
    }
    const { workspaceId } = await this.orca.host.call('workspace.create', {
      ...wanted,
      ...(hostId === null ? {} : { hostId })
    })
    return workspaceId
  }

  async open(workspaceId: string): Promise<void> {
    await this.orca.host.call('workspace.open', { workspaceId })
  }

  /** The workspace a failed create left behind, from Orca's message or, after a timeout, its list. */
  private async madeBefore(
    error: unknown,
    known: ReadonlySet<string>,
    projectId: string,
    name: string
  ): Promise<string | null> {
    const named = /the workspace was created: (.+?)\.?$/u.exec(messageOf(error))?.[1]
    const { workspaces } = await this.orca.host.call('workspace.list')
    const fresh = workspaces.filter((one) => !known.has(one.id))
    return (
      fresh.find((one) => one.id === named)?.id ??
      fresh.find((one) => one.projectId === projectId && one.name.startsWith(name))?.id ??
      named ??
      null
    )
  }

  private async projects(): Promise<readonly OrcaProject[]> {
    const { projects } = await this.orca.host.call('project.list')
    const usable = projects.filter((project) => project.kind === 'git' && project.hidden !== true)
    const names = new Map<string, number>()
    for (const { name } of usable) names.set(name, (names.get(name) ?? 0) + 1)
    return usable
      .map(({ id, hostId, name, path }) => ({
        key: `${hostId ?? ''} ${id}`,
        id,
        hostId,
        name,
        path,
        byCommand: isHere(hostId) && projects.filter((one) => one.id === id).length === 1,
        // Two projects of one name are told apart by where they are.
        label:
          names.get(name) === 1
            ? name
            : `${name} (${hostId === null || hostId === 'local' ? path : hostId.replace(/^[a-z]+:/u, '')})`
      }))
      .sort((a, b) => a.label.localeCompare(b.label))
  }

  private async link(origin: string, tasks: readonly TaskItem[], workspaceId: string, agent: string): Promise<void> {
    const { workspaces, truncated } = await this.orca.host.call('workspace.list')
    const alive = new Set(workspaces.map((workspace) => workspace.id))
    const own = tasks.map(({ ref }) => [taskKey(origin, ref.id), { workspaceId, areaId: ref.areaId, agent }] as const)
    const again = new Set(own.map(([key]) => key))
    const kept = Object.entries(await this.links()).filter(
      ([key, link]) => !again.has(key) && (truncated || alive.has(link.workspaceId))
    )
    await this.orca.storage.set(LINKS, Object.fromEntries([...kept.map(([key, link]) => [key, { ...link }]), ...own]))
  }

  /** One change at a time, so two made together are both kept. */
  private save(change: (now: Choices) => Choices): Promise<void> {
    const saved = this.writing.then(async () => {
      const { agent, projects } = change(await this.choices())
      await this.orca.storage.set(CHOICES, { ...(agent === undefined ? {} : { agent }), projects: { ...projects } })
    })
    this.writing = saved.catch(() => undefined)
    return saved
  }

  private async choices(): Promise<Choices> {
    return ((await this.orca.storage.get(CHOICES)) as Choices | null) ?? {}
  }

  private async links(): Promise<Record<string, Link>> {
    return ((await this.orca.storage.get(LINKS)) as Record<string, Link> | null) ?? {}
  }
}

/** A project on another computer keeps its Git config there, so only its name can match. */
const withRemotes = async ({ key, name, path, hostId }: OrcaProject): Promise<Project> => ({
  key,
  name,
  remotes: isHere(hostId) ? await remotesAt(path) : null
})

async function match(source: NtasksSource, areaId: string, projects: readonly Project[]): Promise<Match> {
  const area = await source.area(areaId)
  if (area === null) return { projectKey: null, why: null, likely: [] }
  const shipped = await source.repositories(area).catch((error: unknown) => {
    if (error instanceof NtasksError && error.code !== 'signed_out') return null
    throw error
  })
  return matchProject({ name: area.name, key: area.key, shipped }, projects)
}

/** Reads the tasks again: the panel may have drawn them a minute ago, and another agent may hold one by now. */
async function readyNow(source: NtasksSource, refs: readonly TaskRef[], started: ReadonlyMap<string, Place>) {
  const read = await Promise.all(
    refs.map(async (ref) => {
      const { id } = ref
      const place = started.get(id)
      if (place !== undefined) return { id, why: `It was started before, in ${place.workspaceName}` }
      const task = await source.item(ref)
      if (task === null) return { id, why: 'It is gone, or in an Area Orca may not read' }
      return task.state === 'ready' ? task : { id, why: WHY_NOT[task.state] }
    })
  )
  return {
    ready: read.filter((one) => 'ref' in one),
    skipped: read.filter((one) => 'why' in one)
  }
}
