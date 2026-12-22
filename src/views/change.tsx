/** Commenting on, claiming, giving back and closing the open task. */
import { Box, Button, Callout, Field, read, Row, Select, set, Spinner, Stack, Text, Textarea, update } from 'orca'
import type { Resolution } from '../ntasks/api'
import type { TaskDetail } from '../ntasks/source'
import {
  askingAccess,
  change,
  changeFailure,
  changing,
  closeForm,
  connect,
  connectFailure,
  connecting,
  drafts,
  whenAllowed,
  type CloseForm
} from '../state'

const RESOLUTIONS: Record<Resolution, string> = {
  done: 'Done',
  'wont-do': 'Won’t do',
  'no-longer-needed': 'No longer needed'
}
/** What Ntasks takes: longer text is refused. */
const LIMITS = { comment: 4096, reason: 2048, evidence: 4096 }

const Problem = ({ message }: { message: string }) => (
  <Callout tone="danger" icon="error">
    <Text>{message}</Text>
  </Callout>
)

/** Shown where the person pressed, when the sign-in only reads. */
function AccessNeeded({ at }: { at: 'actions' | 'comment' }) {
  if (read(askingAccess) !== at) return null
  const busy = read(connecting)
  const failure = read(connectFailure)
  return (
    <Callout tone="accent" icon="edit" title="Let Orca change tasks">
      <Stack gap="xs">
        <Text>
          Orca can only read your tasks now. Approve the change in Ntasks, and choose every Area you want to see here:
          the new approval replaces the last one.
        </Text>
        {failure === null ? null : <Problem message={failure.message} />}
        <Row gap="xs" wrap>
          <Button size="sm" variant="solid" onPress={() => void connect(true)} disabled={busy}>
            Continue
          </Button>
          <Button size="sm" variant="ghost" onPress={() => set(askingAccess, null)}>
            Not now
          </Button>
        </Row>
      </Stack>
    </Callout>
  )
}

function CloseTask({ detail, now }: { detail: TaskDetail; now: CloseForm }) {
  const busy = read(changing) !== null
  const criteria = now.resolution === 'done' ? [...new Set(detail.criteria)] : []
  const fill = (part: Partial<CloseForm>) => update(closeForm, (last) => (last === null ? last : { ...last, ...part }))
  const said = (text: string) => text.trim() !== ''
  const ready = said(now.reason) && criteria.every((one) => said(now.evidence[one] ?? ''))
  const send = () =>
    void change({
      kind: 'close',
      resolution: now.resolution,
      reason: now.reason.trim(),
      checks:
        now.resolution === 'done'
          ? detail.criteria.map((criterion) => ({ criterion, evidence: (now.evidence[criterion] ?? '').trim() }))
          : []
    })
  return (
    <Box border radius="md" padding="sm" gap="sm">
      <Select
        label="Close as"
        value={now.resolution}
        options={Object.entries(RESOLUTIONS).map(([value, label]) => ({ value, label }))}
        onChange={(value) => fill({ resolution: value as Resolution })}
        disabled={busy}
      />
      <Field label={now.resolution === 'done' ? 'What was done' : 'Why'} required>
        <Textarea
          label={now.resolution === 'done' ? 'What was done' : 'Why'}
          labelHidden
          rows={2}
          maxLength={LIMITS.reason}
          value={now.reason}
          onChange={(reason) => fill({ reason })}
          disabled={busy}
        />
      </Field>
      {criteria.length === 0 ? null : <Text weight="semibold">What shows that each point is met?</Text>}
      {criteria.map((one) => (
        <Field key={one} label={one.slice(0, 200)} required>
          <Textarea
            label={one.slice(0, 200)}
            labelHidden
            rows={2}
            maxLength={LIMITS.evidence}
            value={now.evidence[one] ?? ''}
            onChange={(text) => fill({ evidence: { ...now.evidence, [one]: text } })}
            disabled={busy}
          />
        </Field>
      ))}
      <Row gap="xs" wrap>
        <Button variant="solid" onPress={send} disabled={busy || !ready}>
          {busy ? 'Closing…' : 'Close task'}
        </Button>
        <Button variant="ghost" onPress={() => set(closeForm, null)} disabled={busy}>
          Cancel
        </Button>
      </Row>
    </Box>
  )
}

/** Nothing to change between Start and the claim: the agent started here claims the task itself. */
export function ChangeActions({ detail, started }: { detail: TaskDetail; started: boolean }) {
  const closing = read(closeForm)
  const now = read(changing)
  const failure = read(changeFailure)
  const can = started && detail.state === 'ready' ? [] : detail.can
  if (can.length === 0 && failure === null) return null
  return (
    <Stack gap="sm">
      {closing !== null && can.includes('close') ? (
        <CloseTask detail={detail} now={closing} />
      ) : can.length === 0 ? null : (
        <Row gap="xs" wrap>
          {can.includes('claim') ? (
            <Button
              size="sm"
              variant="outline"
              disabled={now !== null}
              onPress={() => whenAllowed('actions', () => void change({ kind: 'claim' }))}
            >
              Claim
            </Button>
          ) : null}
          {can.includes('release') ? (
            <Button
              size="sm"
              variant="outline"
              disabled={now !== null}
              onPress={() => whenAllowed('actions', () => void change({ kind: 'release' }))}
            >
              Release
            </Button>
          ) : null}
          {can.includes('close') ? (
            <Button
              size="sm"
              variant="outline"
              disabled={now !== null}
              onPress={() =>
                whenAllowed('actions', () => set(closeForm, { resolution: 'done', reason: '', evidence: {} }))
              }
            >
              Close…
            </Button>
          ) : null}
          {now === 'claim' || now === 'release' ? <Spinner label="Asking Ntasks" labelHidden /> : null}
        </Row>
      )}
      <AccessNeeded at="actions" />
      {failure === null || failure.kind === 'comment' ? null : <Problem message={failure.message} />}
    </Stack>
  )
}

export function CommentBox({ detail }: { detail: TaskDetail }) {
  const { id } = detail.ref
  const text = read(drafts)[id] ?? ''
  const busy = read(changing) === 'comment'
  const failure = read(changeFailure)
  const send = () => {
    if (text.trim() !== '') whenAllowed('comment', () => void change({ kind: 'comment', text: text.trim() }))
  }
  return (
    <Stack gap="xs">
      <Textarea
        label="Add a comment"
        labelHidden
        placeholder="Add a comment"
        rows={2}
        maxLength={LIMITS.comment}
        value={text}
        onChange={(value) => update(drafts, (now) => ({ ...now, [id]: value }))}
        onSubmit={send}
        disabled={busy}
      />
      <Row>
        <Button size="sm" variant="outline" onPress={send} disabled={read(changing) !== null || text.trim() === ''}>
          {busy ? 'Sending…' : 'Comment'}
        </Button>
      </Row>
      <AccessNeeded at="comment" />
      {failure?.kind === 'comment' ? <Problem message={failure.message} /> : null}
    </Stack>
  )
}
