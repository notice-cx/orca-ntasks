/** Invented tasks for the panel's tests and pictures. */
import type { TaskArea, TaskDetail, TaskItem } from '../ntasks/source'
import type { Answer, Board, Connection, StartOptions } from '../protocol'

export const NOW = Date.parse('2026-12-22T10:00:00.000Z')
export const ADDRESS = 'https://ntasks.example.com'
export const ok = <T>(value: T): Answer<T> => ({ ok: true, value })
export const connected: Answer<Connection> = ok({ state: 'connected', address: ADDRESS, canChange: true })
/** A sign-in that only reads, as every first one is. */
export const reading: Answer<Connection> = ok({ state: 'connected', address: ADDRESS, canChange: false })

const area = (areaId: string, name: string, prefix: string): TaskArea => ({
  workspaceId: 'w-1',
  workspaceName: 'Sample',
  areaId,
  name,
  prefix
})
const item = (id: string, title: string, more: Partial<TaskItem> = {}): TaskItem => ({
  ref: { workspaceId: 'w-1', areaId: id.startsWith('rcp') ? 'recipes' : 'garden', id },
  title,
  state: 'ready',
  ask: null,
  next: false,
  priority: 2,
  type: 'task',
  assignee: null,
  ...more
})

const images = item('rcp-a1b2', 'Shrink the recipe card images', { next: true, priority: 1 })
const layout = item('rcp-b7c8', 'Pick the new recipe page layout', { state: 'waiting', ask: 'choose', type: 'decision' })
const timer = item('rcp-f5g6', 'Fix the timer sound on iPhone', { state: 'in_progress', assignee: 'codex' })

export const board: Board = {
  areas: [area('recipes', 'Recipes', 'rcp'), area('garden', 'Garden planner', 'gdn')],
  tasks: [
    images,
    item('rcp-c3d4', 'Keep the screen on in cook mode'),
    item('rcp-k1m2', 'Print a recipe on one page'),
    item('rcp-n3p4', 'Scale the ingredients to the number of guests'),
    item('rcp-q5r6', 'Import a recipe from a web page'),
    item('rcp-s7t8', 'Sort saved recipes by cooking time'),
    layout,
    item('rcp-g1h2', 'Approve sending the weekly recipe email', { state: 'waiting', ask: 'approve', type: 'gate' }),
    timer,
    item('gdn-a1b2', 'Show frost dates on the planting calendar', { priority: 1 }),
    item('gdn-c3d4', 'Import a seed list from a spreadsheet'),
    item('gdn-e5f6', 'Order the spring seeds', { state: 'waiting', ask: 'do' })
  ],
  unread: [],
  started: [
    { task: timer, areaName: 'Recipes', workspaceId: 'ws-1', workspaceName: 'rcp-f5g6-fix-the-timer-sound-on-iphone' }
  ],
  readAt: NOW - 5 * 60_000,
  revision: 1
}

export const detail: TaskDetail = {
  ...images,
  areaName: 'Recipes',
  can: ['claim', 'close'],
  criteria: ['The list loads in under a second on a phone', 'The recipe page still shows the full photo'],
  url: `${ADDRESS}/rcp-a1b2`,
  description:
    'Recipe cards load full-size photos, so the list takes **four seconds** on a phone.\n\n1. Serve a card-sized copy of each photo.\n2. Keep the full photo on the recipe page.',
  acceptance: '- [ ] The list loads in under a second on a phone\n- [ ] The recipe page still shows the full photo',
  question: null,
  options: [],
  steps: [],
  labels: ['speed'],
  updatedAt: NOW,
  parent: { id: 'rcp-e1f2', title: 'Make recipes faster to cook from' },
  waitsOn: [],
  links: [{ url: 'https://recipes.example.com/', title: 'The recipe list' }],
  comments: [
    { id: 'c-2', author: 'Mara', text: 'Cards never need more than 400 px.', at: NOW - 3 * 3600_000 },
    { id: 'c-1', author: 'claude', text: 'Measured it: 3.9 s, of which 3.1 s is photos.', at: NOW - 26 * 3600_000 }
  ],
  commentCount: 2
}

export const decision: TaskDetail = {
  ...detail,
  ...layout,
  can: [],
  criteria: [],
  url: `${ADDRESS}/rcp-b7c8`,
  description: 'The new page shows the steps next to the ingredients. Both drafts are in the design file.',
  acceptance: '',
  question: 'Which layout should recipes use?',
  options: [
    { key: 'a', label: 'Photo on top', detail: 'Looks best on a phone.', recommended: true },
    { key: 'b', label: 'Photo beside the steps', detail: 'Fits more on a laptop.', recommended: false }
  ],
  parent: null,
  links: [],
  labels: [],
  comments: [],
  commentCount: 0
}

export const startOptions: StartOptions = {
  projects: [
    { key: 'local garden', name: 'garden-planner' },
    { key: 'local recipes', name: 'recipes' }
  ],
  projectKey: 'local recipes',
  agents: [
    { id: 'claude', name: 'Claude Code' },
    { id: 'codex', name: 'Codex' }
  ],
  agent: 'claude'
}
