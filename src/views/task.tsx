import {
  Badge,
  Box,
  Button,
  Callout,
  Checkbox,
  Field,
  Heading,
  KeyValue,
  Link,
  List,
  ListItem,
  Markdown,
  read,
  RelativeTime,
  Row,
  Select,
  Separator,
  Skeleton,
  Spinner,
  Stack,
  Text,
  update
} from 'orca'
import type { TaskDetail, TaskState } from '../ntasks/source'
import {
  closeTask,
  form,
  openFailure,
  openInBrowser,
  openTask,
  openWorkspace,
  readTask,
  start,
  starting,
  startNotes,
  type OpenTask
} from '../state'
import { priorityName, stateWord } from '../words'
import { ChangeActions, CommentBox } from './change'

const TONES: Partial<Record<TaskState, 'success' | 'warning' | 'accent'>> = {
  ready: 'success',
  waiting: 'warning',
  in_progress: 'accent'
}

/** The project, the agent and the press that starts it. */
function StartForm({ detail }: { detail: TaskDetail }) {
  const now = read(form)
  if (now === null) return <Skeleton label="Reading your projects" lines={3} />
  const failure =
    now.failure === null ? null : (
      <Callout tone="danger" icon="error">
        <Text>{now.failure.message}</Text>
      </Callout>
    )
  if (now.options === null) return failure
  const { projects, agents } = now.options
  if (projects.length === 0)
    return (
      <Callout tone="warning" icon="folder" title="Add a Git project to Orca first">
        <Text>An agent works in a workspace of its own, which Orca creates from a Git project.</Text>
      </Callout>
    )
  const busy = read(starting).has(detail.ref.id)
  const agent = agents.find((one) => one.id === now.agent)?.name ?? now.agent
  return (
    <Box border radius="md" padding="sm" gap="sm">
      <Field label="Project" required>
        <Select
          label="Project"
          labelHidden
          placeholder="Choose a project"
          value={now.projectKey}
          options={projects.slice(0, 500).map((one) => ({ value: one.key, label: one.name }))}
          onChange={(projectKey) => update(form, (last) => (last === null ? last : { ...last, projectKey }))}
          disabled={busy}
        />
      </Field>
      <Select
        label="Agent"
        value={now.agent}
        options={agents.map((one) => ({ value: one.id, label: one.name }))}
        onChange={(id) => update(form, (last) => (last === null ? last : { ...last, agent: id }))}
        disabled={busy}
      />
      {failure}
      {busy ? (
        <Spinner label="Creating the workspace" />
      ) : (
        <Row>
          <Button variant="solid" icon="play" onPress={() => void start(detail.ref)} disabled={now.projectKey === ''}>
            Start {agent}
          </Button>
        </Row>
      )}
      <Text muted size="sm">
        Creates a workspace and asks {agent} to claim {detail.ref.id} and read it in Ntasks.
      </Text>
    </Box>
  )
}

function Actions({ open, detail }: { open: OpenTask; detail: TaskDetail }) {
  const { started } = open
  const note = read(startNotes)[detail.ref.id]
  const problem = read(openFailure)
  const waiting = detail.state === 'waiting'
  return (
    <Stack gap="sm">
      <Row gap="xs" wrap>
        {started === null ? null : (
          <Button variant="solid" icon="branch" onPress={() => void openWorkspace(started.workspaceId)}>
            Open workspace
          </Button>
        )}
        <Button
          variant={waiting && started === null ? 'solid' : 'outline'}
          icon="open-external"
          onPress={() => openInBrowser(detail.url)}
        >
          {waiting ? 'Answer in Ntasks' : 'Open in Ntasks'}
        </Button>
      </Row>
      {note === undefined ? null : (
        <Callout tone="warning" icon="warning">
          <Text>{note}</Text>
        </Callout>
      )}
      {problem === null ? null : (
        <Callout tone="danger" icon="error">
          <Text>Orca could not open the workspace: {problem}</Text>
        </Callout>
      )}
      {detail.state === 'ready' && started === null ? <StartForm detail={detail} /> : null}
    </Stack>
  )
}

function Question({ detail }: { detail: TaskDetail }) {
  if (detail.question === null) return null
  return (
    <Stack gap="xs">
      <Text weight="semibold">{detail.question}</Text>
      <List label="Choices">
        {detail.options.map((option) => (
          <ListItem key={option.key} title={option.label} description={option.detail}>
            {option.recommended ? <Badge tone="accent">Recommended</Badge> : null}
          </ListItem>
        ))}
      </List>
    </Stack>
  )
}

const Section = ({ title, content }: { title: string; content: string }) =>
  content.trim() === '' ? null : (
    <Stack gap="xs">
      <Heading level={3}>{title}</Heading>
      <Markdown content={content} />
    </Stack>
  )

function Detail({ open, detail }: { open: OpenTask; detail: TaskDetail }) {
  const { parent } = detail
  const started = open.started !== null && detail.state === 'ready'
  return (
    <Stack gap="md">
      <Row gap="xs" wrap>
        <Badge tone={started ? 'accent' : (TONES[detail.state] ?? 'neutral')}>{stateWord(detail.state, started)}</Badge>
        <Text muted size="sm">
          {detail.ref.id}
        </Text>
      </Row>
      <Actions open={open} detail={detail} />
      <ChangeActions detail={detail} started={started} />
      <KeyValue
        label="Details"
        items={[
          { label: 'Area', value: detail.areaName },
          { label: 'Priority', value: priorityName(detail.priority) },
          ...(detail.assignee === null ? [] : [{ label: 'Held by', value: detail.assignee }]),
          ...(detail.labels.length === 0 ? [] : [{ label: 'Labels', value: detail.labels.join(', ') }])
        ]}
      />
      <Question detail={detail} />
      {detail.steps.length === 0 ? null : (
        <Stack gap="xs">
          <Heading level={3}>Steps for you</Heading>
          {detail.steps.map((step, index) => (
            <Checkbox key={String(index)} label={step.text.slice(0, 1000)} checked={step.done} disabled />
          ))}
        </Stack>
      )}
      <Section title="Description" content={detail.description} />
      <Section title="Acceptance" content={detail.acceptance} />
      {parent === null && detail.waitsOn.length === 0 ? null : (
        <Stack gap="xs">
          <Heading level={3}>Related tasks</Heading>
          <List label="Related tasks">
            {[
              ...(parent === null ? [] : [{ ...parent, how: 'Part of' }]),
              ...detail.waitsOn.map((one) => ({ ...one, how: 'Waits for' }))
            ].map(({ id, title, how }) => (
              <ListItem
                key={`${how} ${id}`}
                title={title || id}
                description={`${how} · ${id}`}
                onPress={() => void openTask({ ...detail.ref, id }, title || id)}
              />
            ))}
          </List>
        </Stack>
      )}
      {detail.links.length === 0 ? null : (
        <Stack gap="xs">
          <Heading level={3}>Links</Heading>
          {detail.links.slice(0, 20).map(({ url, title }, index) => (
            <Text key={String(index)} size="sm">
              <Link href={url}>{(title || url).slice(0, 300)}</Link>
            </Text>
          ))}
        </Stack>
      )}
      <Stack gap="sm">
        <Heading level={3}>{detail.commentCount > detail.comments.length ? 'Latest comments' : 'Comments'}</Heading>
        <CommentBox detail={detail} />
        {detail.comments.map((comment, index) => (
          <Stack key={comment.id} gap="xs">
            {index > 0 ? <Separator /> : null}
            <Text muted size="sm">
              {comment.author} · <RelativeTime at={comment.at} />
            </Text>
            <Markdown content={comment.text} />
          </Stack>
        ))}
      </Stack>
    </Stack>
  )
}

export function TaskView({ open }: { open: OpenTask }) {
  return (
    <Stack gap="md">
      <Row>
        <Button variant="ghost" size="sm" onPress={closeTask}>
          ← Tasks
        </Button>
      </Row>
      {open.title === '' ? null : <Heading>{open.title}</Heading>}
      {open.failure === null ? null : (
        <Callout tone="danger" icon="error">
          <Stack gap="xs">
            <Text>{open.failure.message}</Text>
            <Row>
              <Button size="sm" variant="outline" onPress={() => void readTask(open.ref)}>
                Try again
              </Button>
            </Row>
          </Stack>
        </Callout>
      )}
      {open.detail !== null ? (
        <Detail open={open} detail={open.detail} />
      ) : open.failure === null ? (
        <Skeleton label="Loading the task" lines={6} />
      ) : null}
    </Stack>
  )
}
