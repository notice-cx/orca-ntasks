import { assert, test } from 'orca/testing'
import { byProject, inOrder, leftOut } from './session'

const task = (id: string, priority: number, ...after: string[]) => ({
  ref: { workspaceId: 'w-1', areaId: id.slice(0, 3), id },
  next: false,
  priority,
  after
})
const ids = (tasks: readonly { ref: { id: string } }[]) => tasks.map(({ ref }) => ref.id)

test('puts what others come after first, then the most urgent', () => {
  const [low, high, first, next] = [
    task('rcp-1', 3),
    task('rcp-2', 0, 'rcp-3'),
    task('rcp-3', 4),
    { ...task('rcp-4', 2), next: true }
  ]
  assert.deepEqual(ids(inOrder([low, high, first, next])), ['rcp-4', 'rcp-3', 'rcp-2', 'rcp-1'])
  // Tasks that come after each other still each come once.
  assert.deepEqual(ids(inOrder([task('rcp-5', 1, 'rcp-6'), task('rcp-6', 2, 'rcp-5')])), ['rcp-6', 'rcp-5'])
})

test('names what a task comes after when that is not selected', () => {
  assert.deepEqual(leftOut([task('rcp-1', 1, 'rcp-2', 'rcp-3'), task('rcp-2', 1)]), [{ id: 'rcp-1', after: 'rcp-3' }])
})

test('gives each project a session of its own, and keeps apart what has no project', () => {
  const tasks = [task('gdn-1', 2), task('rcp-1', 1), task('bkc-1', 1), task('gdn-2', 0)]
  const { sessions, unplaced } = byProject(tasks, (area) => ({ gdn: 'garden', rcp: 'recipes' })[area] ?? null)
  assert.deepEqual(
    sessions.map((one) => [one.projectKey, ids(one.tasks)]),
    [
      ['garden', ['gdn-2', 'gdn-1']],
      ['recipes', ['rcp-1']]
    ]
  )
  assert.deepEqual(ids(unplaced), ['bkc-1'])
})
