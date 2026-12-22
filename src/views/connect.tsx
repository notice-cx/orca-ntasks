import { Button, Callout, EmptyState, Field, Heading, Input, Link, read, Row, set, Stack, Text } from 'orca'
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

const host = (origin: string) => origin.replace(/^https?:\/\//u, '')

export const TooOldView = () => (
  <EmptyState
    icon="warning"
    title="Update Orca to use Ntasks"
    description="This Orca cannot create workspaces for a plugin. Update it, then open this panel again."
  />
)

function Failure() {
  const failure = read(connectFailure)
  if (failure === null) return null
  return (
    <Callout tone="danger" icon="error">
      <Text>{failure.message}</Text>
    </Callout>
  )
}

function AddressForm({ again }: { again: boolean }) {
  const busy = read(connecting)
  const submit = () => void connect(false)
  return (
    <Stack gap="sm">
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
      <Row>
        <Button variant="solid" onPress={submit} disabled={busy || read(address).trim() === ''}>
          {busy ? 'Connecting…' : again ? 'Sign in again' : 'Continue'}
        </Button>
      </Row>
    </Stack>
  )
}

function SigningIn({ to }: { to: string }) {
  return (
    <Stack gap="md">
      <Heading>Approve in your browser</Heading>
      <Text>
        Ntasks asks which Areas to share with Orca. Choose them and approve, then come back here.
      </Text>
      <Row gap="xs" wrap>
        <Button variant="solid" icon="open-external" onPress={() => openApproval()}>
          Open {host(to)}
        </Button>
        <Button variant="ghost" onPress={() => void cancelSignIn()}>
          Cancel
        </Button>
      </Row>
    </Stack>
  )
}

export function ConnectView({ now }: { now: Exclude<Connection, { state: 'orca_too_old' }> }) {
  if (now.state === 'signing_in') return <SigningIn to={now.address} />
  if (now.state === 'connected')
    return (
      <Stack gap="md">
        <Row>
          <Button variant="ghost" size="sm" onPress={() => set(showConnection, false)}>
            ← Tasks
          </Button>
        </Row>
        <Heading>Connected to {host(now.address)}</Heading>
        <Text>
          {now.canChange
            ? 'Orca can read and change the tasks in the Areas you chose.'
            : 'Orca can read the tasks in the Areas you chose. To comment on, claim or close them here, let it change tasks too.'}
        </Text>
        <Failure />
        <Row gap="xs" wrap>
          <Button variant="outline" onPress={() => void connect(now.canChange)} disabled={read(connecting)}>
            Change Areas
          </Button>
          <Button variant="outline" onPress={() => void connect(!now.canChange)} disabled={read(connecting)}>
            {now.canChange ? 'Only read tasks' : 'Let Orca change tasks'}
          </Button>
          <Button variant="outline" tone="danger" onPress={() => void disconnect()}>
            Disconnect
          </Button>
        </Row>
      </Stack>
    )
  const ended = now.state === 'signed_out'
  return (
    <Stack gap="md">
      <Heading>{ended ? 'Your sign-in ended' : 'Connect to Ntasks'}</Heading>
      <Text>
        {ended
          ? `Sign in to ${host(now.address)} again to see your tasks.`
          : 'See the tasks you share with your AI agents, and start an agent on one.'}
      </Text>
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
        <Text muted size="sm">
          New to Ntasks? <Link href="https://ntasks.notice.cx/docs/install-with-an-agent">Set up your own</Link>
        </Text>
      )}
    </Stack>
  )
}
