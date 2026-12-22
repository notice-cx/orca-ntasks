import {
  Box,
  Button,
  Callout,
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
  Spinner,
  Stack,
  Text,
  Toolbar,
  update,
  type OrcaNode
} from 'orca'
import type { Epic, TaskArea, TaskItem } from '../ntasks/source'
import type { Board } from '../protocol'
import {
  ALL_AREAS,
  area,
  board,
  boardFailure,
  found,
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
import { count } from '../words'
import { AreaMark, StateSymbol, type StateMarkName } from './marks'
import { Problem, Quiet } from './parts'
import { MOST_ROWS, PAGE, share } from './room'
import { EpicRow, ReadyRow, StateRow, WaitingRow } from './rows'

const TABS: Record<TabName, { label: string; mark: StateMarkName; empty: { title: string; note: string } }> = {
  ready: {
    label: 'Ready',
    mark: 'open',
    empty: { title: 'Nothing is ready to start', note: 'Tasks appear here when nothing holds them up.' }
  },
  waiting: {
    label: 'For you',
    mark: 'waiting',
    empty: { title: 'Nothing waits for you', note: 'Approvals, choices and steps for you appear here.' }
  },
  started: {
    label: 'Started',
    mark: 'in-progress',
    empty: { title: 'No agents at work', note: 'Start an agent on a ready task to see it here.' }
  }
}

/** The tasks of a tab. One already started here is under Started, not to be started again. */
function listed(now: Board, name: 'ready' | 'waiting'): TaskItem[] {
  const started = new Set(now.started.map(({ task }) => task.ref.id))
  return now.tasks.filter((item) => item.state === name && !(name === 'ready' && started.has(item.ref.id)))
}

/** An epic takes one row among its Area's tasks once two of its tasks are ready. */
const EPIC_FROM = 2

type Entry =
  | { readonly kind: 'task'; readonly item: TaskItem; readonly priority: number; readonly next: boolean }
  | {
      readonly kind: 'epic'
      readonly epic: Epic
      readonly ready: number
      readonly priority: number
      readonly next: false
    }

function entriesOf(now: Board, name: 'ready' | 'waiting', { areaId }: TaskArea): Entry[] {
  const tasks = listed(now, name).filter((item) => item.ref.areaId === areaId)
  const entries = tasks.map((item): Entry => ({ kind: 'task', item, priority: item.priority, next: item.next }))
  if (name === 'waiting') return entries
  for (const epic of now.epics.filter((one) => one.ref.areaId === areaId)) {
    const ready = tasks.filter((item) => item.parent === epic.ref.id).length
    if (ready < EPIC_FROM) continue
    const at = entries.findIndex((one) => !one.next && one.priority >= epic.priority)
    entries.splice(at === -1 ? entries.length : at, 0, {
      kind: 'epic',
      epic,
      ready,
      priority: epic.priority,
      next: false
    })
  }
  return entries
}

interface AreaGroupProps {
  readonly now: Board
  readonly one: TaskArea
  readonly name: 'ready' | 'waiting'
  readonly entries: readonly Entry[]
  readonly visible: number
  /** How many more rows Orca has room for. */
  readonly room: number
}

function AreaGroup({ now, one, name, entries, visible, room }: AreaGroupProps) {
  const more = entries.length - visible
  const next = Math.min(more, PAGE * 4, room)
  const epics = new Map(now.epics.map((epic) => [epic.ref.id, epic.title]))
  return (
    <Stack gap="xs">
      <AreaHeading one={one} count={entries.filter((entry) => entry.kind === 'task').length} />
      <List label={one.name}>
        {entries
          .slice(0, visible)
          .map((entry) =>
            entry.kind === 'epic'
              ? EpicRow(entry)
              : name === 'waiting'
                ? WaitingRow(entry)
                : ReadyRow({ item: entry.item, epic: epics.get(entry.item.parent ?? '') })
          )}
      </List>
      {next > 0 ? (
        <Row>
          <Button
            size="xs"
            variant="ghost"
            icon="expand"
            onPress={() => update(shown, (last) => ({ ...last, [`${name} ${one.areaId}`]: visible + next }))}
          >
            Show {next} more
          </Button>
        </Row>
      ) : more > 0 ? (
        <Box paddingX="sm">
          <Text muted size="xs">{`${more} more. Search to find them.`}</Text>
        </Box>
      ) : null}
    </Stack>
  )
}

const AreaHeading = ({ one, count }: { one: TaskArea; count: number }) => (
  <Box direction="row" gap="sm" paddingX="sm">
    <AreaMark prefix={one.prefix} />
    <Heading level={2}>{one.name}</Heading>
    <Text muted size="xs">
      {count}
    </Text>
  </Box>
)

const Empty = ({ name }: { name: TabName }) => (
  <Quiet mark={<StateSymbol name={name === 'waiting' ? 'done' : TABS[name].mark} size={24} />} {...TABS[name].empty} />
)

function TabContent({ now, name }: { now: Board; name: TabName }) {
  const picked = read(pickedArea)
  const areas = now.areas.filter((one) => picked === ALL_AREAS || one.areaId === picked)
  if (name === 'started') {
    const rows = now.started.filter(({ task }) => picked === ALL_AREAS || task.ref.areaId === picked)
    if (rows.length === 0) return <Empty name={name} />
    return (
      <List label="Started from this Orca">
        {rows.slice(0, MOST_ROWS).map(({ task }) => StateRow({ item: task, started: true }))}
      </List>
    )
  }
  const groups = areas
    .map((one) => ({ one, entries: entriesOf(now, name, one) }))
    .filter(({ entries }) => entries.length > 0)
  if (groups.length === 0) return <Empty name={name} />
  const opened = read(shown)
  const { rows, left } = share(
    groups.map(({ one, entries }) => ({ rows: entries.length, wanted: opened[`${name} ${one.areaId}`] ?? 0 }))
  )
  const hidden = rows.filter((visible) => visible === 0).length
  return (
    <Stack gap="lg">
      {groups.map((group, index) => {
        const visible = rows[index] ?? 0
        return visible === 0 ? null : (
          <AreaGroup key={group.one.areaId} now={now} {...group} name={name} visible={visible} room={left} />
        )
      })}
      {hidden === 0 ? null : <Text muted>{`${count(hidden, 'more Area')}. Pick one above to see its tasks.`}</Text>}
    </Stack>
  )
}

function Found() {
  const failure = read(searchFailure)
  if (failure !== null) return <Problem message={failure.message} />
  const now = read(found)
  if (now === null) return <Loading label="Searching" />
  const picked = read(pickedArea)
  const tasks = now.tasks.filter((item) => picked === ALL_AREAS || item.ref.areaId === picked)
  if (tasks.length === 0)
    return <Quiet mark={<StateSymbol name="parked" size={24} />} title={`No tasks match “${now.words}”`} />
  return (
    <Stack gap="sm">
      <List label="Search results">{tasks.map((item) => StateRow({ item }))}</List>
      {now.total > now.tasks.length ? (
        <Text muted size="xs">
          {now.tasks.length} of {now.total} results. Add a word to narrow them.
        </Text>
      ) : null}
    </Stack>
  )
}

const Loading = ({ label }: { label: string }) => (
  <Stack gap="md">
    <Spinner label={label} />
    <Skeleton label="Tasks" lines={6} />
  </Stack>
)

/** Why the list is old or missing, with a way on. */
function BoardFailure({ now }: { now: Board | null }) {
  const failure = read(boardFailure)
  if (failure === null) return null
  const offline = failure.code === 'offline'
  const retry = (
    <Button size="sm" variant="outline" icon="refresh" onPress={() => void refresh()} disabled={read(refreshing)}>
      Try again
    </Button>
  )
  if (now === null)
    return (
      <Quiet
        mark={<StateSymbol name="blocked" size={24} />}
        title={offline ? 'Ntasks cannot be reached' : 'Tasks could not be loaded'}
        note={failure.message}
      >
        {retry}
      </Quiet>
    )
  return (
    <Callout tone="warning" icon="cloud">
      <Stack gap="xs">
        <Text>
          {failure.message} Showing tasks from <RelativeTime at={now.readAt} format="long" />.
        </Text>
        <Row>{retry}</Row>
      </Stack>
    </Callout>
  )
}

/**
 * The three lists, each with its symbol and how many tasks it holds. Orca's own tabs take one icon
 * and one line of text, so these are buttons in a toolbar, where the arrow keys move between them.
 */
function Lists({ now }: { now: Board }) {
  const picked = read(pickedArea)
  const here = (item: TaskItem) => picked === ALL_AREAS || item.ref.areaId === picked
  const counts: Record<TabName, number> = {
    ready: listed(now, 'ready').filter(here).length,
    waiting: listed(now, 'waiting').filter(here).length,
    started: now.started.filter(({ task }) => here(task)).length
  }
  return (
    <Toolbar label="Lists of tasks">
      <Box columns={3} gap="xs" width="100%" padding="xs" radius="lg" background="muted">
        {(Object.keys(TABS) as TabName[]).map((name) => (
          <ListTile key={name} name={name} count={counts[name]} current={read(tab) === name} />
        ))}
      </Box>
    </Toolbar>
  )
}

const ListTile = ({ name, count, current }: { name: TabName; count: number; current: boolean }): OrcaNode => (
  <Box key={name} radius="md" background={current ? 'card' : 'none'} border={current}>
    <List>
      <ListItem current={current} onPress={() => set(tab, name)}>
        <Box align="center" gap="none">
          <Box direction="row" gap="xs">
            <StateSymbol name={TABS[name].mark} />
            <Text weight="semibold">{count}</Text>
          </Box>
          <Text muted={!current} size="xs">
            {TABS[name].label}
          </Text>
        </Box>
      </ListItem>
    </List>
  </Box>
)

const Top = ({ now }: { now: Board | null }) => (
  <Stack gap="sm">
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
        value={read(pickedArea)}
        options={[
          { value: ALL_AREAS, label: 'All Areas' },
          ...now.areas.map((one) => ({ value: one.areaId, label: one.name }))
        ]}
        onChange={(value) => set(area, value)}
      />
    ) : null}
  </Stack>
)

function Body({ now }: { now: Board | null }) {
  if (read(words).trim() !== '') return <Found />
  if (now === null) return read(boardFailure) === null ? <Loading label="Loading your tasks" /> : null
  if (now.areas.length === 0 && now.unread.length === 0)
    return (
      <Quiet
        mark={<StateSymbol name="parked" size={24} />}
        title="Orca cannot read any Area"
        note="Sign in again and choose the Areas to show here."
      >
        <Button size="sm" variant="outline" onPress={() => set(showConnection, true)}>
          Connection
        </Button>
      </Quiet>
    )
  return <TabContent now={now} name={read(tab)} />
}

/** The search and the lists stay in place, and the tasks scroll under them. */
export function TasksView() {
  const now = read(board)
  const lists = now !== null && read(words).trim() === '' && now.areas.length > 0
  return (
    <Box height="100%" gap="md">
      <Top now={now} />
      {lists ? <Lists now={now} /> : null}
      <Box grow scroll="y" minHeight={0} gap="md">
        <BoardFailure now={now} />
        {now !== null && now.unread.length > 0 ? (
          <Callout tone="warning" icon="warning">
            <Text>Could not load {now.unread.join(', ')}. Refresh to try again.</Text>
          </Callout>
        ) : null}
        <Body now={now} />
      </Box>
    </Box>
  )
}
