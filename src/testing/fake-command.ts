/**
 * Orca's `orca` command, for tests: a program that answers as Orca's does and starts nothing. While
 * one is in place no other program is found by its name, so a test never reaches an Orca that runs.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const READY = {
  ok: true,
  result: {
    runtime: {
      reachable: true,
      capabilities: [
        'agent.launch.v2',
        'agent.launch.local-presentation.v1',
        'agent.launch.prompt-carry.v1',
        'agent.launch.replay-required.v1'
      ]
    }
  }
}
/** `#` is the number of the start, from 1. */
const STARTED = {
  ok: true,
  result: {
    worktree: { id: 'p-1::/w/#', identity: { key: 'wt-#' } },
    launch: { outcome: { kind: 'structured' }, worktreeId: 'p-1::/w/#' }
  }
}
const PROGRAM = `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs')
const [first, ...rest] = process.argv.slice(2)
const read = (name) => readFileSync(__dirname + '/' + name, 'utf8')
appendFileSync(__dirname + '/calls', JSON.stringify([first, ...rest]) + '\\n')
const starts = read('calls').split('\\n').filter((line) => line.startsWith('["worktree"')).length
const answer = JSON.stringify(JSON.parse(read('answers'))[first])
process.stdout.write(answer.replaceAll('#', starts))
process.exitCode = JSON.parse(answer).ok ? 0 : 1
`

interface Answers {
  readonly status?: object
  readonly start?: object
  /** Whether a start leaves a workspace behind. */
  readonly makes?: boolean
}

export class FakeCommand {
  private readonly folder = mkdtempSync(join(tmpdir(), 'orca-command-'))
  private readonly path = process.env.PATH
  private makes = false

  constructor() {
    process.env.PATH = this.folder
  }

  /** Installs the command. Before that there is none. */
  install({ status = READY, start = STARTED, makes = true }: Answers = {}): void {
    this.makes = makes
    writeFileSync(join(this.folder, 'answers'), JSON.stringify({ status, worktree: start }))
    for (const name of ['orca', 'orca-ide']) writeFileSync(join(this.folder, name), PROGRAM, { mode: 0o755 })
  }

  /** What it was called with to start agents. */
  starts(): string[][] {
    const calls = join(this.folder, 'calls')
    if (!existsSync(calls)) return []
    const all = readFileSync(calls, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as string[])
    return all.filter(([first]) => first === 'worktree')
  }

  /** The workspaces it made, as Orca lists them to a plugin. */
  made(): { id: string; name: string }[] {
    if (!this.makes) return []
    return this.starts().map((args, index) => ({
      id: `identity:wt-${index + 1}`,
      name: args[args.indexOf('--name') + 1] ?? ''
    }))
  }

  remove(): void {
    process.env.PATH = this.path
    rmSync(this.folder, { recursive: true, force: true })
  }
}
