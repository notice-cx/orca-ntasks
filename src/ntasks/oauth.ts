/**
 * Signing in to an Ntasks as its docs describe for an AI agent: the plugin registers itself, the
 * person approves it on Ntasks's own page and picks the Areas it may read, and the plugin gets a
 * token for those Areas. https://ntasks.notice.cx/docs/sign-in
 */
import { createHash, randomBytes } from 'node:crypto'
import { NtasksError } from './errors'
import { jsonObject, send, type Fetch } from './http'

/** The name the approval page and Ntasks's list of connected agents show. */
export const CLIENT_NAME = 'Ntasks for Orca'
/** `offline_access` renews the sign-in without the browser; it adds no permission. */
const READ = 'tasks:read offline_access'
const CHANGE = 'tasks:read tasks:write offline_access'

/** The Ntasks HTTP API version that has every route and parameter `api.ts` uses. */
export const API_VERSION = 59

export interface Tokens {
  readonly accessToken: string
  readonly refreshToken: string | null
  /** When the access token stops working, in milliseconds since the Unix epoch. */
  readonly expiresAt: number
  /** Whether Ntasks said this sign-in may change tasks, or null when it did not say. */
  readonly canChange: boolean | null
}

const resourceOf = (origin: string) => `${origin}/api/mcp`

/** Checks, before anyone signs in, that an Ntasks this plugin can read answers at `origin`. */
export async function checkNtasks(fetch: Fetch, origin: string): Promise<void> {
  const notNtasks = () => new NtasksError('not_ntasks', `There is no Ntasks at ${new URL(origin).host}.`)
  const response = await send(fetch, `${origin}/api/version`)
  if (response.status >= 500) throw new NtasksError('offline', `${new URL(origin).host} is not working right now.`)
  const body = response.ok ? await jsonObject(response) : null
  if (typeof body?.version !== 'number') throw notNtasks()
  if (body.version < API_VERSION)
    throw new NtasksError('ntasks_too_old', 'This Ntasks is too old for the plugin. Update Ntasks, then connect again.')
  if (typeof body.oldest === 'number' && body.oldest > API_VERSION)
    throw new NtasksError('plugin_too_old', 'This Ntasks is newer than the plugin can read. Update the plugin.')
  // An Ntasks reached at a second address signs people in at its own one only.
  const metadata = await send(fetch, `${origin}/.well-known/oauth-protected-resource/api/mcp`)
  const resource = metadata.ok ? (await jsonObject(metadata))?.resource : undefined
  if (typeof resource !== 'string')
    throw new NtasksError('refused', 'Sign-in is not set up on this Ntasks yet. Open it in a browser to set it up.')
  if (resource !== resourceOf(origin)) {
    let own = 'its own address'
    try {
      own = new URL(resource).origin
    } catch {
      // Not an address: the sentence below still says what is wrong.
    }
    throw new NtasksError('bad_address', `This Ntasks signs people in at ${own}. Enter that address.`)
  }
}

/**
 * Registers the plugin with an Ntasks and returns its client id. The client is public: it has no
 * secret. The scope here is the most it may ever ask for; each sign-in asks for its own.
 */
export async function register(fetch: Fetch, origin: string, redirectUri: string): Promise<string> {
  const response = await send(fetch, `${origin}/api/auth/oauth2/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: CLIENT_NAME,
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      scope: CHANGE
    })
  })
  if (response.status === 429)
    throw new NtasksError('busy', 'Ntasks is taking no new connections right now. Try again in a minute.')
  const clientId = response.ok ? (await jsonObject(response))?.client_id : undefined
  if (typeof clientId !== 'string') throw new NtasksError('refused', 'Ntasks refused to register the plugin.')
  return clientId
}

/** One sign-in's secret (PKCE) and the value that ties the browser's answer to it. */
export interface Attempt {
  readonly verifier: string
  readonly state: string
}

export const newAttempt = (): Attempt => ({
  verifier: randomBytes(32).toString('base64url'),
  state: randomBytes(32).toString('base64url')
})

/** The page where the person approves the plugin: to read tasks, or with `change` to change them too. */
export function approvalUrl(
  origin: string,
  clientId: string,
  redirectUri: string,
  attempt: Attempt,
  change: boolean
): string {
  const url = new URL('/api/auth/oauth2/authorize', origin)
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: change ? CHANGE : READ,
    state: attempt.state,
    code_challenge: createHash('sha256').update(attempt.verifier).digest('base64url'),
    code_challenge_method: 'S256',
    resource: resourceOf(origin),
    // Always shows the page, so connecting again can change the Areas.
    prompt: 'consent'
  }).toString()
  return url.href
}

async function token(fetch: Fetch, origin: string, form: Record<string, string>, now: number): Promise<Tokens> {
  const response = await send(fetch, `${origin}/api/auth/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...form, resource: resourceOf(origin) }).toString()
  })
  if (response.status === 429) throw new NtasksError('busy', 'Ntasks asked to slow down. Try again in a minute.')
  if (response.status >= 500) throw new NtasksError('offline', `${new URL(origin).host} is not working right now.`)
  const body = await jsonObject(response)
  // Only Ntasks's own refusal ends a sign-in: a page some other server put in between does not.
  if (typeof body?.error === 'string') throw new NtasksError('signed_out', 'Your sign-in to Ntasks ended.')
  if (!response.ok || typeof body?.access_token !== 'string')
    throw new NtasksError('offline', `${new URL(origin).host} gave an answer the plugin cannot read.`)
  const seconds = typeof body.expires_in === 'number' ? body.expires_in : 3600
  return {
    accessToken: body.access_token,
    refreshToken: typeof body.refresh_token === 'string' ? body.refresh_token : null,
    expiresAt: now + seconds * 1000,
    canChange: typeof body.scope === 'string' ? body.scope.split(' ').includes('tasks:write') : null
  }
}

export const exchangeCode = (
  fetch: Fetch,
  origin: string,
  sent: { clientId: string; redirectUri: string; code: string; verifier: string },
  now = Date.now()
): Promise<Tokens> =>
  token(
    fetch,
    origin,
    {
      grant_type: 'authorization_code',
      client_id: sent.clientId,
      redirect_uri: sent.redirectUri,
      code: sent.code,
      code_verifier: sent.verifier
    },
    now
  )

export async function renew(
  fetch: Fetch,
  origin: string,
  clientId: string,
  refreshToken: string,
  now = Date.now()
): Promise<Tokens> {
  const next = await token(
    fetch,
    origin,
    { grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken },
    now
  )
  return { ...next, refreshToken: next.refreshToken ?? refreshToken }
}

/** Ends the sign-in at Ntasks. True once Ntasks says so. */
export async function revoke(fetch: Fetch, origin: string, clientId: string, refreshToken: string): Promise<boolean> {
  const response = await send(fetch, `${origin}/api/auth/oauth2/revoke`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      token: refreshToken,
      token_type_hint: 'refresh_token'
    }).toString()
  })
  return response.ok
}
