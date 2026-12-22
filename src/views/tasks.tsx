import {
  Box,
  Button,
  Callout,
  EmptyState,
  Heading,
  IconButton,
  Input,
  List,
  ListItem,
  read,
  RelativeTime,
  Row,
  Select,
  set,
  Skeleton,
  Stack,
  Tab,
  Tabs,
  Text,
  update
} from 'orca'
import type { TaskItem } from '../ntasks/source'
import type { Board } from '../protocol'
import {
  ALL_AREAS,
  area,
  board,
  boardFailure,
  found,
  openTask,
  PAGE,
  pickedArea,
  refresh,
  refreshing,
  search,
  searchFailure,
  showConnection,
  shown,
  tab,
  type,
  words,
  type Tab as TabName
} from '../state'
import { rowNote, stateWord } from '../words'

const EMPTY = {
  ready: { title: 'Nothing is ready to start', description: 'Tasks appear here when nothing holds them up.' },
  waiting: { title: 'Nothing is waiting for you', description: 'Approvals, choices and steps for you appear here.' },
  started: {
    title: 'No agents started from here',
    description: 'Open a ready task and start an agent on it. Its workspace is then listed here.'
  }
} as const

const pressRow = (item: TaskItem) => () => void openTask(item.ref, item.title)

const TaskRow = (item: TaskItem, list: 'ready' | 'waiting' | 'search') => (
  <ListItem key={item.ref.id} title={item.title} description={rowNote(item, list)} onPress={pressRow(item)} />
)

function AreaGroup({ name, id, tasks, list }: { name: string; id: string; tasks: TaskItem[]; list: 'ready' | 'waiting' }) {
  const key = `${list} ${id}`
  const count = read(shown)[key] ?? PAGE
  const more = tasks.length - count
  return (
    <Stack gap="xs">
      <Row justify="between">
        <Heading level={3}>{name}</Heading>
        <Text muted size="sm">
          {tasks.length}
        </Text>
      </Row>
      <List label={name}>{tasks.slice(0, count).map((item) => TaskRow(item, list))}</List>
      {more > 0 ? (
        <Row>
          <Button
            size="sm"
            variant="ghost"
            onPress={() => update(shown, (now) => ({ ...now, [key]: count + PAGE * 4 }))}
          >
            Show {Math.min(more, PAGE * 4)} more
          </Button>
        </Row>
      ) : null}
    </Stack>
  )
}

/** The tasks of a tab. One already started here is under Started, not to be started again. */
function listed(now: Board, name: 'ready' | 'waiting'): TaskItem[] {
  const started = new Set(now.started.map(({ task }) => task.ref.id))
  return now.tasks.filter((item) => item.state === name && !(name === 'ready' && started.has(item.ref.id)))
}

function TabContent({ now, name }: { now: Board; name: TabName }) {
  const picked = read(pickedArea)
  const areas = now.areas.filter((one) => picked === ALL_AREAS || one.areaId === picked)
  if (name === 'started') {
    const rows = now.started.filter(({ task }) => picked === ALL_AREAS || task.ref.areaId === picked)
    if (rows.length === 0) return <EmptyState icon="agent" {...EMPTY.started} />
    return (
      <List label="Started from this Orca">
        {rows.map(({ task, workspaceName }) => (
          <ListItem
            key={task.ref.id}
            title={task.title}
            description={`${stateWord(task.state, true)} · ${task.ref.id} · ${workspaceName}`}
            onPress={pressRow(task)}
          />
        ))}
      </List>
    )
  }
  const groups = areas
    .map((one) => ({
      ...one,
      tasks: listed(now, name).filter((item) => item.ref.areaId === one.areaId)
    }))
    .filter((one) => one.tasks.length > 0)
  if (groups.length === 0) return <EmptyState icon="check" {...EMPTY[name]} />
  return (
    <Stack gap="md">
      {groups.map((one) => (
        <AreaGroup key={one.areaId} name={one.name} id={one.areaId} tasks={one.tasks} list={name} />
      ))}
    </Stack>
  )
}

function Found() {
  const failure = read(searchFailure)
  if (failure !== null)
    return (
      <Callout tone="danger" icon="error">
        <Text>{failure.message}</Text>
      </Callout>
    )
  const now = read(found)
  if (now === null) return <Skeleton label="Searching" lines={4} />
  const picked = read(pickedArea)
  const tasks = now.tasks.filter((item) => picked === ALL_AREAS || item.ref.areaId === picked)
  if (tasks.length === 0)
    return <EmptyState icon="search" title="No tasks found" description={`Nothing holds “${now.words}”.`} />
  return (
    <Stack gap="xs">
      <List label="Search results">{tasks.map((item) => TaskRow(item, 'search'))}</List>
      {now.total > now.tasks.length ? (
        <Text muted size="sm">
          {now.tasks.length} of {now.total} results. Add a word to narrow them.
        </Text>
      ) : null}
    </Stack>
  )
}

/** Why the list is old or missing, with a way on. */
function BoardFailure({ now }: { now: Board | null }) {
  const failure = read(boardFailure)
  if (failure === null) return null
  const offline = failure.code === 'offline'
  const retry = (
    <Button size="sm" variant="outline" onPress={() => void refresh()} disabled={read(refreshing)}>
      Try again
    </Button>
  )
  if (now === null)
    return (
      <EmptyState
        icon={offline ? 'cloud' : 'error'}
        title={offline ? 'Ntasks cannot be reached' : 'Tasks could not be loaded'}
        description={failure.message}
      >
        {retry}
      </EmptyState>
    )
  return (
    <Callout tone="warning" icon="warning">
      <Stack gap="xs">
        <Text>
          {failure.message} Showing tasks from <RelativeTime at={now.readAt} format="long" />.
        </Text>
        <Row>{retry}</Row>
      </Stack>
    </Callout>
  )
}

export function TasksView() {
  const now = read(board)
  const searching = read(words).trim() !== ''
  const picked = read(pickedArea)
  const count = (state: 'ready' | 'waiting') =>
    now === null
      ? undefined
      : listed(now, state).filter((item) => picked === ALL_AREAS || item.ref.areaId === picked).length
  const started = now?.started.filter(({ task }) => picked === ALL_AREAS || task.ref.areaId === picked).length
  const label = (name: string, number: number | undefined) => (number ? `${name} ${number}` : name)
  const tabs: { value: TabName; label: string }[] = [
    { value: 'ready', label: label('Ready', count('ready')) },
    { value: 'waiting', label: label('For you', count('waiting')) },
    { value: 'started', label: label('Started', started) }
  ]
  return (
    <Stack gap="md">
      <Row gap="xs">
        <Box grow>
          <Input
            label="Search tasks"
            labelHidden
            type="search"
            placeholder="Search tasks"
            value={read(words)}
            onChange={type}
            onSubmit={() => void search()}
          />
        </Box>
        <IconButton
          icon="refresh"
          label="Refresh"
          variant="ghost"
          onPress={() => void refresh()}
          disabled={read(refreshing)}
        />
        <IconButton icon="settings" label="Connection" variant="ghost" onPress={() => set(showConnection, true)} />
      </Row>
      {now !== null && now.areas.length > 1 ? (
        <Select
          label="Area"
          labelHidden
          value={picked}
          options={[
            { value: ALL_AREAS, label: 'All Areas' },
            ...now.areas.map((one) => ({ value: one.areaId, label: one.name }))
          ]}
          onChange={(value) => set(area, value)}
        />
      ) : null}
      <BoardFailure now={now} />
      {now !== null && now.unread.length > 0 ? (
        <Callout tone="warning" icon="warning">
          <Text>Could not load {now.unread.join(', ')}. Refresh to try again.</Text>
        </Callout>
      ) : null}
      {searching ? (
        <Found />
      ) : now === null ? (
        read(boardFailure) === null ? (
          <Skeleton label="Loading tasks" lines={6} />
        ) : null
      ) : now.areas.length === 0 && now.unread.length === 0 ? (
        <EmptyState
          icon="layers"
          title="Orca cannot read any Area"
          description="Sign in again and choose the Areas to show here."
        >
          <Button size="sm" variant="outline" onPress={() => set(showConnection, true)}>
            Connection
          </Button>
        </EmptyState>
      ) : (
        <Tabs label="Tasks" value={read(tab)} onChange={(value) => set(tab, value as TabName)}>
          {tabs.map((one) => (
            <Tab key={one.value} value={one.value} label={one.label}>
              <TabContent now={now} name={one.value} />
            </Tab>
          ))}
        </Tabs>
      )}
    </Stack>
  )
}
