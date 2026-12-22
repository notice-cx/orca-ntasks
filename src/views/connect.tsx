import { Box, Button, Callout, Field, Heading, Input, Link, read, Row, set, Stack, Text, type OrcaNode } from 'orca'
import type { Connection } from '../protocol'
import {
  address,
  cancelSignIn,
  connect,
  connectFailure,
  connecting,
  disconnect,
  notRevoked,
  openApproval,
  showConnection
} from '../state'
import { Logo, StateSymbol } from './marks'
import { Back, Problem, Quiet } from './parts'

const host = (origin: string) => origin.replace(/^https?:\/\//u, '')

export const TooOldView = () => (
  <Quiet
    mark={<StateSymbol name="blocked" size={24} />}
    title="Update Orca to use Ntasks"
    note="This Orca cannot create workspaces for a plugin."
  />
)

function Failure() {
  const failure = read(connectFailure)
  return failure === null ? null : <Problem message={failure.message} />
}

/** The mark, what the screen is for in a line, and the one thing to do. */
const Welcome = ({ title, note, children }: { title: string; note: string; children?: OrcaNode }) => (
  <Box gap="lg" paddingY="lg">
    <Box align="center" gap="sm">
      <Logo />
      <Heading>{title}</Heading>
      <Text muted size="sm">
        {note}
      </Text>
    </Box>
    {children}
  </Box>
)

function AddressForm({ again }: { again: boolean }) {
  const busy = read(connecting)
  const submit = () => void connect(false)
  return (
    <Stack gap="sm" align="stretch">
      <Field label="Ntasks address" required>
        <Input
          label="Ntasks address"
          labelHidden
          placeholder="https://ntasks.example.com"
          value={read(address)}
          onChange={(value) => set(address, value)}
          onSubmit={submit}
          disabled={busy}
        />
      </Field>
      <Button variant="solid" tone="accent" onPress={submit} disabled={busy || read(address).trim() === ''}>
        {busy ? 'Connecting…' : again ? 'Sign in again' : 'Continue'}
      </Button>
    </Stack>
  )
}

const SigningIn = ({ to }: { to: string }) => (
  <Welcome title="Approve in your browser" note="Choose the Areas to show here.">
    <Stack gap="xs" align="stretch">
      <Button variant="solid" tone="accent" icon="open-external" onPress={() => openApproval()}>
        Open {host(to)}
      </Button>
      <Button variant="ghost" onPress={() => void cancelSignIn()}>
        Cancel
      </Button>
    </Stack>
  </Welcome>
)

const Connected = ({ now }: { now: Extract<Connection, { state: 'connected' }> }) => (
  <Stack gap="md">
    <Back onPress={() => set(showConnection, false)} />
    <Welcome
      title={host(now.address)}
      note={now.canChange ? 'Orca can read and change your tasks.' : 'Orca can read your tasks.'}
    >
      <Stack gap="xs" align="stretch">
        <Failure />
        <Button variant="outline" onPress={() => void connect(now.canChange)} disabled={read(connecting)}>
          Change Areas
        </Button>
        <Button variant="outline" onPress={() => void connect(!now.canChange)} disabled={read(connecting)}>
          {now.canChange ? 'Only read tasks' : 'Let Orca change tasks'}
        </Button>
        <Button variant="ghost" onPress={() => void disconnect()}>
          Disconnect
        </Button>
      </Stack>
    </Welcome>
  </Stack>
)

export function ConnectView({ now }: { now: Exclude<Connection, { state: 'orca_too_old' }> }) {
  if (now.state === 'signing_in') return <SigningIn to={now.address} />
  if (now.state === 'connected') return <Connected now={now} />
  const ended = now.state === 'signed_out'
  return (
    <Welcome
      title={ended ? 'Your sign-in ended' : 'Connect to Ntasks'}
      note={ended ? `Sign in to ${host(now.address)} again.` : 'Your tasks, and an agent to start on each.'}
    >
      <Stack gap="md">
        {read(notRevoked) ? (
          <Callout tone="warning" icon="warning">
            <Text>
              Orca removed the sign-in but could not tell Ntasks. Remove “Ntasks for Orca” from the connected agents in
              Ntasks too.
            </Text>
          </Callout>
        ) : null}
        <Failure />
        <AddressForm again={ended} />
        {ended ? null : (
          <Row justify="center">
            <Text muted size="sm">
              New to Ntasks? <Link href="https://ntasks.notice.cx/docs/install-with-an-agent">Set up your own</Link>
            </Text>
          </Row>
        )}
      </Stack>
    </Welcome>
  )
}
