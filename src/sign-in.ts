/** One sign-in, from the address a person typed to a saved sign-in. */
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Client, Connection } from './connection'
import { originOf } from './ntasks/address'
import { NtasksError } from './ntasks/errors'
import type { Fetch } from './ntasks/http'
import { approvalUrl, checkNtasks, exchangeCode, newAttempt, register, type Attempt } from './ntasks/oauth'
import type { SignInOutcome } from './protocol'

const GIVE_UP_MS = 10 * 60_000

/** A sign-in sent to the browser. */
interface Sent {
  readonly origin: string
  readonly client: Client
  readonly redirectUri: string
  readonly url: string
  readonly attempt: Attempt
  /** Whether it asks to change tasks too. */
  readonly change: boolean
}

interface Pending {
  readonly origin: string
  readonly url: string
  readonly server: Server
  readonly ended: Promise<SignInOutcome>
  end(outcome: SignInOutcome | NtasksError): void
}

/** The page the browser shows once Ntasks sends it back. It names nothing the request carried. */
function page(response: ServerResponse, status: number, title: string, text: string): void {
  response.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    connection: 'close'
  })
  response.end(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">` +
      `<title>${title}</title><style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;` +
      `max-width:28rem;margin:20vh auto;padding:0 1.5rem}h1{font-size:1.5rem;margin:0 0 .5rem}p{margin:0}</style>` +
      `<h1>${title}</h1><p>${text}</p></html>`
  )
}

export class SignIn {
  private pending: Pending | null = null
  private outcome: Promise<SignInOutcome> = Promise.resolve({ state: 'cancelled' })

  constructor(
    private readonly connection: Connection,
    private readonly fetch: Fetch
  ) {}

  /** The sign-in waiting for its approval in the browser, or null. */
  get open(): { address: string; url: string } | null {
    return this.pending === null ? null : { address: this.pending.origin, url: this.pending.url }
  }

  /** Prepares a sign-in and returns the page where the person approves it. */
  async start(typed: string, change: boolean): Promise<string> {
    this.cancel()
    const origin = originOf(typed)
    await checkNtasks(this.fetch, origin)
    const attempt = newAttempt()
    const server = createServer()
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      // Only this computer can reach it, and the system picks a free port.
      server.listen(0, '127.0.0.1', resolve)
    })
    try {
      const redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`
      const client = (await this.connection.takeClient(origin, change)) ?? {
        id: await register(this.fetch, origin, redirectUri),
        readOnly: false
      }
      const url = approvalUrl(origin, client.id, redirectUri, attempt, change)
      this.listen(server, { origin, client, redirectUri, url, attempt, change })
      return url
    } catch (error) {
      server.close()
      throw error
    }
  }

  /** Resolves when the sign-in ends, or `pending` after `patienceMs`. */
  async wait(patienceMs: number): Promise<SignInOutcome> {
    let timer: NodeJS.Timeout | undefined
    const patience = new Promise<SignInOutcome>((resolve) => {
      timer = setTimeout(() => resolve({ state: 'pending' }), patienceMs)
    })
    try {
      return await Promise.race([this.outcome, patience])
    } finally {
      clearTimeout(timer)
    }
  }

  cancel(): void {
    this.pending?.end({ state: 'cancelled' })
  }

  private listen(server: Server, sent: Sent): void {
    let settle!: (outcome: SignInOutcome | NtasksError) => void
    const ended = new Promise<SignInOutcome>((resolve, reject) => {
      settle = (outcome) => (outcome instanceof NtasksError ? reject(outcome) : resolve(outcome))
    })
    // A panel may not be waiting when it ends; the next wait still gets the answer.
    ended.catch(() => undefined)
    const timer = setTimeout(
      () => pending.end(new NtasksError('denied', 'The sign-in was not approved in time. Connect again.')),
      GIVE_UP_MS
    )
    const pending: Pending = {
      origin: sent.origin,
      url: sent.url,
      server,
      ended,
      end: (outcome) => {
        clearTimeout(timer)
        server.close()
        if (this.pending === pending) this.pending = null
        settle(outcome)
      }
    }
    let used = false
    server.on('request', (request, response) => {
      const url = new URL(request.url ?? '/', sent.redirectUri)
      if (request.method !== 'GET' || url.pathname !== '/callback') return page(response, 404, 'Not found', '')
      // Another page in the browser can reach this port too, but cannot know the state.
      if (used || url.searchParams.get('state') !== sent.attempt.state)
        return page(response, 400, 'This link has expired', 'Go back to Orca and connect again.')
      used = true
      void this.finish(url.searchParams, sent, pending, response)
    })
    this.pending = pending
    this.outcome = ended
  }

  private async finish(
    answer: URLSearchParams,
    sent: Sent,
    pending: Pending,
    response: ServerResponse
  ): Promise<void> {
    try {
      const code = answer.get('code')
      if (code === null)
        throw new NtasksError(
          'denied',
          answer.get('error') === 'access_denied'
            ? sent.change
              ? 'You chose not to let Orca change tasks.'
              : 'You chose not to connect Ntasks.'
            : 'Ntasks did not approve the sign-in. Connect again.'
        )
      const tokens = await exchangeCode(this.fetch, sent.origin, {
        clientId: sent.client.id,
        redirectUri: sent.redirectUri,
        code,
        verifier: sent.attempt.verifier
      })
      // The person may have cancelled while Ntasks answered.
      if (this.pending !== pending) return page(response, 400, 'This sign-in was cancelled', 'Go back to Orca.')
      await this.connection.begin(sent.origin, sent.client, { ...tokens, canChange: tokens.canChange ?? sent.change })
      page(response, 200, 'Ntasks is connected', 'Go back to Orca to see your tasks.')
      pending.end({ state: 'connected' })
    } catch (error) {
      const known = error instanceof NtasksError ? error : null
      const failure =
        known === null || known.code === 'signed_out'
          ? new NtasksError('denied', 'Ntasks did not accept the sign-in. Connect again.')
          : known
      page(response, 400, 'Ntasks is not connected', failure.message)
      pending.end(failure)
    }
  }
}
