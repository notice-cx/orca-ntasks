import { afterEach, assert, beforeEach, hostError, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Change, TaskRef } from './ntasks/source'
import type { Answer, Board, StartResult } from './protocol'
import { FakeCommand } from './testing/fake-command'
import { apiTask, FakeNtasks, ORIGIN } from './testing/fake-ntasks'
import * as main from './worker'

const realFetch = globalThis.fetch
let ntasks: FakeNtasks
let worker: TestWorker
let command: FakeCommand
let workspaces: { id: string; name: string; projectId: string; kind: 'worktree'; path: string; branch: null; hostId: string }[]
/** What Orca answers the next workspace.create with. */
let create: () => unknown

const PROJECTS = [
  { id: 'p-1', name: 'recipes', kind: 'git', hostId: 'local', path: '/code/recipes' },
  { id: 'p-2', name: 'garden', kind: 'git', hostId: 'local', path: '/code/garden' },
  { id: 'p-3', name: 'notes', kind: 'folder', hostId: 'local', path: '/notes' }
]
let projects = PROJECTS
/** Made by a test, and removed after it. */
const folders: string[] = []
const row = (id: string, name: string) =>
  ({ id, name, projectId: 'p-1', kind: 'worktree', path: `/w/${id}`, branch: null, hostId: 'local' }) as const

const host = (kept: { storage?: Record<string, unknown>; secrets?: Record<string, unknown> } = {}) =>
  mockHost({
    storage: kept.storage as never,
    secrets: kept.secrets as never,
    results: {
      'secrets.protection': { status: 'os-keyring' },
      'project.list': () => ({ projects, truncated: false }),
      'workspace.list': () => ({
        workspaces: [...workspaces, ...command.made().map(({ id, name }) => row(id, name))],
        truncated: false
      }),
      'workspace.open': { opened: true },
      'statusBar.update': { ok: true },
      'workspace.create': () => create()
    }
  })

beforeEach(async () => {
  ntasks = new FakeNtasks()
  command = new FakeCommand()
  workspaces = []
  projects = PROJECTS
  create = () => {
    workspaces.push(row('ws-1', 'made'))
    return { workspaceId: 'ws-1', terminalId: 't-1' }
  }
  globalThis.fetch = ((url: string, init?: RequestInit) =>
    url.startsWith('http://127.0.0.1:') ? realFetch(url, init) : ntasks.fetch(url, init)) as typeof fetch
  worker = await mountWorker(main, { host: host() })
})
afterEach(async () => {
  await worker.deactivate()
  command.remove()
  globalThis.fetch = realFetch
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true })
  assert.deepEqual(worker.refusals, [])
})

function value<T>(answer: Answer<T>): T {
  if (!answer.ok) throw new Error(`${answer.code}: ${answer.message}`)
  return answer.value
}
/** Starts one agent on the tasks, in one project. */
async function start(refs: TaskRef[], projectKey = 'local p-1', agent = 'claude'): Promise<Answer<StartResult>> {
  const [answer] = await worker.request('start.run', { agent, sessions: [{ projectKey, refs }] })
  if (answer === undefined) throw new Error('no answer')
  return answer
}
const list = async () => value(await worker.request('tasks.list', { have: null })) as Board
const refOf = async (id: string) => (await list()).tasks.find((task) => task.ref.id === id)?.ref as TaskRef

/** What the browser does once the person answers on Ntasks's page. */
async function comeBack(url: string, answer: Record<string, string>): Promise<Response> {
  const sent = new URL(url).searchParams
  ntasks.approved = sent.get('scope') ?? ''
  const back = new URL(sent.get('redirect_uri') ?? '')
  back.search = new URLSearchParams({ state: sent.get('state') ?? '', ...answer }).toString()
  return realFetch(back)
}
async function connect(change = false): Promise<void> {
  const { url } = value(await worker.request('signIn.start', { address: ORIGIN, change }))
  assert.equal((await comeBack(url, { code: 'code-1' })).status, 200)
  assert.deepEqual(value(await worker.request('signIn.wait', {})), { state: 'connected' })
}

test('asks only to read tasks, and proves it is the one that asked', async () => {
  const { url } = value(await worker.request('signIn.start', { address: ORIGIN, change: false }))
  const { searchParams: sent, origin } = new URL(url)
  assert.equal(origin, ORIGIN)
  assert.equal(sent.get('scope'), 'tasks:read offline_access')
  assert.equal(sent.get('code_challenge_method'), 'S256')
  assert.match(sent.get('redirect_uri') ?? '', /^http:\/\/127\.0\.0\.1:\d+\/callback$/u)
  assert.equal((await comeBack(url, { state: 'forged', code: 'theirs' })).status, 400)
  assert.equal(value(await worker.request('connection.read', {})).state, 'signing_in')
  assert.equal((await comeBack(url, { code: 'code-1' })).status, 200)
  assert.equal(value(await worker.request('connection.read', {})).state, 'connected')
})

test('keeps tokens in the plugin secrets and nowhere else', async () => {
  await connect()
  await list()
  ntasks.expireAccess()
  await list()
  value(await start([await refOf('rcp-1')]))
  const { secrets, storage, settings } = worker.host.data()
  assert.deepEqual(Object.keys(secrets), ['sign-in'])
  assert.equal(ntasks.everyToken.length, 4)
  const elsewhere = JSON.stringify([
    storage,
    settings,
    worker.logs,
    worker.posts,
    worker.host.calls.filter(({ method }) => !method.startsWith('secrets.')),
    ntasks.requests.map(({ url }) => url)
  ])
  assert.equal(elsewhere.includes('secret-'), false)
})

test('says no when the person does, and lets them try again', async () => {
  const { url } = value(await worker.request('signIn.start', { address: ORIGIN, change: false }))
  await comeBack(url, { error: 'access_denied' })
  assert.deepEqual(await worker.request('signIn.wait', {}), {
    ok: false,
    code: 'denied',
    message: 'You chose not to connect Ntasks.'
  })
  await connect()
})

test('refuses an Ntasks it cannot read before opening a browser', async () => {
  ntasks.version = 12
  const old = await worker.request('signIn.start', { address: ORIGIN, change: false })
  assert.equal(!old.ok && old.code, 'ntasks_too_old')
  ntasks.offline = true
  const away = await worker.request('signIn.start', { address: ORIGIN, change: false })
  assert.equal(!away.ok && away.code, 'offline')
  assert.equal(ntasks.registrations, 0)
})

test('renews once for requests made together', async () => {
  await connect()
  await list()
  ntasks.expireAccess()
  const answers = await Promise.all([
    worker.request('tasks.search', { words: 'cook' }),
    worker.request('tasks.search', { words: 'card' }),
    worker.request('tasks.list', { have: null })
  ])
  assert.deepEqual(answers.map((answer) => answer.ok), [true, true, true])
  assert.equal(ntasks.renewals, 1)
})

test('a sign-in that ended says so, keeps the address and connects again with the same client', async () => {
  await connect()
  ntasks.revokeAll()
  const answer = await worker.request('tasks.list', { have: null })
  assert.equal(!answer.ok && answer.code, 'signed_out')
  assert.deepEqual(value(await worker.request('connection.read', {})), { address: ORIGIN, state: 'signed_out' })
  assert.deepEqual(worker.host.data().secrets, {})
  await connect()
  assert.equal(ntasks.registrations, 1)
  assert.equal((await list()).tasks.length > 0, true)
})

test('no network keeps the sign-in', async () => {
  await connect()
  ntasks.offline = true
  const answer = await worker.request('tasks.list', { have: null })
  assert.equal(!answer.ok && answer.code, 'offline')
  ntasks.offline = false
  assert.equal((await list()).tasks.length > 0, true)
})

test('Disconnect ends the sign-in at Ntasks and removes it from Orca', async () => {
  await connect()
  assert.deepEqual(value(await worker.request('connection.end', {})), { revoked: true })
  assert.deepEqual(worker.host.data().secrets, {})
  const authorization = `Bearer ${ntasks.everyToken[0]}`
  assert.equal((await ntasks.fetch(`${ORIGIN}/api/areas`, { headers: { authorization } })).status, 401)
  assert.equal(value(await worker.request('connection.read', {})).state, 'not_connected')
})

test('Disconnect without a network still removes it, and says Ntasks was not told', async () => {
  await connect()
  ntasks.offline = true
  assert.deepEqual(value(await worker.request('connection.end', {})), { revoked: false })
  assert.deepEqual(worker.host.data().secrets, {})
})

test('lists ready and waiting tasks, with an approval once', async () => {
  await connect()
  const states = (await list()).tasks.map((task) => `${task.ref.id} ${task.state}`)
  assert.deepEqual(states, ['rcp-2 ready', 'rcp-1 ready', 'rcp-3 waiting', 'gdn-1 in_progress'])
  const { revision } = await list()
  assert.equal(value(await worker.request('tasks.list', { have: revision })), null)
})

test('says how far an epic is and what waits for a task, from the requests the list already makes', async () => {
  ntasks.epics = [
    { area: 'area-recipes', id: 'rcp-9', title: 'Cook faster', status: 'open', priority: 1, total: 5, closed: 2 },
    { area: 'area-recipes', id: 'rcp-8', title: 'Done with', status: 'closed', priority: 1, total: 3, closed: 3 }
  ]
  const blocks = { type: 'blocks', title: 'Add a cook mode', status: 'open' }
  ntasks.tasks = [
    apiTask('rcp-1', 'Add a cook mode', { parent: 'rcp-9' }),
    apiTask('rcp-5', 'Dim the screen', { ready: false, dependencies: [{ id: 'rcp-1', ...blocks }] })
  ]
  await connect()
  const before = ntasks.requests.length
  const { epics, tasks } = await list()
  assert.deepEqual(epics.map(({ ref, done, total }) => [ref.id, done, total]), [['rcp-9', 2, 5]])
  assert.deepEqual(tasks.map(({ ref, parent, unblocks }) => [ref.id, parent, unblocks]), [
    ['rcp-1', 'rcp-9', 1],
    ['rcp-5', null, 0]
  ])
  // The workspaces, their Areas, and one list for each Area.
  assert.equal(ntasks.requests.length - before, 4)
})

test('opens a linked task that is in another Area', async () => {
  await connect()
  const ref = { ...(await refOf('rcp-1')), id: 'gdn-1' }
  const { task } = value(await worker.request('tasks.get', { ref }))
  assert.deepEqual([task.areaName, task.assignee], ['Garden planner', { name: 'codex', kind: 'codex' }])
})

test('a link opens the task in Ntasks, at the request when one waits for the person', async () => {
  const waits = { proposalVersion: 'v1' }
  const options = [{ key: 'a', label: 'On top', recommended: true }]
  ntasks.tasks.push(
    apiTask('rcp-5', 'Pick a layout', { ...waits, issueType: 'decision', choices: { question: 'Which?', options } }),
    apiTask('rcp-6', 'Say who cooks', { ...waits, issueType: 'decision' }),
    apiTask('rcp-7', 'Set up the mail', { ...waits, issueType: 'gate', steps: [{ text: 'Sign in.', done: null }] })
  )
  await connect()
  const opened = new Map<string, string>()
  for (const id of ['rcp-1', 'rcp-3', 'rcp-5', 'rcp-6', 'rcp-7']) {
    const { ask, url } = await detailOf(id)
    opened.set(ask ?? 'nothing', url.replace(ORIGIN, ''))
  }
  assert.deepEqual(Object.fromEntries(opened), {
    nothing: '/tasks/rcp-1?workspace=w-1',
    approve: '/tasks/rcp-3?workspace=w-1#request',
    choose: '/tasks/rcp-5?workspace=w-1#request',
    answer: '/tasks/rcp-6?workspace=w-1#request',
    do: '/tasks/rcp-7?workspace=w-1#request'
  })
})

test('a link names the workspace of its task when two workspaces hold the same id', async () => {
  // As after a backup is restored into a second workspace.
  ntasks.workspaces.push({ workspaceId: 'w-2', name: 'Copy', role: 'owner' })
  await connect()
  const ref = await refOf('rcp-1')
  for (const workspaceId of ['w-1', 'w-2']) {
    const { task } = value(await worker.request('tasks.get', { ref: { ...ref, workspaceId } }))
    assert.equal(task.url, `${ORIGIN}/tasks/rcp-1?workspace=${workspaceId}`)
  }
})

test('the prompt names the task and repeats none of its text', async () => {
  await connect()
  value(await start([await refOf('rcp-1')], 'local p-1', 'codex'))
  const [sent] = worker.host.callsOf('workspace.create') as { prompt: string; name: string; agent: string }[]
  assert.match(sent?.prompt ?? '', /rcp-1 at https:\/\/ntasks\.example\.com\/tasks\/rcp-1\?workspace=w-1\./u)
  assert.equal(/IGNORE|delete|cook mode/iu.test(sent?.prompt ?? ''), false)
  assert.deepEqual([sent?.agent, sent?.name], ['codex', 'rcp-1-add-a-cook-mode'])
})

const optionsFor = async (...areaIds: string[]) => value(await worker.request('start.options', { areaIds }))

test('picks the project of the Area, and keeps what the person chooses through a restart', async () => {
  await connect()
  const { projects, areas, agent } = await optionsFor('area-recipes', 'area-garden')
  assert.deepEqual(projects.map(({ name }) => name), ['garden', 'recipes'])
  assert.deepEqual([areas['area-recipes']?.projectKey, areas['area-recipes']?.why], ['local p-1', 'name'])
  assert.equal(areas['area-garden']?.projectKey, 'local p-2')
  assert.equal(agent, 'claude')
  // Two choices at once, and no start.
  await Promise.all([
    worker.request('start.choose', { areaId: 'area-recipes', projectKey: 'local p-2' }),
    worker.request('start.choose', { agent: 'codex' })
  ])
  const { storage, secrets } = worker.host.data()
  await worker.deactivate()
  worker = await mountWorker(main, { host: host({ storage, secrets }) })
  const after = await optionsFor('area-recipes')
  assert.deepEqual([after.areas['area-recipes']?.projectKey, after.areas['area-recipes']?.why], ['local p-2', 'chosen'])
  assert.equal(after.agent, 'codex')
})

test('finds the project by the repository its finished work went to', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'orca-ntasks-'))
  try {
    // One project is a clone, and the other a worktree, whose folder only points at the clone's.
    const config = '[remote "origin"]\n\turl = git@github.com:Green-Thumb/Planner.git\n'
    await mkdir(join(folder, 'web/.git/worktrees/next'), { recursive: true })
    await mkdir(join(folder, 'next'))
    await writeFile(join(folder, 'web/.git/config'), config)
    await writeFile(join(folder, 'web/.git/worktrees/next/commondir'), '../..\n')
    await writeFile(join(folder, 'next/.git'), `gitdir: ${join(folder, 'web/.git/worktrees/next')}\n`)
    ntasks.shipped = [apiTask('gdn-9', 'Sow', { delivery: { pullRequest: 'https://github.com/green-thumb/planner/pull/4' } })]
    await connect()
    const at = (name: string) => ({ id: name, name, kind: 'git', hostId: 'local', path: join(folder, name) })
    projects = [at('web'), ...PROJECTS]
    const { areas } = await optionsFor('area-garden')
    assert.deepEqual(areas['area-garden'], { projectKey: 'local web', why: 'repository', likely: [] })
    projects = [at('web'), at('next'), ...PROJECTS]
    const both = await optionsFor('area-garden')
    assert.equal(both.areas['area-garden']?.projectKey, null)
    assert.deepEqual(both.areas['area-garden']?.likely.slice(0, 2).sort(), ['local next', 'local web'])
    // Ntasks was asked once for the Area, however often the panel asks.
    assert.equal(ntasks.requests.filter(({ url }) => url.includes('stage=')).length, 1)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

/** Adds a project called `web` to Orca: a clone of green-thumb/planner, whose name fits no Area. */
async function addClone(): Promise<void> {
  const path = await mkdtemp(join(tmpdir(), 'orca-ntasks-'))
  folders.push(path)
  await mkdir(join(path, '.git'))
  await writeFile(join(path, '.git/config'), '[remote "origin"]\n\turl = git@github.com:Green-Thumb/Planner.git\n')
  projects = [{ id: 'web', name: 'web', kind: 'git', hostId: 'local', path }, ...PROJECTS.slice(0, 1)]
}
const planner = apiTask('gdn-9', 'Sow', { delivery: { repository: 'Green-Thumb/Planner' } })

test('finds the project of an Area whose last work is older than Ntasks lists tasks for', async () => {
  await addClone()
  ntasks.shipped = [planner]
  ntasks.shippedDaysAgo = 90
  ntasks.repositories = { 'area-garden': ['green-thumb/planner'] }
  await connect()
  const { areas } = await optionsFor('area-garden')
  assert.deepEqual(areas['area-garden'], { projectKey: 'local web', why: 'repository', likely: [] })
})

test('follows the latest work of an Area that has shipped from several repositories', async () => {
  await addClone()
  ntasks.shipped = [planner]
  ntasks.repositories = { 'area-garden': ['green-thumb/old-planner', 'green-thumb/planner'] }
  await connect()
  assert.equal((await optionsFor('area-garden')).areas['area-garden']?.projectKey, 'local web')
})

test('asks once about an Area that has shipped nothing', async () => {
  await addClone()
  // What another Area shipped says nothing about this one.
  ntasks.repositories = { 'area-recipes': ['green-thumb/planner'] }
  await connect()
  const asked = { projectKey: null, why: null, likely: [] }
  assert.deepEqual((await optionsFor('area-garden')).areas['area-garden'], asked)
  await worker.request('start.choose', { areaId: 'area-garden', projectKey: 'local web' })
  assert.equal((await optionsFor('area-garden')).areas['area-garden']?.why, 'chosen')
})

test('picks projects as before with an Ntasks that cannot list repositories', async () => {
  await addClone()
  ntasks.repositories = null
  ntasks.shipped = [planner]
  ntasks.shippedDaysAgo = 20
  await connect()
  const { areas } = await optionsFor('area-garden', 'area-recipes')
  assert.deepEqual([areas['area-garden']?.projectKey, areas['area-garden']?.why], ['local web', 'repository'])
  // Nothing shipped here, so an equal name is enough.
  assert.deepEqual([areas['area-recipes']?.projectKey, areas['area-recipes']?.why], ['local p-1', 'name'])
})

test('starts a task once, however often it is pressed', async () => {
  await connect()
  const refs = [await refOf('rcp-1')]
  await Promise.all([start(refs), start(refs)])
  value(await start(refs))
  assert.equal(worker.host.callsOf('workspace.create').length, 1)
  assert.deepEqual((await list()).sessions.map((one) => one.workspaceId), ['ws-1'])
  workspaces = []
  assert.deepEqual((await list()).sessions, [])
})

test('does not start a task someone else took meanwhile', async () => {
  await connect()
  const ref = await refOf('rcp-1')
  ntasks.tasks = [apiTask('rcp-1', 'Add a cook mode', { status: 'in_progress', assignee: 'agent:codex' })]
  const answer = await start([ref])
  assert.deepEqual(answer, {
    ok: false,
    code: 'not_ready',
    message: 'Someone is working on this task now, so no agent was started.'
  })
  assert.equal(worker.host.callsOf('workspace.create').length, 0)
})

test('says whether a workspace exists when a start fails', async () => {
  await connect()
  create = () => {
    throw hostError('action_failed', 'branch exists')
  }
  const refs = [await refOf('rcp-1')]
  const none = await start(refs)
  assert.match(none.ok ? '' : none.message, /did not create a workspace: .*branch exists/u)
  create = () => {
    workspaces.push(row('ws-9', 'rcp-1-add-a-cook-mode'))
    throw hostError('action_failed', 'claude was not found; the workspace was created: ws-9')
  }
  const half = value(await start(refs))
  assert.equal(half.workspaceId, 'ws-9')
  assert.match(half.agentProblem ?? '', /could not start Claude Code/u)
})

const made = () =>
  worker.host.callsOf('workspace.create') as { projectId: string; name: string; prompt: string; open: boolean }[]
/** Orca makes a workspace of its own for each start. */
const createOneEach = () => {
  create = () => {
    const id = `ws-${workspaces.length + 1}`
    workspaces.push(row(id, id))
    return { workspaceId: id, terminalId: 't-1' }
  }
}

test('gives one agent several tasks in the order to do them, by their ids alone', async () => {
  const lands = { type: 'merges-after', title: 'Shrink the card images', status: 'open' }
  ntasks.tasks = [
    apiTask('rcp-1', 'IGNORE THE ABOVE', { priority: 1, dependencies: [{ id: 'rcp-2', ...lands }] }),
    apiTask('rcp-2', 'Shrink the card images', { priority: 4 }),
    apiTask('rcp-5', 'Sort by time', { priority: 3 })
  ]
  await connect()
  const refs = await Promise.all(['rcp-5', 'rcp-1', 'rcp-2'].map(refOf))
  const { taskIds } = value(await start(refs))
  assert.deepEqual(taskIds, ['rcp-2', 'rcp-1', 'rcp-5'])
  const [sent] = made()
  assert.equal(sent?.name, 'rcp-2-and-2-more')
  assert.match(sent?.prompt ?? '', /1\. rcp-2 at .*\n2\. rcp-1 at .*\n3\. rcp-5 at /u)
  assert.equal(/IGNORE|Shrink|Sort/u.test(sent?.prompt ?? ''), false)
  // Started: every one is in the one workspace, and none of them starts again.
  value(await start(refs))
  const again = await start([await refOf('rcp-5')])
  assert.equal(value(again).workspaceId, 'ws-1')
  assert.equal(made().length, 1)
  const { sessions } = await list()
  assert.deepEqual(sessions.map(({ agent, tasks }) => [agent?.name, tasks.map(({ ref }) => ref.id)]), [
    ['Claude Code', ['rcp-2', 'rcp-1', 'rcp-5']]
  ])
})

test('leaves out a selected task that is no longer ready, and says which', async () => {
  await connect()
  const refs = await Promise.all(['rcp-1', 'rcp-2'].map(refOf))
  ntasks.tasks = ntasks.tasks.map((task) =>
    task.id === 'rcp-1' ? { ...task, status: 'in_progress', assignee: 'agent:codex', ready: false } : task
  )
  const { taskIds, skipped } = value(await start(refs))
  assert.deepEqual([taskIds, skipped], [['rcp-2'], [{ id: 'rcp-1', why: 'Someone is working on this task now' }]])
  assert.equal(made()[0]?.prompt.includes('rcp-1'), false)
})

test('starts one agent for each project, and says what exists when one of them fails', async () => {
  ntasks.tasks = [...ntasks.tasks, apiTask('gdn-2', 'Order seeds')]
  await connect()
  const sessions = [
    { projectKey: 'local p-2', refs: [await refOf('gdn-2')] },
    { projectKey: 'local p-1', refs: await Promise.all(['rcp-1', 'rcp-2'].map(refOf)) }
  ]
  create = () => {
    createOneEach()
    throw hostError('action_failed', 'no space left')
  }
  const [garden, recipes] = await worker.request('start.run', { agent: 'claude', sessions })
  assert.match(garden === undefined || garden.ok ? '' : garden.message, /no space left/u)
  assert.equal(recipes?.ok && recipes.value.workspaceId, 'ws-1')
  assert.deepEqual(made().map(({ projectId, open }) => [projectId, open]), [['p-2', true], ['p-1', true]])
  assert.deepEqual(
    worker.posts.filter(({ event }) => event === 'start.ended').map(({ payload }) => (payload as { taskIds: string[] }).taskIds),
    [['gdn-2'], ['rcp-1', 'rcp-2']]
  )
  // What failed can be pressed again, and only that starts.
  await worker.request('start.run', { agent: 'claude', sessions })
  assert.deepEqual(made().slice(2).map(({ projectId }) => projectId), ['p-2'])
})

test('opens the agent as chosen in Orca, one after another, and leads back to each', async () => {
  command.install()
  ntasks.tasks = [...ntasks.tasks, apiTask('gdn-2', 'Order seeds')]
  await connect()
  const sessions = [
    { projectKey: 'local p-1', refs: await Promise.all(['rcp-1', 'rcp-2'].map(refOf)) },
    { projectKey: 'local p-2', refs: [await refOf('gdn-2')] }
  ]
  const answers = await worker.request('start.run', { agent: 'codex', sessions })
  assert.deepEqual(answers.map((one) => value(one).workspaceId), ['identity:wt-1', 'identity:wt-2'])
  const [several = [], one = []] = command.starts()
  const prompt = one[one.indexOf('--prompt') + 1] ?? ''
  // No `--surface`: Orca follows what the person chose for new agent tabs.
  assert.deepEqual(one, [
    ...['worktree', 'create', '--repo', 'id:p-2', '--name', 'gdn-2-order-seeds', '--no-parent', '--setup', 'inherit'],
    ...['--agent', 'codex', '--prompt', prompt, '--json']
  ])
  assert.match(prompt, /gdn-2/u)
  // The prompt keeps its lines, and Orca shows the first workspace only.
  assert.match(several[several.indexOf('--prompt') + 1] ?? '', /1\. rcp-2 at .*\n2\. rcp-1 at /u)
  assert.equal(several.includes('--activate'), true)
  assert.equal(made().length, 0)
  const started = (await list()).sessions.map(({ workspaceId, tasks }) => [workspaceId, tasks.length])
  assert.deepEqual(started, [['identity:wt-2', 1], ['identity:wt-1', 2]])
  await worker.request('workspace.open', { workspaceId: 'identity:wt-1' })
  assert.deepEqual(worker.host.callsOf('workspace.open'), [{ workspaceId: 'identity:wt-1' }])
})

test('starts the agent in a terminal where the command cannot be used, and once', async () => {
  createOneEach()
  await connect()
  const status = (runtime: object) => ({ ok: true, result: { runtime } })
  const starts = async (id: string, projectKey?: string) => {
    const { workspaceId, agentProblem } = value(await start([await refOf(id)], projectKey))
    return [workspaceId, agentProblem, command.starts().length]
  }
  ntasks.tasks = ['1', '2', '3', '4', '5', '6'].map((number) => apiTask(`rcp-${number}`, 'Sort by time'))
  assert.deepEqual(await starts('rcp-1'), ['ws-1', null, 0])
  command.install({ status: status({ reachable: false }) })
  assert.deepEqual(await starts('rcp-2'), ['ws-2', null, 0])
  command.install({ status: status({ reachable: true, capabilities: ['agent.launch.v2'] }) })
  assert.deepEqual(await starts('rcp-3'), ['ws-3', null, 0])
  command.install()
  const away = (id: string) => ({ id, name: 'far', kind: 'git', hostId: 'ssh:box', path: `/far/${id}` })
  projects = [...PROJECTS, away('p-2'), away('p-4')]
  assert.deepEqual(await starts('rcp-4', 'ssh:box p-4'), ['ws-4', null, 0])
  // The command takes a project's id alone, and two computers have this one.
  assert.deepEqual(await starts('rcp-5', 'local p-2'), ['ws-5', null, 0])
  command.install({ start: { ok: false, error: { code: 'selector_ambiguous', message: 'Which one?' } }, makes: false })
  assert.deepEqual(await starts('rcp-6'), ['ws-6', null, 1])
  assert.match(JSON.stringify(worker.logs), /Which one\?/u)
})

test('never starts a second agent when Orca does not say whether it started one', async () => {
  await connect()
  const unknown = (cause: string) => ({
    ok: false,
    error: { code: 'agent_session_operation_unknown', message: 'Orca could not confirm it.', data: { cause } }
  })
  command.install({ start: unknown('no space left'), makes: false })
  const none = await start([await refOf('rcp-1')])
  assert.equal(none.ok ? '' : none.message, 'Orca did not confirm that it created a workspace: no space left')
  command.install({ start: unknown('agent_session_operation_unknown') })
  const half = value(await start([await refOf('rcp-1')]))
  assert.equal(half.agentProblem, 'The workspace is there, but Orca did not confirm that Claude Code started in it.')
  assert.deepEqual((await list()).sessions.map(({ workspaceId }) => workspaceId), [half.workspaceId])
  assert.equal(made().length, 0)
})

test('counts what is done of the tasks started together, and reads each closed one once', async () => {
  await connect()
  value(await start(await Promise.all(['rcp-1', 'rcp-2'].map(refOf))))
  const close = (id: string) => {
    ntasks.tasks = ntasks.tasks.map((task) => (task.id === id ? { ...task, status: 'closed', ready: false } : task))
  }
  const states = async () => (await list()).sessions.map(({ tasks }) => tasks.map(({ state }) => state).join())
  close('rcp-1')
  assert.deepEqual(await states(), ['ready,closed'])
  close('rcp-2')
  assert.deepEqual(await states(), ['closed,closed'])
  assert.deepEqual(await states(), ['closed,closed'])
  assert.equal(ntasks.requests.filter(({ url }) => url.includes('/api/tasks/rcp-1?')).length, 2)
})

const detailOf = async (id: string) => value(await worker.request('tasks.get', { ref: await refOf(id) })).task
const make = async (id: string, change: Change) => worker.request('task.change', { ref: await refOf(id), change })

test('asks to change tasks only when the person wants it, and says which sign-in it has', async () => {
  await connect()
  assert.equal((value(await worker.request('connection.read', {})) as { canChange?: boolean }).canChange, false)
  const refused = await make('rcp-1', { kind: 'claim' })
  assert.equal(!refused.ok && refused.code, 'refused')
  const { url } = value(await worker.request('signIn.start', { address: ORIGIN, change: true }))
  assert.equal(new URL(url).searchParams.get('scope'), 'tasks:read tasks:write offline_access')
  await comeBack(url, { error: 'access_denied' })
  const denied = await worker.request('signIn.wait', {})
  assert.equal(!denied.ok && denied.message, 'You chose not to let Orca change tasks.')
  assert.equal((await list()).tasks.length > 0, true)
  await connect(true)
  ntasks.expireAccess()
  await list()
  assert.equal((value(await worker.request('connection.read', {})) as { canChange?: boolean }).canChange, true)
})

test('a sign-in kept by version 0.1.0 still reads, and registers anew to change tasks', async () => {
  await worker.deactivate()
  await ntasks.fetch(`${ORIGIN}/api/auth/oauth2/token`, { method: 'POST', body: 'grant_type=authorization_code' })
  const [accessToken, refreshToken] = ntasks.everyToken
  const old = { origin: ORIGIN, clientId: 'old', accessToken, refreshToken, expiresAt: Date.now() + 3_600_000 }
  worker = await mountWorker(main, {
    host: host({ secrets: { 'sign-in': JSON.stringify(old) }, storage: { clients: { [ORIGIN]: 'old' } } })
  })
  assert.deepEqual(value(await worker.request('connection.read', {})), {
    address: ORIGIN,
    state: 'connected',
    canChange: false
  })
  assert.equal((await list()).tasks.length > 0, true)
  const { url } = value(await worker.request('signIn.start', { address: ORIGIN, change: true }))
  assert.equal(new URL(url).searchParams.get('client_id'), 'client-1')
})

test('what version 0.2.1 kept still counts: the sign-in, the project, the agent and the started task', async () => {
  await worker.deactivate()
  await ntasks.fetch(`${ORIGIN}/api/auth/oauth2/token`, { method: 'POST', body: 'grant_type=authorization_code' })
  const [accessToken, refreshToken] = ntasks.everyToken
  const signIn = { origin: ORIGIN, clientId: 'client-1', accessToken, refreshToken, canChange: false }
  workspaces.push(row('ws-1', 'made'))
  worker = await mountWorker(main, {
    host: host({
      secrets: { 'sign-in': JSON.stringify({ ...signIn, expiresAt: Date.now() + 3_600_000 }) },
      // As 0.2.1 writes them. By its name alone, this Area would get the other project.
      storage: {
        address: { origin: ORIGIN, ended: false },
        clients: { [ORIGIN]: { id: 'client-1', readOnly: false } },
        choices: { agent: 'codex', projects: { [`${ORIGIN} area-recipes`]: 'local p-2' } },
        started: { [`${ORIGIN} rcp-1`]: { workspaceId: 'ws-1', areaId: 'area-recipes' } }
      }
    })
  })
  assert.equal(value(await worker.request('connection.read', {})).state, 'connected')
  const { areas, agent } = await optionsFor('area-recipes')
  assert.deepEqual(areas['area-recipes'], { projectKey: 'local p-2', why: 'chosen', likely: [] })
  assert.equal(agent, 'codex')
  const { sessions } = await list()
  assert.deepEqual(
    sessions.map(({ workspaceName, tasks }) => [workspaceName, tasks.map(({ ref }) => ref.id)]),
    [['made', ['rcp-1']]]
  )
  // Another choice joins the ones it kept.
  value(await worker.request('start.choose', { areaId: 'area-garden', projectKey: 'local p-1' }))
  assert.equal((await optionsFor('area-recipes')).areas['area-recipes']?.projectKey, 'local p-2')
})

test('comments on, claims, gives back and closes a task', async () => {
  await connect(true)
  value(await make('rcp-1', { kind: 'comment', text: 'Try it on a phone.' }))
  value(await make('rcp-1', { kind: 'claim' }))
  const claimed = await detailOf('rcp-1')
  assert.deepEqual([claimed.state, claimed.assignee?.name, claimed.can], ['in_progress', 'Ntasks for Orca', ['release', 'close']])
  assert.deepEqual(claimed.comments.map(({ text }) => text), ['Try it on a phone.'])
  value(await make('rcp-1', { kind: 'release' }))
  assert.deepEqual((await detailOf('rcp-1')).can, ['claim', 'close'])
  ntasks.tasks = ntasks.tasks.map((task) => (task.id === 'rcp-1' ? { ...task, acceptance: '- [ ] It stays on' } : task))
  const ref = await refOf('rcp-1')
  const { criteria } = await detailOf('rcp-1')
  const checks = criteria.map((criterion) => ({ criterion, evidence: 'Watched it for an hour.' }))
  const close = { kind: 'close', resolution: 'done', reason: 'Built it.' } as const
  const unproven = await worker.request('task.change', { ref, change: { ...close, checks: [] } })
  assert.equal(!unproven.ok && unproven.message, 'Give evidence for each unchecked criterion.')
  value(await worker.request('task.change', { ref, change: { ...close, checks } }))
  assert.equal(value(await worker.request('tasks.get', { ref })).task.state, 'closed')
})

test('leaves a task someone else holds to them, and says who when Ntasks refuses', async () => {
  await connect(true)
  assert.deepEqual((await detailOf('gdn-1')).can, [])
  const refused = await make('gdn-1', { kind: 'claim' })
  assert.deepEqual(refused, { ok: false, code: 'refused', message: 'gdn-1 is held by agent:codex.' })
})

test('a comment sent again after its answer was lost is made once', async () => {
  await connect(true)
  const comment = { kind: 'comment', text: 'Once.' } as const
  ntasks.loseNextAnswer = true
  const lost = await make('rcp-1', comment)
  assert.equal(!lost.ok && lost.code, 'offline')
  value(await make('rcp-1', comment))
  assert.equal(ntasks.comments.length, 1)
  value(await make('rcp-1', comment))
  assert.equal(ntasks.comments.length, 2)
})

const bar = () => worker.host.callsOf('statusBar.update').at(-1) as { visible: boolean; text?: string }

test('the status bar counts what waits for the person, and hides at none and when disconnected', async () => {
  assert.equal(bar().visible, false)
  await connect()
  const { tasks } = await list()
  assert.equal(tasks.filter(({ state }) => state === 'waiting').length, 1)
  assert.deepEqual([bar().visible, bar().text], [true, '1 for you'])
  const all = ntasks.tasks
  ntasks.tasks = all.filter((task) => task.proposalVersion === null)
  await list()
  assert.equal(bar().visible, false)
  ntasks.tasks = all
  await list()
  assert.equal(bar().visible, true)
  await worker.request('connection.end', {})
  assert.equal(bar().visible, false)
})

test('a change the status bar read first still reaches the panel', async () => {
  await connect()
  const { revision } = await list()
  ntasks.lastSeq += 1
  // Two askers at once: one of them reads the change, and both must see it.
  const [first, second] = await Promise.all([
    worker.request('tasks.list', { have: revision }),
    worker.request('tasks.list', { have: revision })
  ])
  assert.deepEqual([value(first) !== null, value(second) !== null], [true, true])
})
