import { afterEach, assert, beforeEach, hostError, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import type { Change, TaskRef } from './ntasks/source'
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
      'statusBar.update': { ok: true },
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
