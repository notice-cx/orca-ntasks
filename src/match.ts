/**
 * Which Orca project an Area's tasks belong to. It answers only when one project fits and nothing
 * speaks against it: an agent started in the wrong project works in the wrong code.
 */
import type { Remotes } from './repository'

export interface Project {
  readonly key: string
  readonly name: string
  /** Null when it could not be read, as for a project on another computer. */
  readonly remotes: Remotes | null
}

export interface AreaFacts {
  readonly name: string
  readonly key: string
  /** The repositories its finished work went to. Null when Ntasks did not say, so nothing is certain. */
  readonly shipped: readonly string[] | null
}

/** What the project was picked by: the person, the repository of finished work, or an equal name. */
export type Why = 'chosen' | 'repository' | 'name'

export interface Match {
  /** Null when only the person can tell. */
  readonly projectKey: string | null
  readonly why: Why | null
  /** The projects to offer first when it cannot tell. */
  readonly likely: readonly string[]
}

const plain = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')

/** The project of an Area the person has chosen none for. */
export function matchProject({ name, key, shipped }: AreaFacts, projects: readonly Project[]): Match {
  const went = shipped ?? []
  const cloned = projects.filter(({ remotes }) => went.includes(remotes?.origin ?? ''))
  const related = projects.filter(({ remotes }) => remotes?.all.some((one) => went.includes(one)))
  // A clone of the repository is a better match than a fork that names it.
  const same = cloned.length > 0 ? cloned : related
  if (went.length === 1 && same.length === 1 && same[0] !== undefined)
    return { projectKey: same[0].key, why: 'repository', likely: [] }

  const names = new Set([plain(name), plain(key)].filter((one) => one !== ''))
  const named = projects.filter(
    (project) => names.has(plain(project.name)) || names.has(plain(project.remotes?.origin?.split('/')[1] ?? ''))
  )
  // A project of that name whose code is known to be elsewhere is another project.
  const possible = named.filter(({ remotes }) => went.length === 0 || remotes === null)
  if (shipped !== null && related.length === 0 && possible.length === 1 && possible[0] !== undefined)
    return { projectKey: possible[0].key, why: 'name', likely: [] }
  return { projectKey: null, why: null, likely: [...new Set([...same, ...related, ...named])].map((one) => one.key) }
}
