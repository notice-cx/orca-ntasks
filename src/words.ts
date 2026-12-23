/** The words the panel uses for what Ntasks stores as codes. */
import type { Why } from './match'
import type { Ask, TaskDetail, TaskState } from './ntasks/source'

const PRIORITIES = ['Top', 'High', 'Normal', 'Low', 'Lowest']
export const priorityName = (priority: number) => PRIORITIES[priority] ?? 'Normal'

export const STATES: Record<TaskState, string> = {
  open: 'Open',
  ready: 'Ready',
  waiting: 'Waiting for you',
  in_progress: 'In progress',
  blocked: 'Not ready yet',
  set_aside: 'Set aside',
  closed: 'Closed'
}

export const KINDS = {
  task: 'Task',
  bug: 'Bug',
  feature: 'Feature',
  epic: 'Epic',
  decision: 'Decision',
  approval: 'Approval',
  steps: 'Steps for you',
  chore: 'Chore',
  other: 'Task'
} as const
export type Kind = keyof typeof KINDS

/**
 * Where a task stands. One started from this Orca stays ready in Ntasks until its agent claims it,
 * and must not look like one still to start.
 */
export const stateWord = (state: TaskState, started: boolean): string =>
  started && state === 'ready' ? 'Started, not claimed yet' : STATES[state]

export const ASKS: Record<Ask, string> = {
  approve: 'Your approval',
  choose: 'Your choice',
  answer: 'Your answer',
  do: 'Your steps'
}

/** The button that opens a request in Ntasks: what the person does on the page it opens. */
export function answerIn({ ask, steps }: Pick<TaskDetail, 'ask' | 'steps'>): string {
  if (ask === 'approve') return 'Approve in Ntasks'
  if (ask === 'choose') return 'Choose in Ntasks'
  if (ask === 'do') return steps.length > 0 ? 'See steps in Ntasks' : 'Mark done in Ntasks'
  return 'Answer in Ntasks'
}

export const count = (number: number, one: string, many = `${one}s`) => `${number} ${number === 1 ? one : many}`

/** Why a project was picked for an Area. */
export const WHY: Record<Why, (area: string) => string> = {
  chosen: (area) => `Your choice for ${area}`,
  repository: (area) => `Same repository as ${area}`,
  name: (area) => `Same name as ${area}`
}
