/** The Ntasks HTTP API, as far as the plugin uses it. https://ntasks.notice.cx/docs/api */
import { NtasksError } from './errors'
import { jsonObject, send, type Fetch } from './http'

export interface ApiWorkspace {
  readonly workspaceId: string
  readonly name: string
}

export interface ApiArea {
  readonly areaId: string
  readonly key: string
  readonly name: string
  readonly prefix: string
  readonly disabled: boolean
}

export interface ApiLink {
  readonly id: string
  readonly type: string
  readonly title: string | null
  readonly status: string | null
}

export interface ApiTask {
  readonly id: string
  readonly title: string
  readonly status: string
  readonly priority: number
  readonly issueType: string
  readonly assignee: string | null
  readonly ready: boolean
  readonly labels: readonly string[]
  readonly description: string
  readonly acceptance: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly parent: string | null
  /** Set while the task waits on a person, and null otherwise. */
  readonly proposalVersion: string | null
  readonly choices: { readonly question: string; readonly options: readonly ApiOption[] } | null
  readonly steps: readonly { readonly text: string; readonly done: unknown }[] | null
  readonly dependencies: readonly ApiLink[]
  readonly externalLinks: readonly { readonly url: string; readonly title: string; readonly kind: string }[]
  /** Where a closed task's change went. */
  readonly delivery?: { readonly repository?: string | null; readonly pullRequest?: string | null } | null
  /** The Area's key, on a search's answer. */
  readonly project?: string
}

/** How far an epic is: how many of its tasks are closed. */
export interface ApiEpic {
  readonly id: string
  readonly title: string
  readonly status: string
  readonly priority: number
  readonly total: number
  readonly closed: number
}

export interface ApiBoard {
  readonly tasks: readonly ApiTask[]
  readonly epics: readonly ApiEpic[] | null
  readonly lastSeq: number
}

export interface ApiOption {
  readonly key: string
  readonly label: string
  readonly detail?: string
  readonly recommended?: boolean
}

export interface ApiComment {
  readonly id: string
  readonly author: string
  readonly text: string
  readonly createdAt: string
}

/** Where requests go and who they are from. `accessToken` takes `true` to ask for a new one. */
export interface Session {
  readonly origin: string
  accessToken(renewed?: boolean): Promise<string>
  /** Told when Ntasks refuses a token it has just given. */
  ended(): Promise<void>
}

/** Where a task is: the workspace and Area a write names. */
export interface Place {
  readonly workspaceId: string
  readonly areaId: string
}

export type Resolution = 'done' | 'wont-do' | 'no-longer-needed'

export interface Closing {
  readonly resolution: Resolution
  readonly reason: string
  /** Evidence for each unchecked criterion, in the task's order. Only a task closed as done has any. */
  readonly checks: readonly { readonly criterion: string; readonly evidence: string }[]
}

const taskPath = (taskId: string) => `/api/tasks/${encodeURIComponent(taskId)}`

export class NtasksApi {
  constructor(
    private readonly session: Session,
    private readonly fetch: Fetch
  ) {}

  get origin(): string {
    return this.session.origin
  }

  async workspaces(): Promise<readonly ApiWorkspace[]> {
    return (await this.read<{ workspaces: ApiWorkspace[] }>('/api/workspaces')).workspaces
  }

  async areas(workspaceId: string): Promise<readonly ApiArea[]> {
    return (await this.read<{ areas: ApiArea[] }>('/api/areas', {}, workspaceId)).areas
  }

  /** An Area's tasks that are not closed or set aside, its epics, and the last change they include. */
  board(workspaceId: string, areaId: string): Promise<ApiBoard> {
    return this.read(
      '/api/tasks',
      { area: areaId, status: 'open,in_progress,blocked', externalLinks: 'none' },
      workspaceId
    )
  }

  /** An Area's tasks closed in the last `days` whose change was built, merged or put live. */
  async shipped({ workspaceId, areaId }: Place, days: number): Promise<readonly ApiTask[]> {
    const query = { area: areaId, stage: 'built,merged,live', closedDays: String(days), externalLinks: 'none' }
    return (await this.read<{ tasks: readonly ApiTask[] }>('/api/tasks', query, workspaceId)).tasks
  }

  /**
   * Every repository an Area's changes were merged or went live in, as `owner/name` in lower case.
   * None when this Ntasks is too old to list them.
   */
  async repositories({ workspaceId, areaId }: Place): Promise<readonly string[]> {
    const path = `/api/areas/${encodeURIComponent(areaId)}/repositories`
    try {
      const { repositories } = await this.read<{ repositories: readonly { repository: string }[] }>(path, {}, workspaceId)
      return repositories.map(({ repository }) => repository)
    } catch (error) {
      if (error instanceof NtasksError && error.code === 'not_found') return []
      throw error
    }
  }

  /** Whether anything in the workspace changed after `lastSeq`: the API's cheapest read. */
  async changedSince(workspaceId: string, lastSeq: number): Promise<boolean> {
    const page = await this.read<{ lastSeq: number }>(
      '/api/changes',
      { after: String(lastSeq), limit: '1' },
      workspaceId
    )
    return page.lastSeq > lastSeq
  }

  search(workspaceId: string, words: string, limit: number): Promise<{ total: number; tasks: readonly ApiTask[] }> {
    return this.read('/api/tasks/search', { q: words, limit: String(limit) }, workspaceId)
  }

  task(
    workspaceId: string,
    areaId: string,
    taskId: string
  ): Promise<{ task: ApiTask; comments: readonly ApiComment[]; parent: { id: string; title: string } | null }> {
    return this.read(taskPath(taskId), { area: areaId }, workspaceId)
  }

  /** `key` names the write, so one sent again after no answer is made once. */
  async comment(place: Place, taskId: string, text: string, key: string): Promise<void> {
    await this.write(place, 'POST', `${taskPath(taskId)}/comments`, { text }, key)
  }

  /** Takes a task for the plugin, which Ntasks then shows as its holder. */
  async claim(place: Place, taskId: string, key: string): Promise<void> {
    await this.write(place, 'PATCH', taskPath(taskId), { claim: true }, key)
  }

  /** Gives back a task the plugin holds. */
  async release(place: Place, taskId: string, key: string): Promise<void> {
    await this.write(place, 'PATCH', taskPath(taskId), { status: 'open', assignee: '' }, key)
  }

  async close(place: Place, taskId: string, closing: Closing, key: string): Promise<void> {
    const { resolution, reason, checks } = closing
    const proof = resolution === 'done' && checks.length > 0 ? { checks } : {}
    await this.write(place, 'POST', `${taskPath(taskId)}/close`, { resolution, reason, ...proof }, key)
  }

  private read<T>(path: string, query: Record<string, string> = {}, workspaceId?: string): Promise<T> {
    const url = new URL(path, this.origin)
    url.search = new URLSearchParams(query).toString()
    return this.request(url, workspaceId)
  }

  private write(
    { workspaceId, areaId }: Place,
    method: 'POST' | 'PATCH',
    path: string,
    body: Record<string, unknown>,
    key: string
  ): Promise<unknown> {
    return this.request(new URL(path, this.origin), workspaceId, {
      method,
      headers: { 'content-type': 'application/json', 'idempotency-key': key },
      body: JSON.stringify({ areaId, ...body })
    })
  }

  private async request<T>(
    url: URL,
    workspaceId?: string,
    init: { method?: string; headers?: Record<string, string>; body?: string } = {}
  ): Promise<T> {
    const ask = async (renewed: boolean) =>
      send(this.fetch, url.href, {
        ...init,
        headers: {
          ...init.headers,
          accept: 'application/json',
          authorization: `Bearer ${await this.session.accessToken(renewed)}`,
          ...(workspaceId === undefined ? {} : { 'x-ntasks-workspace': workspaceId })
        }
      })
    let response = await ask(false)
    if (response.status === 401) response = await ask(true)
    if (response.status === 401) {
      await this.session.ended()
      throw new NtasksError('signed_out', 'Your sign-in to Ntasks ended.')
    }
    const body = await jsonObject(response)
    if (response.ok && body !== null) return body as T
    if (response.status === 429) throw new NtasksError('busy', 'Ntasks asked to slow down. Try again in a minute.')
    const detail = typeof body?.detail === 'string' ? body.detail : `Ntasks answered ${response.status}.`
    if (response.status === 404) throw new NtasksError('not_found', detail)
    throw new NtasksError(response.status >= 500 ? 'offline' : 'refused', detail)
  }
}
