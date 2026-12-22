/** Creates a workspace for a task and starts an agent in it. */
import type { OrcaWorkerApi } from 'orca/worker'
import { matchProject, type Match, type Project } from './match'
import { NtasksError } from './ntasks/errors'
import type { NtasksSource, TaskItem, TaskRef } from './ntasks/source'
import type { StartOptions, StartResult } from './protocol'
import { remotesAt } from './repository'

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
}

interface Link {
  readonly workspaceId: string
  readonly areaId: string
}

export class NotReady extends Error {}

const agentName = (id: string) => AGENTS.find((agent) => agent.id === id)?.name ?? id
const areaKey = (origin: string, areaId: string) => `${origin} ${areaId}`
const taskKey = (origin: string, taskId: string) => `${origin} ${taskId}`
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Why a task cannot be started, for the states other than ready. */
const WHY_NOT: Record<Exclude<TaskItem['state'], 'ready'>, string> = {
  open: 'This task is not one to start now, so no agent was started.',
  waiting: 'This task waits for a person now, so no agent was started.',
  in_progress: 'Someone is working on this task now, so no agent was started.',
  blocked: 'This task is not ready to start any more, so no agent was started.',
  set_aside: 'This task was set aside, so no agent was started.',
  closed: 'This task is closed now, so no agent was started.'
}

export class Starter {
  private readonly running = new Map<string, Promise<StartResult>>()
  private writing: Promise<unknown> = Promise.resolve()

  constructor(private readonly orca: Pick<OrcaWorkerApi, 'host' | 'storage'>) {}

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

  /** The workspaces this Orca started tasks in that still exist, by task id. */
  async started(origin: string): Promise<ReadonlyMap<string, { workspaceId: string; workspaceName: string }>> {
    const links = await this.links()
    const found = new Map<string, { workspaceId: string; workspaceName: string }>()
    if (!Object.keys(links).some((key) => key.startsWith(`${origin} `))) return found
    const { workspaces, truncated } = await this.orca.host.call('workspace.list')
    const names = new Map(workspaces.map((workspace) => [workspace.id, workspace.name]))
    for (const [key, link] of Object.entries(links)) {
      const name = names.get(link.workspaceId)
      if (name === undefined && !truncated) continue
      if (!key.startsWith(`${origin} `)) continue
      found.set(key.slice(origin.length + 1), {
        workspaceId: link.workspaceId,
        workspaceName: name ?? 'Workspace'
      })
    }
    return found
  }

  /** Starts a task once: a second press joins the first, and a started task answers its workspace. */
  run(source: NtasksSource, origin: string, input: { ref: TaskRef; projectKey: string; agent: string }) {
    const key = taskKey(origin, input.ref.id)
    const running = this.running.get(key)
    if (running !== undefined) return running
    const start = this.start(source, origin, input).finally(() => this.running.delete(key))
    this.running.set(key, start)
    return start
  }

  private async start(
    source: NtasksSource,
    origin: string,
    { ref, projectKey, agent }: { ref: TaskRef; projectKey: string; agent: string }
  ): Promise<StartResult> {
    const before = (await this.started(origin)).get(ref.id)
    if (before !== undefined) return { ...before, agentProblem: null }
    if (!AGENTS.some((one) => one.id === agent)) throw new NtasksError('refused', 'Choose an agent.')
    const project = (await this.projects()).find((one) => one.key === projectKey)
    if (project === undefined) throw new NtasksError('not_found', 'That project is no longer in Orca. Choose another.')
    // Read again: the panel may have drawn it a minute ago, and another agent may hold it by now.
    const task = await source.get(ref)
    if (task.state !== 'ready') throw new NotReady(WHY_NOT[task.state])
    await this.choose(origin, { areaId: ref.areaId, projectKey })
    await this.choose(origin, { agent })
    const { workspaceName, agentPrompt } = source.startRecipe(task)
    const known = new Set((await this.orca.host.call('workspace.list')).workspaces.map((one) => one.id))
    try {
      const { workspaceId } = await this.orca.host.call('workspace.create', {
        projectId: project.id,
        ...(project.hostId === null ? {} : { hostId: project.hostId }),
        name: workspaceName,
        agent,
        prompt: agentPrompt,
        open: true
      })
      await this.link(origin, ref, workspaceId)
      return { workspaceId, workspaceName, agentProblem: null }
    } catch (error) {
      const made = await this.madeBefore(error, known, project.id, workspaceName)
      if (made === null) throw new NtasksError('refused', `Orca did not create a workspace: ${messageOf(error)}`)
      await this.link(origin, ref, made)
      return {
        workspaceId: made,
        workspaceName,
        agentProblem: `The workspace is there, but Orca could not start ${agentName(agent)} in it: ${messageOf(error)}`
      }
    }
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
        // Two projects of one name are told apart by where they are.
        label:
          names.get(name) === 1
            ? name
            : `${name} (${hostId === null || hostId === 'local' ? path : hostId.replace(/^[a-z]+:/u, '')})`
      }))
      .sort((a, b) => a.label.localeCompare(b.label))
  }

  private async link(origin: string, ref: TaskRef, workspaceId: string): Promise<void> {
    const { workspaces, truncated } = await this.orca.host.call('workspace.list')
    const alive = new Set(workspaces.map((workspace) => workspace.id))
    const kept = Object.entries(await this.links()).filter(([, link]) => truncated || alive.has(link.workspaceId))
    await this.orca.storage.set(LINKS, {
      ...Object.fromEntries(kept.map(([key, link]) => [key, { ...link }])),
      [taskKey(origin, ref.id)]: { workspaceId, areaId: ref.areaId }
    })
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
  remotes: hostId === null || hostId === 'local' ? await remotesAt(path) : null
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
