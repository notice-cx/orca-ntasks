/**
 * Starts the worker in the program Orca itself runs workers in. `mountWorker` cannot show that a
 * worker starts: it gives the worker a stand-in for `orca`, and in Orca a worker that imports
 * `orca` for more than its types is refused.
 */
import { fork } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { assert, test } from 'orca/testing'

interface Message {
  readonly kind: 'req' | 'res' | 'evt' | 'cancel'
  readonly id?: number
  readonly event?: string
  readonly method?: string
  readonly params?: unknown
  readonly payload?: unknown
  readonly result?: unknown
  readonly error?: unknown
}

const root = fileURLToPath(new URL('..', import.meta.url))
const manifest = JSON.parse(readFileSync(`${root}/orca-plugin.json`, 'utf8')) as {
  readonly id: string
  readonly main: string
  readonly capabilities: readonly { readonly kind: string }[]
  readonly contributes: Record<'panels' | 'statusBarItems', readonly { readonly id: string }[]>
}
/** What the panel asks as soon as it opens. */
const firstQuestion = {
  name: 'connection.read',
  input: {},
  panel: { id: 'panel-1', surface: 'panel', contributionId: manifest.contributes.panels[0]?.id }
}
/** In the same Orca as the test kit. */
const PROGRAM = fileURLToPath(new URL('../../../out/main/plugin-host-entry.js', import.meta.resolve('orca/testing')))

test('starts in the program Orca runs workers in, and says nobody is connected', async () => {
  // Without the test kit's loader, which is what lets `orca` be imported here.
  const worker = fork(PROGRAM, [], { execArgv: [], serialization: 'advanced', stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
  const send = (message: object) => worker.send({ orca: 1, ...message })
  let printed = ''
  let late: NodeJS.Timeout | undefined
  worker.stdout?.on('data', (text) => (printed += String(text)))
  worker.stderr?.on('data', (text) => (printed += String(text)))
  try {
    const statusBar: unknown[] = []
    const answer = await new Promise<unknown>((resolve, reject) => {
      // As long as Orca waits.
      late = setTimeout(() => reject(new Error(`The worker did not answer in 10 seconds. ${printed}`)), 10_000)
      worker.on('error', reject)
      worker.on('exit', (code) => reject(new Error(`The worker stopped with code ${code}. ${printed}`)))
      worker.on('message', (message: Message) => {
        if (message.event === 'fatal') reject(new Error((message.payload as { error: string }).error))
        if (message.event === 'ready') send({ kind: 'req', id: 1, method: 'panel.request', params: firstQuestion })
        if (message.kind === 'res' && message.id === 1) resolve(message.error ?? message.result)
        if (message.kind !== 'req') return
        // A new installation: nothing stored, and no sign-in.
        if (message.method === 'statusBar.update') statusBar.push(message.params)
        send({ kind: 'res', id: message.id, result: message.method === 'statusBar.update' ? { ok: true } : { value: null } })
      })
      send({
        kind: 'evt',
        event: 'init',
        payload: {
          pluginId: `notice-cx.${manifest.id}`,
          pluginRoot: root,
          mainEntry: manifest.main,
          grantedCapabilities: manifest.capabilities.map(({ kind }) => kind)
        }
      })
    })
    assert.deepEqual(answer, { ok: true, value: { address: '', state: 'not_connected' } })
    assert.deepEqual(statusBar, [{ id: manifest.contributes.statusBarItems[0]?.id, visible: false }])
  } finally {
    clearTimeout(late)
    worker.kill()
  }
})
