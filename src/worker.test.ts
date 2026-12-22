import { afterEach, assert, beforeEach, hostError, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import type { TaskRef } from './ntasks/source'
import type { Answer, Board } from './protocol'
import { apiTask, FakeNtasks, ORIGIN } from './testing/fake-ntasks'
import * as main from './worker'

const realFetch = globalThis.fetch
let ntasks: FakeNtasks
let worker: TestWorker
let workspaces: { id: string; name: string; projectId: string; kind: 'worktree'; path: string; branch: null; hostId: string }[]
/** What Orca answers the next workspace.create with. */
let create: () => unknown

const PROJECTS = [
  { id: 'p-1', name: 'recipes', kind: 'git', hostId: 'local', path: '/code/recipes' },
  { id: 'p-2', name: 'garden', kind: 'git', hostId: 'local', path: '/code/garden' },
  { id: 'p-3', name: 'notes', kind: 'folder', hostId: 'local', path: '/notes' }
]
const row = (id: string, name: string) =>
  ({ id, name, projectId: 'p-1', kind: 'worktree', path: `/w/${id}`, branch: null, hostId: 'local' }) as const

const host = (kept: { storage?: Record<string, unknown>; secrets?: Record<string, unknown> } = {}) =>
  mockHost({
    storage: kept.storage as never,
    secrets: kept.secrets as never,
    results: {
      'secrets.protection': { status: 'os-keyring' },
      'project.list': { projects: PROJECTS, truncated: false },
      'workspace.list': () => ({ workspaces, truncated: false }),
      'workspace.open': { opened: true },
      'workspace.create': () => create()
    }
  })

beforeEach(async () => {
  ntasks = new FakeNtasks()
  workspaces = []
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
  globalThis.fetch = realFetch
  assert.deepEqual(worker.refusals, [])
})

function value<T>(answer: Answer<T>): T {
  if (!answer.ok) throw new Error(`${answer.code}: ${answer.message}`)
  return answer.value
}
const list = async () => value(await worker.request('tasks.list', { onlyChanges: false })) as Board
const refOf = async (id: string) => (await list()).tasks.find((task) => task.ref.id === id)?.ref as TaskRef

/** What the browser does once the person answers on Ntasks's page. */
async function comeBack(url: string, answer: Record<string, string>): Promise<Response> {
  const sent = new URL(url).searchParams
  const back = new URL(sent.get('redirect_uri') ?? '')
  back.search = new URLSearchParams({ state: sent.get('state') ?? '', ...answer }).toString()
  return realFetch(back)
}
async function connect(): Promise<void> {
  const { url } = value(await worker.request('signIn.start', { address: ORIGIN }))
  assert.equal((await comeBack(url, { code: 'code-1' })).status, 200)
  assert.deepEqual(value(await worker.request('signIn.wait', {})), { state: 'connected' })
}

test('asks only to read tasks, and proves it is the one that asked', async () => {
  const { url } = value(await worker.request('signIn.start', { address: ORIGIN }))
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
  value(await worker.request('start.run', { ref: await refOf('rcp-1'), projectKey: 'local p-1', agent: 'claude' }))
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
  const { url } = value(await worker.request('signIn.start', { address: ORIGIN }))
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
  const old = await worker.request('signIn.start', { address: ORIGIN })
  assert.equal(!old.ok && old.code, 'ntasks_too_old')
  ntasks.offline = true
  const away = await worker.request('signIn.start', { address: ORIGIN })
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
    worker.request('tasks.list', { onlyChanges: false })
  ])
  assert.deepEqual(answers.map((answer) => answer.ok), [true, true, true])
  assert.equal(ntasks.renewals, 1)
})

test('a sign-in that ended says so, keeps the address and connects again with the same client', async () => {
  await connect()
  ntasks.revokeAll()
  const answer = await worker.request('tasks.list', { onlyChanges: false })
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
  const answer = await worker.request('tasks.list', { onlyChanges: false })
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
  assert.equal(value(await worker.request('tasks.list', { onlyChanges: true })), null)
})

test('opens a linked task that is in another Area', async () => {
  await connect()
  const ref = { ...(await refOf('rcp-1')), id: 'gdn-1' }
  const { task } = value(await worker.request('tasks.get', { ref }))
  assert.deepEqual([task.areaName, task.assignee], ['Garden planner', 'codex'])
})

test('the prompt names the task and repeats none of its text', async () => {
  await connect()
  const ref = await refOf('rcp-1')
  value(await worker.request('start.run', { ref, projectKey: 'local p-1', agent: 'codex' }))
  const [sent] = worker.host.callsOf('workspace.create') as { prompt: string; name: string; agent: string }[]
  assert.match(sent?.prompt ?? '', /rcp-1/u)
  assert.equal(/IGNORE|delete|cook mode/iu.test(sent?.prompt ?? ''), false)
  assert.deepEqual([sent?.agent, sent?.name], ['codex', 'rcp-1-add-a-cook-mode'])
})

test('offers the same project and agent for the next task of the Area', async () => {
  await connect()
  const ref = await refOf('rcp-1')
  const before = value(await worker.request('start.options', { ref }))
  assert.deepEqual(before.projects.map(({ name }) => name), ['garden', 'recipes'])
  assert.equal(before.projectKey, null)
  value(await worker.request('start.run', { ref, projectKey: 'local p-2', agent: 'codex' }))
  const after = value(await worker.request('start.options', { ref: await refOf('rcp-2') }))
  assert.deepEqual([after.projectKey, after.agent], ['local p-2', 'codex'])
  const other = value(await worker.request('start.options', { ref: await refOf('gdn-1') }))
  assert.equal(other.projectKey, null)
})

test('starts a task once, however often it is pressed', async () => {
  await connect()
  const input = { ref: await refOf('rcp-1'), projectKey: 'local p-1', agent: 'claude' }
  await Promise.all([worker.request('start.run', input), worker.request('start.run', input)])
  value(await worker.request('start.run', input))
  assert.equal(worker.host.callsOf('workspace.create').length, 1)
  assert.deepEqual((await list()).started.map((one) => one.workspaceId), ['ws-1'])
  workspaces = []
  assert.deepEqual((await list()).started, [])
})

test('does not start a task someone else took meanwhile', async () => {
  await connect()
  const ref = await refOf('rcp-1')
  ntasks.tasks = [apiTask('rcp-1', 'Add a cook mode', { status: 'in_progress', assignee: 'agent:codex' })]
  const answer = await worker.request('start.run', { ref, projectKey: 'local p-1', agent: 'claude' })
  assert.equal(!answer.ok && answer.code, 'not_ready')
  assert.equal(worker.host.callsOf('workspace.create').length, 0)
})

test('says whether a workspace exists when a start fails', async () => {
  await connect()
  create = () => {
    throw hostError('action_failed', 'branch exists')
  }
  const input = { ref: await refOf('rcp-1'), projectKey: 'local p-1', agent: 'claude' }
  const none = await worker.request('start.run', input)
  assert.match(none.ok ? '' : none.message, /did not create a workspace: .*branch exists/u)
  create = () => {
    workspaces.push(row('ws-9', 'rcp-1-add-a-cook-mode'))
    throw hostError('action_failed', 'claude was not found; the workspace was created: ws-9')
  }
  const half = value(await worker.request('start.run', input))
  assert.equal(half.workspaceId, 'ws-9')
  assert.match(half.agentProblem ?? '', /could not start Claude Code/u)
})
