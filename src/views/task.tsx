import {
  Badge,
  Box,
  Button,
  Callout,
  Field,
  Heading,
  IconButton,
  Link,
  List,
  ListItem,
  Markdown,
  read,
  RelativeTime,
  Row,
  Select,
  Skeleton,
  Spinner,
  Stack,
  Text,
  update,
  type OrcaNode
} from 'orca'
import type { TaskDetail } from '../ntasks/source'
import {
  board,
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
import { ActorMark, AreaMark, KindMark, kindOf, PriorityMark, StateMark, StateSymbol } from './marks'
import { Back, Checklist, Chip, Problem } from './parts'
import { LinkedRow } from './rows'

/** The project, the agent and the press that starts it. */
function StartForm({ detail }: { detail: TaskDetail }) {
  const now = read(form)
  if (now === null) return <Skeleton label="Reading your projects" lines={3} />
  const failure = now.failure === null ? null : <Problem message={now.failure.message} />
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
    <StartBox>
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
        <Main icon="play" onPress={() => void start(detail.ref)} disabled={now.projectKey === ''}>
          Start {agent}
        </Main>
      )}
    </StartBox>
  )
}

const StartBox = ({ children }: { children?: OrcaNode }) => (
  <Box border radius="lg" background="card" padding="sm" gap="sm">
    {children}
  </Box>
)

interface MainProps {
  readonly icon: 'play' | 'branch' | 'open-external'
  readonly onPress: () => unknown
  readonly disabled?: boolean
  readonly children?: OrcaNode
}

/** The one button to press on a task, across its whole width. */
const Main = ({ icon, onPress, disabled = false, children }: MainProps) => (
  <Stack align="stretch">
    <Button variant="solid" tone="accent" icon={icon} onPress={onPress} disabled={disabled}>
      {children}
    </Button>
  </Stack>
)

function Actions({ open, detail }: { open: OpenTask; detail: TaskDetail }) {
  const { started } = open
  const note = read(startNotes)[detail.ref.id]
  const problem = read(openFailure)
  return (
    <Stack gap="sm">
      {started !== null ? (
        <Main icon="branch" onPress={() => void openWorkspace(started.workspaceId)}>
          Open workspace
        </Main>
      ) : detail.state === 'waiting' ? (
        <Main icon="open-external" onPress={() => openInBrowser(detail.url)}>
          Answer in Ntasks
        </Main>
      ) : null}
      {note === undefined ? null : (
        <Callout tone="warning" icon="warning">
          <Text>{note}</Text>
        </Callout>
      )}
      {problem === null ? null : <Problem message={`Orca could not open the workspace: ${problem}`} />}
      {detail.state === 'ready' && started === null ? <StartForm detail={detail} /> : null}
    </Stack>
  )
}

/** Where the task stands and how urgent it is, then whose it is and where it belongs. */
function Facts({ detail, started }: { detail: TaskDetail; started: boolean }) {
  const prefix = read(board)?.areas.find((one) => one.areaId === detail.ref.areaId)?.prefix ?? detail.ref.id
  return (
    <Row gap="xs" wrap>
      <Chip>
        <StateMark state={started ? 'in_progress' : detail.state} />
        <Text size="xs" weight="medium">
          {stateWord(detail.state, started)}
        </Text>
      </Chip>
      <Chip>
        <PriorityMark priority={detail.priority} named={false} />
        <Text size="xs">{priorityName(detail.priority)}</Text>
      </Chip>
      {detail.assignee === null ? null : (
        <Chip>
          <ActorMark actor={detail.assignee} size={14} />
          <Text size="xs" truncate>
            {detail.assignee.name}
          </Text>
        </Chip>
      )}
      <Chip>
        <AreaMark prefix={prefix} size={14} />
        <Text size="xs" truncate>
          {detail.areaName}
        </Text>
      </Chip>
      {detail.labels.map((label) => (
        <Chip key={label}>
          <Text muted size="xs" truncate>
            {label}
          </Text>
        </Chip>
      ))}
    </Row>
  )
}

function Question({ detail }: { detail: TaskDetail }) {
  if (detail.question === null) return null
  return (
    <Stack gap="sm">
      <Heading level={2}>{detail.question}</Heading>
      {detail.options.map((option) => (
        <Box key={option.key} border={option.recommended ? 'accent' : true} radius="md" padding="sm" gap="xs">
          <Row gap="xs" wrap>
            <Text weight="medium">{option.label}</Text>
            {option.recommended ? <Badge tone="accent">Recommended</Badge> : null}
          </Row>
          {option.detail === '' ? null : (
            <Text muted size="sm">
              {option.detail}
            </Text>
          )}
        </Box>
      ))}
    </Stack>
  )
}

const Section = ({ title, content }: { title: string; content: string }) =>
  content.trim() === '' ? null : (
    <Stack gap="xs">
      <Heading level={2}>{title}</Heading>
      <Markdown content={content} />
    </Stack>
  )

function Related({ detail }: { detail: TaskDetail }) {
  const { partOf, waitsOn } = detail
  if (partOf === null && waitsOn.length === 0) return null
  const epic = read(board)?.epics.find((one) => one.ref.id === partOf?.id)
  const opens = (id: string, title: string) => () => void openTask({ ...detail.ref, id }, title || id)
  return (
    <Stack gap="xs">
      <Heading level={2}>Related tasks</Heading>
      <List label="Related tasks">
        {partOf === null
          ? null
          : LinkedRow({
              ...partOf,
              how: 'Part of',
              mark: <KindMark kind="epic" line named={false} />,
              epic,
              onPress: opens(partOf.id, partOf.title)
            })}
        {waitsOn.map(({ id, title }) =>
          LinkedRow({
            id,
            title,
            how: 'Waits for',
            mark: (
              <Box height={20} justify="center" shrink={false}>
                <StateSymbol name="blocked" size={16} />
              </Box>
            ),
            onPress: opens(id, title)
          })
        )}
      </List>
    </Stack>
  )
}

const Links = ({ links }: Pick<TaskDetail, 'links'>) =>
  links.length === 0 ? null : (
    <Stack gap="xs">
      <Heading level={2}>Links</Heading>
      <List label="Links">
        {links.slice(0, 20).map(({ url, title }, index) => (
          <ListItem key={String(index)} icon="link">
            <Box width="100%">
              <Text size="sm">
                <Link href={url}>{(title || url).slice(0, 300)}</Link>
              </Text>
            </Box>
          </ListItem>
        ))}
      </List>
    </Stack>
  )

const Comments = ({ detail }: { detail: TaskDetail }) => (
  <Stack gap="md">
    <Box direction="row" gap="sm">
      <Heading level={2}>Comments</Heading>
      {detail.commentCount === 0 ? null : (
        <Text muted size="xs">
          {detail.commentCount > detail.comments.length
            ? `Latest ${detail.comments.length} of ${detail.commentCount}`
            : detail.commentCount}
        </Text>
      )}
    </Box>
    <CommentBox detail={detail} />
    {detail.comments.map(({ id, author, text, at }) => (
      <Box key={id} direction="row" align="start" gap="sm">
        <Box height={20} justify="center" shrink={false}>
          <ActorMark actor={author} />
        </Box>
        <Box grow gap="xs">
          <Box direction="row" gap="sm" justify="between">
            <Text size="sm" weight="medium" truncate>
              {author.name}
            </Text>
            <Box shrink={false}>
              <Text muted size="xs">
                <RelativeTime at={at} muted />
              </Text>
            </Box>
          </Box>
          <Markdown content={text} />
        </Box>
      </Box>
    ))}
  </Stack>
)

function Detail({ open, detail }: { open: OpenTask; detail: TaskDetail }) {
  const started = open.started !== null && detail.state === 'ready'
  return (
    <Stack gap="lg">
      <Stack gap="md">
        <Facts detail={detail} started={started} />
        <Question detail={detail} />
        <Actions open={open} detail={detail} />
        <ChangeActions detail={detail} started={started} />
      </Stack>
      {detail.steps.length === 0 ? null : <Checklist title="Steps for you" points={detail.steps} />}
      <Section title="Description" content={detail.description} />
      {detail.checklist === null ? (
        <Section title="Done when" content={detail.acceptance} />
      ) : (
        <Checklist title="Done when" points={detail.checklist.map(({ text, ticked }) => ({ text, done: ticked }))} />
      )}
      <Related detail={detail} />
      <Links links={detail.links} />
      <Comments detail={detail} />
    </Stack>
  )
}

export function TaskView({ open }: { open: OpenTask }) {
  const { detail } = open
  return (
    <Box height="100%" gap="sm">
      <Back onPress={closeTask}>
        <Row gap="xs">
          <Text muted size="xs">
            {open.ref.id}
          </Text>
          {detail === null ? null : (
            <IconButton
              icon="open-external"
              label="Open in Ntasks"
              variant="ghost"
              size="sm"
              onPress={() => openInBrowser(detail.url)}
            />
          )}
        </Row>
      </Back>
      <Box grow scroll="y" minHeight={0} gap="md">
        {open.title === '' ? null : (
          <Box direction="row" align="start" gap="sm">
            {detail === null ? null : <KindMark kind={kindOf(detail)} asks={detail.state === 'waiting'} line />}
            <Box grow>
              <Heading>{open.title}</Heading>
            </Box>
          </Box>
        )}
        {open.failure === null ? null : (
          <Callout tone="danger" icon="error">
            <Stack gap="xs">
              <Text>{open.failure.message}</Text>
              <Row>
                <Button size="sm" variant="outline" icon="refresh" onPress={() => void readTask(open.ref)}>
                  Try again
                </Button>
              </Row>
            </Stack>
          </Callout>
        )}
        {detail !== null ? (
          <Detail open={open} detail={detail} />
        ) : open.failure === null ? (
          <Skeleton label="Loading the task" lines={6} />
        ) : null}
      </Box>
    </Box>
  )
}
