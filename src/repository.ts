/** Which GitHub repository a Git address or a project's folder names, as `owner/name` in lower case. */
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

const NAME = /^\/*([\w.-]+)\/([\w.-]+?)(?:\.git)?\/*$/u

/** GitHub, also by its address for SSH over port 443, or by a name given to it in an SSH config. */
const isGitHub = (host: string, ssh: boolean) =>
  /^(www\.)?github\.com$/iu.test(host) || (ssh && /^(ssh\.github\.com|github\.com-[\w-]+)$/iu.test(host))

/** Null for another host: a repository there can have the same owner and name and be another one. */
export function repositoryOf(address: string): string | null {
  const url = /^([a-z+]+):\/\/(?:[^/@]*@)?([^/:]+)(?::\d+)?\/(.*)$/iu.exec(address.trim())
  const short = url === null ? /^(?:[^/@:]*@)?([^/:]+):(.*)$/u.exec(address.trim()) : null
  const [host = '', path = ''] = url === null ? (short?.slice(1) ?? []) : url.slice(2)
  const ssh = url === null || /ssh/iu.test(url[1] ?? '')
  const [, owner, name] = isGitHub(host, ssh) ? (NAME.exec(path) ?? []) : []
  return owner === undefined || name === undefined ? null : `${owner}/${name}`.toLowerCase()
}

/** A pull request's repository, from its page's address. */
export const repositoryOfPullRequest = (url: string): string | null => repositoryOf(url.replace(/\/pull\/\d+.*$/u, ''))

export interface Remotes {
  /** Where the project was cloned from. */
  readonly origin: string | null
  /** Every remote's repository, `origin` too: a fork often names the one it came from. */
  readonly all: readonly string[]
}

/** The remotes in the text of a Git config. Nothing else in it is kept: an address can hold a password. */
export function remotesIn(config: string): Remotes {
  const found = new Map<string, string>()
  let remote: string | null = null
  for (const line of config.split(/\r?\n/u)) {
    const section = /^\s*\[(.*)\]\s*$/u.exec(line)?.[1]
    if (section !== undefined) remote = /^remote\s+"(.+)"$/iu.exec(section.trim())?.[1] ?? null
    const address = /^\s*url\s*=\s*"?([^"]+?)"?\s*$/iu.exec(line)?.[1]
    if (remote === null || address === undefined || found.has(remote)) continue
    const repository = repositoryOf(address)
    if (repository !== null) found.set(remote, repository)
  }
  return { origin: found.get('origin') ?? null, all: [...new Set(found.values())] }
}

/** Null when the folder has no Git config this program can read. */
export async function remotesAt(folder: string): Promise<Remotes | null> {
  try {
    return remotesIn(await readFile(join(await gitFolder(folder), 'config'), 'utf8'))
  } catch {
    return null
  }
}

/** A worktree and a submodule hold a file that says where their Git folder is. */
async function gitFolder(folder: string): Promise<string> {
  const git = join(folder, '.git')
  let pointer: string
  try {
    pointer = await readFile(git, 'utf8')
  } catch (error) {
    if ((error as { code?: string }).code !== 'EISDIR') throw error
    return git
  }
  const own = resolve(dirname(git), /^gitdir:\s*(.+?)\s*$/mu.exec(pointer)?.[1] ?? '')
  // A worktree's own folder names the one it shares, which has the remotes.
  const shared = await readFile(join(own, 'commondir'), 'utf8').catch(() => '.')
  return resolve(own, shared.trim())
}
