/**
 * The symbols, as images in assets/marks/ (tools/marks.mjs draws them). States, kinds and
 * priorities look as they do in Ntasks. Each says its name to a screen reader, unless words beside
 * it already do.
 */
import { Box, env, Image, Text } from 'orca'
import type { Actor, TaskItem, TaskState } from '../ntasks/source'
import { KINDS, priorityName, STATES, type Kind } from '../words'

interface MarkProps {
  readonly name: string
  readonly width?: number
  readonly height?: number
  readonly alt?: string
}

/** One image, at the size given. A row's first line is 20 px high, so a mark can sit in its middle. */
function Mark({ name, width = 16, height = width, alt = '', line }: MarkProps & { line?: boolean }) {
  const image = (
    <Box width={width} height={height} shrink={false}>
      <Image size="xs" src={`assets/marks/${name}.png`} alt={alt} />
    </Box>
  )
  return line === true ? (
    <Box height={20} justify="center" shrink={false}>
      {image}
    </Box>
  ) : (
    image
  )
}

export type StateMarkName = 'open' | 'in-progress' | 'waiting' | 'blocked' | 'parked' | 'done'
const STATE_MARKS: Record<TaskState, StateMarkName> = {
  open: 'open',
  ready: 'open',
  waiting: 'waiting',
  in_progress: 'in-progress',
  blocked: 'blocked',
  set_aside: 'parked',
  closed: 'done'
}

export const StateSymbol = ({ name, size = 14, alt }: { name: StateMarkName; size?: number; alt?: string }) => (
  <Mark name={`state-${name}`} width={size} alt={alt} />
)

/** The state's words stand beside it, so it says nothing itself. */
export const StateMark = ({ state, size }: { state: TaskState; size?: number }) => (
  <StateSymbol name={STATE_MARKS[state]} size={size} />
)

/** What a task is, in amber when it waits for the person. */
export function KindMark({
  kind,
  asks = false,
  line,
  named = true
}: {
  kind: Kind
  asks?: boolean
  line?: boolean
  named?: boolean
}) {
  const amber = asks && (kind === 'approval' || kind === 'decision' || kind === 'steps')
  return <Mark name={`${amber ? 'ask' : 'kind'}-${kind}`} alt={named ? KINDS[kind] : ''} line={line} />
}

/** Colour goes only to what to do first. The rest say their figure quietly. */
export function PriorityMark({ priority, named = true }: { priority: number; named?: boolean }) {
  const figure = Math.min(4, Math.max(0, Math.round(priority)))
  if (figure > 1)
    return (
      <Box shrink={false}>
        <Text muted size="xs">
          P{figure}
        </Text>
      </Box>
    )
  return (
    <Mark
      name={figure === 0 ? 'priority-0' : `priority-1-${env.theme.colorScheme}`}
      width={22}
      height={16}
      alt={named ? `${priorityName(figure)} priority` : ''}
    />
  )
}

/** How much is done, with the figures beside it. Only nothing at all is empty, and only all of it full. */
export function ProgressRing({ done, total }: { done: number; total: number }) {
  const eighths = done >= total ? 8 : done <= 0 ? 0 : Math.min(7, Math.max(1, Math.round((done / total) * 8)))
  return <Mark name={`progress-${eighths}`} width={14} alt="Done:" />
}

export type Ticked = 'empty' | 'some' | 'all'
/** `label` says what pressing it does. */
export const BoxMark = ({ ticked, label }: { ticked: Ticked; label: string }) => (
  <Mark name={`box-${ticked}`} alt={label} line />
)

/** Its name stands beside it. */
export const ActorMark = ({ actor, size = 16 }: { actor: Pick<Actor, 'kind'>; size?: number }) => (
  <Mark name={`who-${actor.kind}`} width={size} />
)

/** The first letter of the Area's prefix on a colour of its own. Its name stands beside it. */
export function AreaMark({ prefix, size = 18 }: { prefix: string; size?: number }) {
  const letter = prefix.charAt(0).toLowerCase()
  return /^[a-z]$/u.test(letter) ? <Mark name={`area-${letter}`} width={size} /> : null
}

export const Logo = () => <Mark name="logo" width={40} />

/** What a task is, from its type and what it asks. */
export function kindOf({ type, ask }: Pick<TaskItem, 'type' | 'ask'>): Kind {
  if (ask === 'approve') return 'approval'
  if (ask === 'do') return 'steps'
  if (ask !== null) return 'decision'
  if (type === 'gate') return 'approval'
  return type in KINDS ? (type as Kind) : 'other'
}
