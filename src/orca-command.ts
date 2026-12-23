/**
 * Starts an agent with Orca's own `orca` command, which opens it as Orca's new agent tab does: as a
 * chat or in a terminal, as the person chose in Orca. The calls Orca gives a plugin always open a
 * terminal, and do not say what the person chose.
 */
import { execFile } from 'node:child_process'

/** On Linux, `orca` can be the screen reader of that name. */
const COMMAND = process.platform === 'linux' ? 'orca-ide' : 'orca'
/**
 * What the Orca that answers must be able to do. Together these mean that the person's choice is
 * followed, and that a refusal comes before anything is started.
 */
const NEEDED = [
  'agent.launch.v2',
  'agent.launch.local-presentation.v1',
  'agent.launch.prompt-carry.v1',
  'agent.launch.replay-required.v1'
]
const STATUS_MS = 10_000

export interface NewAgent {
  readonly projectId: string
  readonly name: string
  readonly agent: string
  readonly prompt: string
  /** Shows the workspace in Orca once it is made. */
  readonly open: boolean
}

export type Launch =
  /** With the ids Orca may list the workspace by. */
  | { readonly kind: 'started'; readonly workspaceIds: readonly [string, ...string[]] }
  /** Nothing was started, so starting it another way is safe. */
  | { readonly kind: 'refused'; readonly why: string }
  /** The agent may be running, so it must not be started again. */
  | { readonly kind: 'unconfirmed'; readonly why: string | null }

interface Reply {
  readonly ok?: boolean
  readonly result?: {
    readonly runtime?: { readonly reachable?: boolean; readonly capabilities?: readonly string[] }
    readonly worktree?: { readonly identity?: { readonly key?: string } }
    readonly launch?: { readonly worktreeId?: string }
  }
  readonly error?: { readonly code?: string; readonly message?: string; readonly data?: { readonly cause?: string } }
}

export async function launch({ projectId, name, agent, prompt, open }: NewAgent): Promise<Launch> {
  const runtime = (await run(['status', '--json'], STATUS_MS))?.result?.runtime
  if (runtime?.reachable !== true) return { kind: 'refused', why: `the ${COMMAND} command does not reach Orca` }
  if (!NEEDED.every((one) => runtime.capabilities?.includes(one)))
    return { kind: 'refused', why: 'this version of Orca cannot do it' }
  // Without `--surface`, which would decide for the person. The rest is what Orca does for a plugin.
  const reply = await run([
    ...['worktree', 'create', '--repo', `id:${projectId}`, '--name', name, '--no-parent', '--setup', 'inherit'],
    ...['--agent', agent, '--prompt', prompt, ...(open ? ['--activate'] : []), '--json']
  ])
  const { ok, result, error } = reply ?? {}
  const id = result?.launch?.worktreeId
  if (ok === true && id !== undefined) {
    const key = result?.worktree?.identity?.key
    return { kind: 'started', workspaceIds: key === undefined ? [id] : [`identity:${key}`, id] }
  }
  if (error?.code !== undefined && error.code !== 'agent_session_operation_unknown')
    return { kind: 'refused', why: error.message ?? error.code }
  const why = error?.data?.cause ?? ''
  // Often a code and no sentence.
  return { kind: 'unconfirmed', why: why.includes(' ') ? why : null }
}

/** The command's answer, which a refusal has too. Null when there is none: no such command, or it was cut off. */
function run(args: readonly string[], timeout = 0): Promise<Reply | null> {
  return new Promise((resolve) => {
    execFile(COMMAND, args, { timeout, windowsHide: true }, (_, printed) => {
      try {
        resolve(JSON.parse(printed) as Reply | null)
      } catch {
        resolve(null)
      }
    })
  })
}
