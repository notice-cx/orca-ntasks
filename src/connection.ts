/** The one Ntasks this Orca is signed in to. */
import type { OrcaWorkerApi } from 'orca/worker'
import type { Session } from './ntasks/api'
import { NtasksError } from './ntasks/errors'
import type { Fetch } from './ntasks/http'
import { renew, revoke, type Tokens } from './ntasks/oauth'

/** The only place a token is ever written. */
const SECRET = 'sign-in'
const ADDRESS = 'address'
const CLIENTS = 'clients'
/** An access token this close to its end is renewed first. */
const EARLY_MS = 60_000

/** The plugin as an Ntasks registered it. */
export interface Client {
  readonly id: string
  /** Registered by version 0.1.0 to read only: Ntasks refuses it a sign-in that asks for more. */
  readonly readOnly: boolean
}

/** By the address of each Ntasks. */
type Clients = Record<string, string | { readonly id: string; readonly readOnly: boolean }>

interface SignedIn extends Tokens {
  readonly origin: string
  readonly clientId: string
}

function parsed(stored: string | null): SignedIn | null {
  if (stored === null) return null
  try {
    const value = JSON.parse(stored) as SignedIn
    return typeof value.origin === 'string' && typeof value.accessToken === 'string' ? value : null
  } catch {
    return null
  }
}

export class Connection {
  private signedIn: Promise<SignedIn | null> | null = null
  private renewal: Promise<SignedIn> | null = null

  constructor(
    private readonly orca: Pick<OrcaWorkerApi, 'secrets' | 'storage' | 'host'>,
    private readonly fetch: Fetch,
    /** Told after someone signs in, and after a sign-in is gone. */
    private readonly changed: () => void = () => undefined
  ) {}

  /** The address last connected to, and whether its sign-in ended without the person ending it. */
  async read(): Promise<
    | { address: string; state: 'connected'; canChange: boolean }
    | { address: string; state: 'signed_out' | 'not_connected' }
  > {
    const now = await this.current()
    if (now !== null) return { address: now.origin, state: 'connected', canChange: now.canChange === true }
    const last = (await this.orca.storage.get(ADDRESS)) as { origin?: string; ended?: boolean } | null
    return { address: last?.origin ?? '', state: last?.ended === true ? 'signed_out' : 'not_connected' }
  }

  async canKeepSecrets(): Promise<boolean> {
    return (await this.orca.host.call('secrets.protection')).status === 'os-keyring'
  }

  /**
   * The client this Orca registered at an Ntasks before, taken out until a sign-in with it works:
   * one that Ntasks has since removed is then registered afresh on the next try. Null when there is
   * none that may ask for this sign-in.
   */
  async takeClient(origin: string, change: boolean): Promise<Client | null> {
    const { [origin]: kept, ...others } = await this.clients()
    if (kept === undefined) return null
    await this.orca.storage.set(CLIENTS, others)
    // Version 0.1.0 kept the id alone.
    const client = typeof kept === 'string' ? { id: kept, readOnly: true } : kept
    return change && client.readOnly ? null : client
  }

  async begin(origin: string, client: Client, tokens: Tokens): Promise<void> {
    const before = await this.current()
    await this.save({ origin, clientId: client.id, ...tokens })
    await this.orca.storage.set(ADDRESS, { origin, ended: false })
    await this.orca.storage.set(CLIENTS, { ...(await this.clients()), [origin]: { ...client } })
    this.changed()
    // Signing in again replaces the earlier sign-in, so it must not stay usable at Ntasks.
    if (before?.refreshToken)
      await revoke(this.fetch, before.origin, before.clientId, before.refreshToken).catch(() => false)
  }

  /** Removes the sign-in from Orca, then tells Ntasks. Returns whether Ntasks heard. */
  async end(): Promise<boolean> {
    await this.renewal?.catch(() => undefined)
    const last = await this.current()
    await this.forget(false)
    if (last === null) return true
    if (last.refreshToken === null) return false
    return revoke(this.fetch, last.origin, last.clientId, last.refreshToken).catch(() => false)
  }

  /** A session for the API, or null when nobody is signed in. */
  async session(): Promise<Session | null> {
    const now = await this.current()
    if (now === null) return null
    return {
      origin: now.origin,
      accessToken: (renewed) => this.accessToken(now.origin, renewed === true),
      ended: async () => {
        if ((await this.current())?.origin === now.origin) await this.forget(true)
      }
    }
  }

  private async accessToken(origin: string, renewed: boolean): Promise<string> {
    const now = await this.current()
    // Someone connected to another Ntasks meanwhile: its token must not go to the earlier one.
    if (now?.origin !== origin) throw new NtasksError('signed_out', 'Your sign-in to Ntasks ended.')
    if (!renewed && now.expiresAt - EARLY_MS > Date.now()) return now.accessToken
    return (await this.renewed(now)).accessToken
  }

  /**
   * One renewal at a time, saved before anything uses it. Ntasks accepts each refresh token once
   * and ends the sign-in when it sees one again.
   */
  private renewed(from: SignedIn): Promise<SignedIn> {
    this.renewal ??= (async () => {
      try {
        const latest = (await this.current()) ?? from
        // Another request renewed it between this one's refusal and now.
        if (latest.accessToken !== from.accessToken) return latest
        if (latest.refreshToken === null) throw new NtasksError('signed_out', 'Your sign-in to Ntasks ended.')
        const tokens = await renew(this.fetch, latest.origin, latest.clientId, latest.refreshToken)
        const next = { ...latest, ...tokens, canChange: tokens.canChange ?? latest.canChange }
        await this.save(next)
        return next
      } catch (error) {
        if (error instanceof NtasksError && error.code === 'signed_out') await this.forget(true)
        throw error
      } finally {
        this.renewal = null
      }
    })()
    return this.renewal
  }

  private async forget(ended: boolean): Promise<void> {
    const last = await this.current()
    await this.orca.secrets.delete(SECRET)
    this.signedIn = Promise.resolve(null)
    if (last !== null) await this.orca.storage.set(ADDRESS, { origin: last.origin, ended })
    this.changed()
  }

  private async save(next: SignedIn): Promise<void> {
    // Kept in memory even if Orca cannot write it, so a renewed sign-in lasts at least this run.
    this.signedIn = Promise.resolve(next)
    await this.orca.secrets.set(SECRET, JSON.stringify(next))
  }

  private current(): Promise<SignedIn | null> {
    this.signedIn ??= this.orca.secrets.get(SECRET).then(parsed)
    return this.signedIn
  }

  private async clients(): Promise<Clients> {
    return ((await this.orca.storage.get(CLIENTS)) as Clients | null) ?? {}
  }
}
