import { NtasksError } from './errors'

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * The origin of the Ntasks a person typed, such as `https://ntasks.example.com`. A pasted page
 * address works too. Plain http is accepted only on this computer: anywhere else it would send the
 * sign-in across the network unencrypted.
 */
export function originOf(typed: string): string {
  const text = typed.trim()
  if (text === '') throw new NtasksError('bad_address', 'Enter the address of your Ntasks.')
  const host = text.split(/[/?#]/u, 1)[0] ?? ''
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//iu.test(text)
    ? ''
    : LOOPBACK.has(host.replace(/:\d+$/u, '').toLowerCase())
      ? 'http://'
      : 'https://'
  let url: URL
  try {
    url = new URL(scheme + text)
  } catch {
    throw new NtasksError('bad_address', 'That is not a web address. Try one like https://ntasks.example.com.')
  }
  if (url.username !== '' || url.password !== '')
    throw new NtasksError('bad_address', 'Leave the user name and password out of the address.')
  if (url.protocol === 'https:') return url.origin
  if (url.protocol === 'http:' && LOOPBACK.has(url.hostname)) return url.origin
  throw new NtasksError('bad_address', 'Use an https address. Only an Ntasks on this computer can use http.')
}
