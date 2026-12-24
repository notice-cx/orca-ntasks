/** Invented tasks for the panel's tests and pictures. */
import { criteriaOf } from '../ntasks/criteria'
import type { Actor, Epic, TaskArea, TaskDetail, TaskItem, TaskRef } from '../ntasks/source'
import type { Answer, Board, Connection, StartOptions } from '../protocol'

export const NOW = Date.parse('2026-12-22T10:00:00.000Z')
export const ADDRESS = 'https://ntasks.example.com'
export const ok = <T>(value: T): Answer<T> => ({ ok: true, value })
export const connected: Answer<Connection> = ok({ state: 'connected', address: ADDRESS, canChange: true })
/** A sign-in that only reads, as every first one is. */
export const reading: Answer<Connection> = ok({ state: 'connected', address: ADDRESS, canChange: false })

export const claude: Actor = { name: 'Claude Code', kind: 'claude' }
export const codex: Actor = { name: 'Codex', kind: 'codex' }
const mara: Actor = { name: 'Mara', kind: 'person' }

const area = (areaId: string, name: string, prefix: string): TaskArea => ({
  workspaceId: 'w-1',
  workspaceName: 'Sample',
  areaId,
  name,
  key: areaId,
  prefix
})
const AREA_IDS: Record<string, string> = { rcp: 'recipes', gdn: 'garden', bkc: 'books' }
const ref = (id: string): TaskRef => ({ workspaceId: 'w-1', areaId: AREA_IDS[id.slice(0, 3)] ?? '', id })
const item = (id: string, title: string, more: Partial<TaskItem> = {}): TaskItem => ({
  ref: ref(id),
  title,
  state: 'ready',
  ask: null,
  next: false,
  priority: 2,
  type: 'task',
  assignee: null,
  parent: null,
  unblocks: 0,
  after: [],
  ...more
})
const epic = (id: string, title: string, priority: number, done: number, total: number): Epic => ({
  ref: ref(id),
  title,
  priority,
  done,
  total
})

const images = item('rcp-a1b2', 'Shrink the recipe card images', { next: true, priority: 1, parent: 'rcp-e1f2' })
const layout = item('rcp-b7c8', 'Pick the new recipe page layout', {
  state: 'waiting',
  ask: 'choose',
  type: 'decision'
})
const timer = item('rcp-f5g6', 'Fix the timer sound on iPhone', {
  state: 'in_progress',
  assignee: codex,
  type: 'bug',
  priority: 1
})
const reminders = item('bkc-d4e5', 'Send a reminder the day before the club meets', {
  state: 'in_progress',
  assignee: claude,
  type: 'feature'
})
const labels = item('gdn-w1x2', 'Print plant labels that fit the wooden markers')

export const board: Board = {
  areas: [
    area('recipes', 'Recipes', 'rcp'),
    area('garden', 'Garden planner', 'gdn'),
    area('books', 'Book club', 'bkc')
  ],
  tasks: [
    images,
    item('rcp-c3d4', 'Stop the shopping list from losing items when two people edit it at once', {
      priority: 0,
      type: 'bug'
    }),
    item('rcp-k1m2', 'Keep the screen on in cook mode', { type: 'feature', parent: 'rcp-e1f2', unblocks: 2 }),
    item('rcp-n3p4', 'Scale the ingredients to the number of guests', { type: 'feature' }),
    item('rcp-q5r6', 'Remove the old print stylesheet', { priority: 3, type: 'chore' }),
    item('rcp-s7t8', 'Sort saved recipes by cooking time', { priority: 4 }),
    layout,
    item('rcp-g1h2', 'Approve sending the weekly recipe email', {
      state: 'waiting',
      ask: 'approve',
      type: 'gate',
      priority: 1
    }),
    timer,
    item('gdn-a1b2', 'Show frost dates on the planting calendar for places far from a weather station', {
      priority: 1,
      type: 'feature',
      parent: 'gdn-s9t1',
      unblocks: 1
    }),
    item('gdn-c3d4', 'Import a seed list from a spreadsheet', { parent: 'gdn-s9t1' }),
    item('gdn-e5f6', 'Order the spring seeds', { state: 'waiting', ask: 'do', type: 'gate' }),
    labels,
    item('bkc-a1b2', 'Fix the wrong time zone in the meeting invite', { type: 'bug', priority: 1 }),
    item('bkc-b2c3', 'Say how many copies the library has', {
      state: 'waiting',
      ask: 'answer',
      type: 'decision',
      priority: 3
    }),
    reminders
  ],
  epics: [
    epic('rcp-e1f2', 'Make recipes faster to cook from', 1, 4, 9),
    epic('gdn-s9t1', 'Plan the spring garden', 2, 6, 8)
  ],
  unread: [],
  sessions: [
    { workspaceId: 'ws-1', workspaceName: 'rcp-f5g6-fix-the-timer-sound-on-iphone', agent: codex, tasks: [timer] },
    { workspaceId: 'ws-3', workspaceName: 'bkc-d4e5-send-a-reminder', agent: claude, tasks: [reminders] },
    { workspaceId: 'ws-4', workspaceName: 'gdn-w1x2-print-plant-labels', agent: claude, tasks: [labels] }
  ],
  readAt: NOW - 5 * 60_000,
  revision: 1
}

/** What a search for “recipe” finds: a task in each state. */
export const results: readonly TaskItem[] = [
  images,
  layout,
  item('rcp-y3z4', 'Show the recipe rating on each card', { state: 'blocked', type: 'feature' }),
  item('rcp-u5v6', 'Import a recipe from a web page', { state: 'in_progress', assignee: claude, type: 'feature' }),
  item('rcp-w7x8', 'Translate the recipe units', { state: 'set_aside', priority: 3 }),
  item('rcp-j9k1', 'Fix the broken recipe share link', { state: 'closed', type: 'bug' })
]

const acceptance = [
  '- [x] Card photos are at most 400 px wide',
  '- [ ] The list loads in under a second on a phone',
  '- [ ] The recipe page still shows the full photo'
].join('\n')

export const detail: TaskDetail = {
  ...images,
  areaName: 'Recipes',
  can: ['claim', 'close'],
  criteria: ['The list loads in under a second on a phone', 'The recipe page still shows the full photo'],
  url: `${ADDRESS}/tasks/rcp-a1b2?workspace=w-1`,
  description:
    'Recipe cards load full-size photos, so the list takes **four seconds** on a phone.\n\n1. Serve a card-sized copy of each photo.\n2. Keep the full photo on the recipe page.',
  acceptance,
  checklist: criteriaOf(acceptance),
  question: null,
  options: [],
  steps: [],
  labels: ['speed'],
  updatedAt: NOW,
  partOf: { id: 'rcp-e1f2', title: 'Make recipes faster to cook from' },
  waitsOn: [],
  links: [{ url: 'https://recipes.example.com/', title: 'The recipe list' }],
  comments: [
    { id: 'c-2', author: mara, text: 'Cards never need more than 400 px.', at: NOW - 3 * 3600_000 },
    { id: 'c-1', author: claude, text: 'Measured it: 3.9 s, of which 3.1 s is photos.', at: NOW - 26 * 3600_000 }
  ],
  commentCount: 2
}

export const decision: TaskDetail = {
  ...detail,
  ...layout,
  can: [],
  criteria: [],
  url: `${ADDRESS}/tasks/rcp-b7c8?workspace=w-1#request`,
  description: 'The new page shows the steps next to the ingredients. Both drafts are in the design file.',
  acceptance: '',
  checklist: null,
  question: 'Which layout should recipes use?',
  options: [
    { key: 'a', label: 'Photo on top', detail: 'Looks best on a phone.', recommended: true },
    { key: 'b', label: 'Photo beside the steps', detail: 'Fits more on a laptop.', recommended: false }
  ],
  partOf: null,
  links: [],
  labels: [],
  comments: [],
  commentCount: 0
}

export const startOptions: StartOptions = {
  projects: [
    { key: 'local garden', name: 'garden-planner' },
    { key: 'local notes', name: 'notes' },
    { key: 'local recipes', name: 'recipes' },
    { key: 'local app', name: 'recipes-app' }
  ],
  areas: {
    recipes: { projectKey: 'local recipes', why: 'repository', likely: [] },
    garden: { projectKey: 'local garden', why: 'name', likely: [] }
  },
  agents: [
    { id: 'claude', name: 'Claude Code' },
    { id: 'codex', name: 'Codex' }
  ],
  agent: 'claude'
}

/** Two projects fit the Area as well, so the person says which. */
export const unclear: StartOptions = {
  ...startOptions,
  areas: { recipes: { projectKey: null, why: null, likely: ['local recipes', 'local app'] } }
}

/** One agent given four tasks together: one closed, one in hand and two to come. */
export const together: Board = {
  ...board,
  sessions: [
    {
      workspaceId: 'ws-5',
      workspaceName: 'rcp-h1j2-and-3-more',
      agent: claude,
      tasks: [
        item('rcp-h1j2', 'Fix the broken recipe share link', { state: 'closed', type: 'bug' }),
        item('rcp-u5v6', 'Import a recipe from a web page', { state: 'in_progress', assignee: claude, type: 'feature' }),
        item('rcp-k1m2', 'Keep the screen on in cook mode', { type: 'feature' }),
        item('rcp-n3p4', 'Scale the ingredients to the number of guests', { type: 'feature' })
      ]
    },
    ...board.sessions
  ]
}
