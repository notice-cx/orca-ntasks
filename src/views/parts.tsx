/** The pieces more than one view is made of. */
import { Box, Button, Callout, Heading, Markdown, Stack, Text, type OrcaNode } from 'orca'
import { ProgressRing, StateSymbol } from './marks'

/** A symbol and a word or two, in a rounded frame. */
export const Chip = ({ children }: { children?: OrcaNode }) => (
  <Box direction="row" gap="xs" border radius="full" paddingX="sm" height={24} shrink={false} maxWidth="100%">
    {children}
  </Box>
)

/** A screen or list with nothing in it: a symbol, a few words and a way on. */
export const Quiet = ({
  mark,
  title,
  note,
  children
}: {
  mark: OrcaNode
  title: string
  note?: string
  children?: OrcaNode
}) => (
  <Box align="center" gap="sm" paddingX="md" paddingY="lg">
    <Box width={48} height={48} radius="full" background="muted" align="center" justify="center">
      {mark}
    </Box>
    <Stack gap="xs" align="center">
      <Text weight="medium">{title}</Text>
      {note === undefined ? null : (
        <Text muted size="xs">
          {note}
        </Text>
      )}
    </Stack>
    {children}
  </Box>
)

export const Problem = ({ message }: { message: string }) => (
  <Callout tone="danger" icon="error">
    <Text>{message}</Text>
  </Callout>
)

/** How much of something is done. */
export const Done = ({ done, total }: { done: number; total: number }) => (
  <Box direction="row" gap="xs" shrink={false}>
    <ProgressRing done={done} total={total} />
    <Text muted size="xs">
      {done} of {total}
    </Text>
  </Box>
)

/** Points with what is done ticked, under their heading and how many are. */
export function Checklist({ title, points }: { title: string; points: readonly { text: string; done: boolean }[] }) {
  const done = points.filter((point) => point.done).length
  return (
    <Stack gap="sm">
      <Box direction="row" gap="sm" justify="between">
        <Heading level={2}>{title}</Heading>
        <Done done={done} total={points.length} />
      </Box>
      {points.map(({ text, done: ticked }, index) => (
        <Box key={String(index)} direction="row" align="start" gap="sm">
          <Box height={20} justify="center" shrink={false}>
            <StateSymbol name={ticked ? 'done' : 'open'} alt={ticked ? 'Done:' : 'To do:'} />
          </Box>
          <Box grow>
            <Markdown content={text} />
          </Box>
        </Box>
      ))}
    </Stack>
  )
}

/** The way back to the list, with what else belongs at the top of a screen. */
export const Back = ({ onPress, children }: { onPress: () => void; children?: OrcaNode }) => (
  <Box direction="row" justify="between">
    <Button variant="ghost" size="sm" onPress={onPress}>
      ← Tasks
    </Button>
    {children}
  </Box>
)

interface MainProps {
  readonly icon: 'play' | 'branch' | 'open-external'
  readonly onPress: () => unknown
  readonly disabled?: boolean
  readonly children?: OrcaNode
}

/** The one thing to do next, across the whole width. */
export const Main = ({ icon, onPress, disabled = false, children }: MainProps) => (
  <Stack align="stretch">
    <Button variant="solid" tone="accent" icon={icon} onPress={onPress} disabled={disabled}>
      {children}
    </Button>
  </Stack>
)
