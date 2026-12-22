/** One task in a list: what it is, its title, a fact or two, and its id last. */
import { Box, List, ListItem, read, Text, type OrcaNode } from 'orca'
import type { Actor, Epic, TaskItem, TaskRef, TaskState } from '../ntasks/source'
import { openTask, selected, toggle } from '../state'
import { ASKS, stateWord } from '../words'
import { ActorMark, BoxMark, KindMark, kindOf, PriorityMark, StateMark } from './marks'
import { Done } from './parts'

/** Ntasks allows 512 characters. This many still say which task it is. */
const TITLE = 120
const short = (title: string) => (title.length <= TITLE ? title : `${title.slice(0, TITLE).trimEnd()}…`)

interface RowProps {
  readonly mark: OrcaNode
  readonly title: string
  readonly facts: OrcaNode
  readonly id: string
  readonly onPress: () => void
  /** For a list that can show one task twice. */
  readonly rowKey?: string
}

/** The whole row is one button. The id keeps its width, and the facts give way. */
export const PressRow = ({ mark, title, facts, id, onPress, rowKey = id }: RowProps) => (
  <ListItem key={rowKey} onPress={onPress}>
    <Box direction="row" align="start" gap="sm">
      {mark}
      <Box grow gap="xs">
        <Text>{short(title)}</Text>
        <Box direction="row" gap="sm">
          <Box direction="row" gap="sm" grow>
            {facts}
          </Box>
          <Box shrink={false}>
            <Text muted size="xs">
              {id}
            </Text>
          </Box>
        </Box>
      </Box>
    </Box>
  </ListItem>
)

/** Selects the tasks for one agent. `what` names them to a screen reader. */
export function Tick({ refs, what }: { refs: readonly TaskRef[]; what: string }) {
  const picked = read(selected)
  const on = refs.filter(({ id }) => picked.some((ref) => ref.id === id)).length
  const all = on === refs.length
  return (
    <Box shrink={false}>
      <List>
        <ListItem onPress={() => toggle(refs)}>
          <BoxMark ticked={all ? 'all' : on > 0 ? 'some' : 'empty'} label={`${all ? 'Unselect' : 'Select'} ${what}`} />
        </ListItem>
      </List>
    </Box>
  )
}

interface SelectableProps {
  readonly id: string
  readonly row: OrcaNode
  readonly refs: readonly TaskRef[]
  readonly what: string
}

/** A pressed row can hold no other button, so the box stands beside it. */
export const Selectable = ({ id, row, refs, what }: SelectableProps) => (
  <Box key={id} direction="row" align="start" gap="none">
    <Box grow>
      <List>{row}</List>
    </Box>
    <Tick refs={refs} what={what} />
  </Box>
)

const Fact = ({ children }: { children?: OrcaNode }) => (
  <Text muted size="xs" truncate>
    {children}
  </Text>
)

const press = (item: Pick<TaskItem, 'ref' | 'title'>) => () => void openTask(item.ref, item.title)

/** Whether an agent was started on a task from here, and whether it was given others with it. */
type StartedAs = 'alone' | 'together' | null

const StateFact = ({ state, started }: { state: TaskState; started: StartedAs }) => (
  <Box direction="row" gap="xs">
    <StateMark state={started === 'alone' && state === 'ready' ? 'in_progress' : state} size={12} />
    <Fact>{started === 'together' && state === 'ready' ? 'In line' : stateWord(state, started !== null)}</Fact>
  </Box>
)

const ActorFact = ({ actor }: { actor: Actor }) => (
  <Box direction="row" gap="xs">
    <ActorMark actor={actor} size={12} />
    <Fact>{actor.name}</Fact>
  </Box>
)

/**
 * A task ready to start: how urgent it is, and the best reason to take it. It was put first, others
 * wait for it, or it is part of an epic.
 */
export function ReadyRow({ item, epic }: { item: TaskItem; epic: string | undefined }) {
  const fact = item.next ? 'Next' : item.unblocks > 0 ? `Unblocks ${item.unblocks}` : epic
  return PressRow({
    mark: <KindMark kind={kindOf(item)} line />,
    title: item.title,
    facts: (
      <>
        <PriorityMark priority={item.priority} />
        {fact === undefined ? null : <Fact>{fact}</Fact>}
      </>
    ),
    id: item.ref.id,
    onPress: press(item)
  })
}

/** A task that waits for the person: what it asks of them. */
export const WaitingRow = ({ item }: { item: TaskItem }) =>
  PressRow({
    mark: <KindMark kind={kindOf(item)} asks line />,
    title: item.title,
    facts: (
      <>
        {item.priority < 2 ? <PriorityMark priority={item.priority} /> : null}
        <Text tone="warning" size="xs" truncate>
          {item.ask === null ? 'Waits for you' : ASKS[item.ask]}
        </Text>
      </>
    ),
    id: item.ref.id,
    onPress: press(item)
  })

/** A task in any state: where it stands, and who has it. */
export const StateRow = ({ item, started = null }: { item: TaskItem; started?: StartedAs }) =>
  PressRow({
    mark: <KindMark kind={kindOf(item)} asks={item.state === 'waiting'} line />,
    title: item.title,
    facts: (
      <>
        {item.priority < 2 && item.state !== 'closed' ? <PriorityMark priority={item.priority} /> : null}
        <StateFact state={item.state} started={started} />
        {item.state === 'in_progress' && item.assignee !== null ? <ActorFact actor={item.assignee} /> : null}
      </>
    ),
    id: item.ref.id,
    onPress: press(item)
  })

/** An epic with tasks to start: how far it is, and how many of its tasks are ready. */
export const EpicRow = ({ epic, ready }: { epic: Epic; ready: number }) =>
  PressRow({
    mark: <KindMark kind="epic" line />,
    title: epic.title,
    facts: (
      <>
        <Done done={epic.done} total={epic.total} />
        <Fact>{ready} ready</Fact>
      </>
    ),
    id: epic.ref.id,
    onPress: press(epic)
  })

/** A task this one is part of or waits for, of which only the title is known. */
export const LinkedRow = ({ title, how, epic, ...row }: Omit<RowProps, 'facts'> & { how: string; epic?: Epic }) =>
  PressRow({
    ...row,
    rowKey: `${how} ${row.id}`,
    title: title || row.id,
    facts: (
      <>
        <Fact>{how}</Fact>
        {epic === undefined ? null : <Done done={epic.done} total={epic.total} />}
      </>
    )
  })
