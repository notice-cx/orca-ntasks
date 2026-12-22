/** What can go wrong between the plugin and an Ntasks, as the panel tells them apart. */
export type NtasksErrorCode =
  /** What the person typed is not an address the plugin may sign in to. */
  | 'bad_address'
  /** Something answered, but it is not an Ntasks. */
  | 'not_ntasks'
  /** This Ntasks is older than the plugin needs. */
  | 'ntasks_too_old'
  /** This Ntasks no longer answers what this version of the plugin reads. */
  | 'plugin_too_old'
  /** Nothing answered. */
  | 'offline'
  /** The sign-in ended: it expired, or someone revoked it. */
  | 'signed_out'
  /** The person, or Ntasks, refused the sign-in. */
  | 'denied'
  /** Ntasks asked for fewer requests. */
  | 'busy'
  /** The task or Area is gone, or the sign-in no longer reaches it. */
  | 'not_found'
  /** Anything else Ntasks refused. */
  | 'refused'

export class NtasksError extends Error {
  constructor(
    readonly code: NtasksErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'NtasksError'
  }
}
