/** The words the panel uses for what Ntasks stores as codes. */
import type { Ask, TaskItem, TaskState } from './ntasks/source'

const PRIORITIES = ['Top', 'High', 'Normal', 'Low', 'Lowest']
export const priorityName = (priority: number) => PRIORITIES[priority] ?? 'Normal'

export const STATES: Record<TaskState, string> = {
  open: 'Open',
  ready: 'Ready to start',
  waiting: 'Waiting for you',
  in_progress: 'In progress',
  blocked: 'Not ready yet',
  set_aside: 'Set aside',
  closed: 'Closed'
}

/**
 * Where a task stands. One started from this Orca stays ready in Ntasks until its agent claims it,
 * and must not look like one still to start.
 */
export const stateWord = (state: TaskState, started: boolean): string =>
  started && state === 'ready' ? 'Started, not claimed yet' : STATES[state]

export const ASKS: Record<Ask, string> = {
  approve: 'Needs your approval',
  choose: 'Needs your choice',
  answer: 'Needs your answer',
  do: 'Needs you to do something'
}

/** The line under a task's title in a list. */
export function rowNote(item: TaskItem, tab: 'ready' | 'waiting' | 'search'): string {
  const notes = [item.ref.id]
  if (tab === 'ready' && item.next) notes.unshift('Next')
  if (tab === 'waiting' && item.ask !== null) notes.unshift(ASKS[item.ask])
  if (tab === 'search') notes.push(STATES[item.state])
  if (tab !== 'waiting' && item.priority < 2) notes.push(`${priorityName(item.priority)} priority`)
  if (tab === 'search' && item.state === 'in_progress' && item.assignee !== null) notes.push(item.assignee)
  return notes.join(' · ')
}
