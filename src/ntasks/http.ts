import { NtasksError } from './errors'

/** The part of `fetch` the client uses, so tests can stand in for the network. */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>

const TIMEOUT_MS = 20_000

/**
 * One request that never follows a redirect: the plugin sends the sign-in only to the address the
 * person entered, never to wherever that address points next.
 */
export async function send(fetch: Fetch, url: string, init: RequestInit = {}): Promise<Response> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
  try {
    return await fetch(url, { ...init, redirect: 'manual', signal })
  } catch (error) {
    if (init.signal?.aborted) throw error
    throw new NtasksError('offline', `${new URL(url).host} did not answer.`)
  }
}

/** A JSON object body, or null for anything else. */
export async function jsonObject(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await response.json()
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}
