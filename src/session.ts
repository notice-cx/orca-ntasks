/** Several tasks for one agent: how many, in what order, and which belong to which project. */
import type { TaskItem } from './ntasks/source'

/**
 * One agent works through its tasks one at a time and keeps them all in one conversation, which
 * fills up. More tasks than this are better given to a second agent.
 */
export const MOST_TASKS = 10

type Orderly = Pick<TaskItem, 'ref' | 'next' | 'priority' | 'after'>

/** The most urgent first, each right after the ones among them that it comes after. */
export function inOrder<T extends Orderly>(tasks: readonly T[]): T[] {
  const byId = new Map(tasks.map((task) => [task.ref.id, task]))
  const ordered = new Set<T>()
  const seen = new Set<T>()
  const add = (task: T) => {
    // Seen and not yet added: tasks that come after each other in a circle.
    if (seen.has(task)) return
    seen.add(task)
    for (const id of task.after) {
      const first = byId.get(id)
      if (first !== undefined) add(first)
    }
    ordered.add(task)
  }
  for (const task of [...tasks].sort((a, b) => Number(b.next) - Number(a.next) || a.priority - b.priority)) add(task)
  return [...ordered]
}

/** What the tasks come after that is still open and not among them. */
export function leftOut(tasks: readonly Orderly[]): { readonly id: string; readonly after: string }[] {
  const ids = new Set(tasks.map((task) => task.ref.id))
  return tasks.flatMap((task) =>
    task.after.filter((after) => !ids.has(after)).map((after) => ({ id: task.ref.id, after }))
  )
}

export interface Session<T> {
  readonly projectKey: string
  readonly tasks: readonly T[]
}

/** One session for each project, and the tasks of Areas whose project nobody has said yet. */
export function byProject<T extends Orderly>(
  tasks: readonly T[],
  projectOf: (areaId: string) => string | null
): { readonly sessions: readonly Session<T>[]; readonly unplaced: readonly T[] } {
  const projects = new Map<string, T[]>()
  const unplaced: T[] = []
  for (const task of inOrder(tasks)) {
    const key = projectOf(task.ref.areaId)
    if (key === null) unplaced.push(task)
    else projects.set(key, [...(projects.get(key) ?? []), task])
  }
  return { sessions: [...projects].map(([projectKey, own]) => ({ projectKey, tasks: own })), unplaced }
}
