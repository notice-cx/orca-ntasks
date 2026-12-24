import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import * as panelModule from './panel'
import { ADDRESS, board, claude, codex, connected, decision, detail, ok, reading, results, startOptions, together, unclear } from './testing/sample'

let panel: TestPanel | undefined
afterEach(() => {
  assert.deepEqual([panel?.errors, panel?.warnings, panel?.refusals], [[], [], []])
  return panel?.unmount()
})

type Requests = NonNullable<NonNullable<Parameters<typeof mockHost>[0]>['requests']>
const open = (requests: Requests = {}) =>
  mount(panelModule, {
    host: mockHost({
      results: { 'shell.openExternal': { opened: true } },
      requests: {
        'connection.read': connected,
        'tasks.list': ok(board),
        'tasks.get': ok({ task: detail, started: null }),
        'start.options': ok(startOptions),
        ...requests
      }
    })
  })
const made = (taskIds: string[], agentProblem: string | null = null, skipped: { id: string; why: string }[] = []) =>
  ok({ taskIds, skipped, workspaceId: 'ws-2', workspaceName: 'made', agentProblem })
const asked = (name: string) =>
  (panel?.host.callsOf('plugin.request') as { name: string; input: unknown }[]).filter((call) => call.name === name)

test('lists ready tasks by Area, and the ones waiting for the person', async () => {
  panel = await open()
  assert.ok(panel.find({ text: 'Recipes', role: 'heading' }))
  assert.ok(panel.find({ role: 'button', text: /Shrink the recipe card images/ }))
  assert.equal(panel.find({ text: /Sort saved recipes/ }), null)
  await panel.press({ text: 'Show 2 more' })
  assert.ok(panel.find({ role: 'button', text: /Sort saved recipes/ }))
  await panel.press({ role: 'button', text: /For you/ })
  assert.ok(panel.find({ role: 'button', text: /Approve sending the weekly recipe email/ }))
  assert.equal(panel.find({ text: /Shrink the recipe card images/ }), null)
  await panel.select({ label: 'Area' }, 'garden')
  assert.equal(panel.find({ text: /weekly recipe email/ }), null)
  assert.ok(panel.find({ role: 'button', text: /Order the spring seeds/ }))
})

test('one press starts the agent in the project that fits, then offers its workspace', async () => {
  panel = await open({
    'start.run': [],
    'workspace.open': ok(null)
  })
  await panel.press({ role: 'button', text: /Shrink the recipe card images/ })
  assert.equal(panel.find({ type: 'Select' }), null)
  assert.equal(asked('start.run').length, 0)
  assert.ok(panel.find({ type: 'Text', text: 'recipes' }))
  await panel.press({ text: 'Start Claude Code' })
  assert.deepEqual(asked('start.run')[0]?.input, {
    agent: 'claude',
    sessions: [{ projectKey: 'local recipes', refs: [detail.ref] }]
  })
  await panel.post('start.ended', {
    taskIds: [detail.ref.id],
    answer: made(['rcp-a1b2'], 'Orca could not start Claude Code.')
  })
  assert.ok(panel.find({ text: /could not start Claude Code/ }))
  assert.equal(panel.find({ text: /^Start Claude Code/ }), null)
  await panel.press({ text: 'Open workspace' })
  assert.deepEqual(asked('workspace.open')[0]?.input, { workspaceId: 'ws-2' })
})

test('a changed project or agent is kept at once, without a start', async () => {
  panel = await open({ 'start.choose': ok(null) })
  await panel.press({ role: 'button', text: /Shrink the recipe card images/ })
  await panel.press({ text: 'Change' })
  await panel.select({ label: 'Project for Recipes', type: 'Select' }, 'local app')
  await panel.select({ label: 'Agent' }, 'codex')
  assert.deepEqual(asked('start.choose').map(({ input }) => input), [
    { areaId: 'recipes', projectKey: 'local app' },
    { agent: 'codex' }
  ])
  await panel.press({ text: 'Done' })
  assert.ok(panel.find({ type: 'Text', text: 'recipes-app' }))
  assert.ok(panel.find({ role: 'button', text: 'Start Codex' }))
  assert.equal(asked('start.run').length, 0)
})

test('asks for the project when it cannot tell, once, with the likely ones first', async () => {
  panel = await open({ 'start.options': ok(unclear), 'start.choose': ok(null) })
  await panel.press({ role: 'button', text: /Shrink the recipe card images/ })
  assert.equal(panel.find({ role: 'button', text: 'Start Claude Code' })?.disabled, true)
  const { options } = panel.find({ label: 'Project for Recipes', type: 'Select' })?.props as {
    options: { label: string }[]
  }
  assert.deepEqual(options.map(({ label }) => label), ['recipes', 'recipes-app', 'garden-planner', 'notes'])
  await panel.select({ label: 'Project for Recipes', type: 'Select' }, 'local app')
  assert.equal(panel.find({ role: 'button', text: 'Start Claude Code' })?.disabled, false)
  await panel.press({ text: /← Tasks/ })
  await panel.press({ role: 'button', text: /Shrink the recipe card images/ })
  assert.ok(panel.find({ type: 'Text', text: 'recipes-app' }))
  assert.equal(asked('start.options').length, 1)
})

test('a start that failed says why, and can be pressed again', async () => {
  panel = await open({ 'start.run': [] })
  await panel.press({ role: 'button', text: /Shrink the recipe card images/ })
  await panel.press({ text: 'Start Claude Code' })
  assert.equal(panel.find({ text: 'Start Claude Code' }), null)
  await panel.post('start.ended', {
    taskIds: [detail.ref.id],
    answer: { ok: false, code: 'refused', message: 'Orca did not create a workspace: no disk space.' }
  })
  assert.ok(panel.find({ text: /no disk space/ }))
  assert.equal(panel.find({ role: 'button', text: 'Start Claude Code' })?.disabled, false)
})

test('says why when someone else took the task first', async () => {
  let taken = false
  panel = await open({
    'tasks.get': () =>
      ok({ task: taken ? { ...detail, state: 'in_progress', assignee: codex } : detail, started: null }) as never,
    'start.run': []
  })
  await panel.press({ role: 'button', text: /Shrink the recipe card images/ })
  await panel.press({ text: 'Start Claude Code' })
  taken = true
  const message = 'Someone is working on this task now, so no agent was started.'
  await panel.post('start.ended', { taskIds: [detail.ref.id], answer: { ok: false, code: 'not_ready', message } })
  assert.ok(panel.find({ text: message }))
  assert.ok(panel.find({ text: 'In progress' }))
  assert.equal(panel.find({ role: 'button', text: 'Start Claude Code' }), null)
})

const step = { text: 'Order them by Friday.', done: false }
for (const { id, says, task } of [
  { id: 'rcp-g1h2', says: 'Approve in Ntasks', task: { ask: 'approve', type: 'gate' } },
  { id: 'rcp-b7c8', says: 'Choose in Ntasks', task: { ask: 'choose', type: 'decision' } },
  { id: 'gdn-e5f6', says: 'See steps in Ntasks', task: { ask: 'do', type: 'gate', steps: [step] } },
  { id: 'gdn-e5f6', says: 'Mark done in Ntasks', task: { ask: 'do', type: 'task' } },
  { id: 'bkc-b2c3', says: 'Answer in Ntasks', task: { ask: 'answer', type: 'decision' } }
] as const)
  test(`a task waiting for the person is not started: "${says}" opens it at the request`, async () => {
    const waiting = board.tasks.find((one) => one.ref.id === id)
    assert.ok(waiting)
    const url = `${ADDRESS}/tasks/${id}?workspace=w-1#request`
    panel = await open({ 'tasks.get': ok({ task: { ...decision, ...waiting, ...task, url }, started: null }) })
    await panel.press({ role: 'button', text: /For you/ })
    await panel.press({ role: 'button', text: new RegExp(waiting.title) })
    assert.equal(panel.find({ label: 'Agent' }), null)
    await panel.press({ text: says })
    assert.deepEqual(panel.host.callsOf('shell.openExternal'), [{ url }])
  })

test('a row says in words what its symbols show', async () => {
  panel = await open({ 'tasks.search': ok({ tasks: results, total: results.length }) })
  assert.ok(panel.find({ role: 'button', text: /Make recipes faster to cook from.*4 of 9.*2 ready/ }))
  await panel.press({ role: 'button', text: /Started/ })
  assert.ok(panel.find({ role: 'button', text: /Fix the timer sound.*In progress.*Codex/ }))
  await panel.type({ label: 'Search tasks', type: 'Input' }, 'recipe')
  await panel.submit({ label: 'Search tasks', type: 'Input' })
  for (const words of [/rating.*Not ready yet/, /units.*Set aside/, /share link.*Closed/])
    assert.ok(panel.find({ role: 'button', text: words }))
})

test('tasks with the same title each keep their row', async () => {
  const [first] = board.tasks
  const twins = ['rcp-1', 'rcp-2'].map((id) => ({ ...first!, ref: { ...first!.ref, id } }))
  panel = await open({ 'tasks.list': ok({ ...board, tasks: twins, epics: [], sessions: [] }) })
  assert.ok(panel.find({ role: 'button', text: /rcp-1/ }))
  assert.ok(panel.find({ role: 'button', text: /rcp-2/ }))
})

test('acceptance written as a checklist says which points are done', async () => {
  panel = await open()
  await panel.press({ role: 'button', text: /Shrink the recipe card images/ })
  assert.ok(panel.find({ text: '1 of 3' }))
})

const select = async (...titles: RegExp[]) => {
  for (const text of titles) await panel?.press({ role: 'button', text })
}

test('selected tasks start one agent, urgent ones first, and pressing a row still opens it', async () => {
  panel = await open({ 'start.run': [] })
  assert.equal(panel.find({ text: /selected$/ }), null)
  await select(/^Select Keep the screen/, /^Select Shrink/, /^Select Stop the shopping/)
  await panel.press({ role: 'button', text: /^Task ?Shrink the recipe card images/ })
  await panel.press({ text: /← Tasks/ })
  await panel.press({ role: 'button', text: /For you/ })
  assert.ok(panel.find({ text: '3 tasks selected' }))
  await panel.press({ text: 'Start Claude Code' })
  const { sessions } = asked('start.run')[0]?.input as { sessions: { projectKey: string; refs: { id: string }[] }[] }
  assert.deepEqual(sessions.map(({ projectKey, refs }) => [projectKey, refs.map(({ id }) => id)]), [
    ['local recipes', ['rcp-a1b2', 'rcp-c3d4', 'rcp-k1m2']]
  ])
})

test('an Area and an epic select their ready tasks, up to ten, and Clear lets go of all', async () => {
  const many = board.tasks.concat(
    Array.from({ length: 9 }, (_, index) => ({ ...detail, ref: { ...detail.ref, id: `rcp-${index}` } }))
  )
  panel = await open({ 'tasks.list': ok({ ...board, tasks: many }) })
  await select(/^Select the 2 ready tasks of Plan the spring garden/)
  assert.ok(panel.find({ text: '2 tasks selected' }))
  await select(/^Select every ready task in Recipes/)
  assert.ok(panel.find({ text: '10 tasks selected' }))
  assert.ok(panel.find({ text: 'Select up to 10 tasks at a time.' }))
  await panel.press({ text: 'Clear' })
  assert.equal(panel.find({ text: /tasks selected/ }), null)
})

test('tasks of two projects start two agents, never one', async () => {
  panel = await open({ 'start.run': [] })
  await select(/^Select Shrink/, /^Select Keep the screen/, /^Select Import a seed list/)
  await panel.press({ text: 'Start 2 agents' })
  const { sessions } = asked('start.run')[0]?.input as { sessions: { projectKey: string; refs: unknown[] }[] }
  assert.deepEqual(sessions.map(({ projectKey, refs }) => [projectKey, refs.length]), [
    ['local recipes', 2],
    ['local garden', 1]
  ])
})

test('a selected task that stops being ready is let go, and the panel says so', async () => {
  let tasks = board.tasks
  panel = await open({ 'tasks.list': () => ok({ ...board, tasks }) as never })
  await select(/^Select Shrink/, /^Select Keep the screen/)
  tasks = tasks.map((task) => (task.ref.id === 'rcp-a1b2' ? { ...task, state: 'in_progress', assignee: codex } : task))
  await panel.press({ label: 'Refresh' })
  assert.ok(panel.find({ text: '1 task selected' }))
  assert.ok(panel.find({ text: 'rcp-a1b2 is no longer ready, so not selected.' }))
})

test('warns about an open task that comes first and is not selected', async () => {
  const tasks = board.tasks.map((task) => (task.ref.id === 'rcp-k1m2' ? { ...task, after: ['rcp-n3p4'] } : task))
  panel = await open({ 'tasks.list': ok({ ...board, tasks }) })
  await select(/^Select Keep the screen/)
  assert.ok(panel.find({ text: 'rcp-k1m2 comes after rcp-n3p4, which is still open.' }))
  assert.equal(panel.find({ role: 'button', text: 'Start Claude Code' })?.disabled, false)
  await select(/^Select Scale the ingredients/)
  assert.equal(panel.find({ text: /comes after/ }), null)
})

test('a start that fails partway names the tasks and the workspace that exist', async () => {
  panel = await open({ 'start.run': [] })
  await select(/^Select Shrink/, /^Select Stop the shopping/, /^Select Import a seed list/)
  await panel.press({ text: 'Start 2 agents' })
  const why = 'Someone is working on this task now'
  await panel.post('start.ended', {
    taskIds: ['rcp-a1b2', 'rcp-c3d4'],
    answer: made(['rcp-a1b2'], null, [{ id: 'rcp-c3d4', why }])
  })
  await panel.post('start.ended', {
    taskIds: ['gdn-c3d4'],
    answer: { ok: false, code: 'refused', message: 'Orca did not create a workspace: no space left.' }
  })
  assert.ok(panel.find({ text: 'Started rcp-a1b2 in the workspace made.' }))
  assert.ok(panel.find({ text: `Left out rcp-c3d4: ${why}.` }))
  assert.ok(panel.find({ text: /Not started in garden-planner: gdn-c3d4\. .*no space left/ }))
  // What was not started stays selected, to be tried again.
  assert.ok(panel.find({ text: '1 task selected' }))
})

test('tasks started together are one group that says how many are done', async () => {
  panel = await open({ 'tasks.list': ok(together), 'workspace.open': ok(null) })
  assert.equal(panel.find({ role: 'button', text: /^Select Keep the screen/ }), null)
  await panel.press({ role: 'button', text: /Started/ })
  assert.ok(panel.find({ text: '1 of 4' }))
  assert.ok(panel.find({ role: 'button', text: /Fix the broken recipe share link.*Closed/ }))
  await panel.press({ label: /Open the workspace rcp-h1j2-and-3-more/ })
  assert.deepEqual(asked('workspace.open')[0]?.input, { workspaceId: 'ws-5' })
})

const SIGNING_IN = ok({ state: 'signing_in', address: ADDRESS, url: `${ADDRESS}/approve` })

test('connects in two presses, the second of which opens the browser', async () => {
  let state: unknown = ok({ state: 'not_connected', address: '' })
  panel = await open({
    'connection.read': () => state as never,
    'signIn.start': () => {
      state = SIGNING_IN
      return ok({ url: `${ADDRESS}/approve` }) as never
    },
    // The kit waits for every open request, so this one cannot stay open as the worker's does.
    'signIn.wait': { ok: false, code: 'unexpected', message: '' }
  })
  await panel.type({ label: 'Ntasks address', type: 'Input' }, 'ntasks.example.com')
  await panel.press({ text: 'Continue' })
  assert.deepEqual(asked('signIn.start')[0]?.input, { address: 'ntasks.example.com', change: false })
  await panel.press({ text: 'Open ntasks.example.com' })
  assert.deepEqual(panel.host.callsOf('shell.openExternal'), [{ url: `${ADDRESS}/approve` }])
})

test('shows the tasks once the sign-in is approved', async () => {
  let state: unknown = SIGNING_IN
  panel = await open({
    'connection.read': () => state as never,
    'signIn.wait': () => {
      state = connected
      return ok({ state: 'connected' }) as never
    }
  })
  assert.ok(panel.find({ text: 'Recipes', role: 'heading' }))
})

test('a sign-in that ends while the panel is open leads back to signing in', async () => {
  let ended = false
  panel = await open({
    'connection.read': () => (ended ? ok({ state: 'signed_out', address: ADDRESS }) : connected) as never,
    'tasks.list': () =>
      (ended ? { ok: false, code: 'signed_out', message: 'Your sign-in to Ntasks ended.' } : ok(board)) as never
  })
  ended = true
  await panel.press({ label: 'Refresh' })
  assert.ok(panel.find({ text: 'Your sign-in ended' }))
  assert.equal(panel.valueOf({ label: 'Ntasks address', type: 'Input' }), ADDRESS)
})

test('keeps the last tasks on screen when Ntasks stops answering', async () => {
  let offline = false
  panel = await open({
    'tasks.list': () =>
      (offline ? { ok: false, code: 'offline', message: 'ntasks.example.com did not answer.' } : ok(board)) as never
  })
  offline = true
  await panel.press({ label: 'Refresh' })
  assert.ok(panel.find({ text: /did not answer/ }))
  assert.ok(panel.find({ role: 'button', text: /Shrink the recipe card images/ }))
})

test('a started task says it is not claimed yet, and leaves the ready list', async () => {
  const [ready] = board.tasks
  assert.ok(ready)
  const started = { workspaceId: 'ws-2', workspaceName: 'rcp-a1b2' }
  panel = await open({
    'tasks.list': ok({ ...board, sessions: [{ ...started, agent: claude, tasks: [ready] }] }),
    'tasks.get': ok({ task: detail, started })
  })
  assert.equal(panel.find({ role: 'button', text: /Shrink the recipe card images/ }), null)
  await panel.press({ role: 'button', text: /Started/ })
  assert.ok(panel.find({ role: 'button', text: /Started, not claimed yet.*rcp-a1b2/ }))
  await panel.press({ role: 'button', text: /Shrink the recipe card images/ })
  assert.ok(panel.find({ text: 'Started, not claimed yet' }))
  assert.equal(panel.find({ text: 'Ready to start' }), null)
  assert.equal(panel.find({ text: 'Claim' }), null)
})

test('asks for the access to change tasks only when the person wants to change one', async () => {
  panel = await open({ 'connection.read': reading, 'signIn.start': { ok: false, code: 'offline', message: 'No answer.' } })
  await panel.press({ role: 'button', text: /Shrink the recipe card images/ })
  assert.equal(panel.find({ text: 'Continue' }), null)
  await panel.press({ text: 'Claim' })
  assert.equal(asked('task.change').length, 0)
  await panel.press({ text: 'Continue' })
  assert.deepEqual(asked('signIn.start')[0]?.input, { address: ADDRESS, change: true })
  assert.ok(panel.find({ text: 'No answer.' }))
})

test('closing as done waits for evidence for each point, and closing otherwise does not', async () => {
  panel = await open({ 'task.change': ok(null) })
  await panel.press({ role: 'button', text: /Shrink the recipe card images/ })
  await panel.press({ text: 'Close…' })
  await panel.type({ label: 'What was done', type: 'Textarea' }, 'Card-sized photos.')
  assert.equal(panel.find({ role: 'button', text: 'Close task' })?.disabled, true)
  const [fast = '', full = ''] = detail.criteria
  await panel.type({ label: fast, type: 'Textarea' }, '0.7 s on a phone.')
  await panel.type({ label: full, type: 'Textarea' }, 'Looked at ten.')
  await panel.press({ text: 'Close task' })
  assert.deepEqual((asked('task.change')[0]?.input as { change: unknown }).change, {
    kind: 'close',
    resolution: 'done',
    reason: 'Card-sized photos.',
    checks: [
      { criterion: fast, evidence: '0.7 s on a phone.' },
      { criterion: full, evidence: 'Looked at ten.' }
    ]
  })
  await panel.press({ text: 'Close…' })
  await panel.select({ label: 'Close as' }, 'wont-do')
  await panel.type({ label: 'Why', type: 'Textarea' }, 'The cards are going away.')
  assert.equal(panel.find({ role: 'button', text: 'Close task' })?.disabled, false)
})

test('a refused change says why, shows the task as it is now and keeps the comment', async () => {
  let taken = false
  panel = await open({
    'tasks.get': () =>
      ok({
        task: taken ? { ...detail, state: 'in_progress', assignee: codex, can: [] } : detail,
        started: null
      }) as never,
    'task.change': () => {
      taken = true
      return { ok: false, code: 'refused', message: 'rcp-a1b2 is held by agent:codex.' } as never
    }
  })
  await panel.press({ role: 'button', text: /Shrink the recipe card images/ })
  await panel.type({ label: 'Add a comment', type: 'Textarea' }, 'Half done.')
  await panel.press({ text: 'Claim' })
  assert.ok(panel.find({ text: 'rcp-a1b2 is held by agent:codex.' }))
  assert.ok(panel.find({ text: 'In progress' }))
  assert.equal(panel.find({ text: 'Claim' }), null)
  await panel.press({ text: 'Comment' })
  assert.equal(panel.valueOf({ label: 'Add a comment', type: 'Textarea' }), 'Half done.')
})
