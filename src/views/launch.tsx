/** Starting an agent: the button that names the agent and the project, and the way to change either. */
import {
  Box,
  Button,
  Callout,
  Field,
  IconButton,
  read,
  Row,
  Select,
  set,
  Skeleton,
  Spinner,
  Stack,
  Text,
  type OrcaNode
} from 'orca'
import type { TaskArea, TaskDetail, TaskItem } from '../ntasks/source'
import type { Board, StartOptions } from '../protocol'
import { byProject, leftOut } from '../session'
import {
  chooseAgent,
  chooseProject,
  choosing,
  clearSelection,
  launch,
  launchFailure,
  outcomes,
  selected,
  selectionNote,
  start,
  starting,
  startSelected
} from '../state'
import { count, WHY } from '../words'
import { Main, Problem } from './parts'

const agentName = (options: StartOptions) =>
  options.agents.find((one) => one.id === options.agent)?.name ?? options.agent

/** The project for one Area, the likely ones first when none is certain. */
function ProjectSelect({ options, areaId, areaName }: { options: StartOptions; areaId: string; areaName: string }) {
  const { projectKey = null, likely = [] } = options.areas[areaId] ?? {}
  const rank = (key: string) => (likely.includes(key) ? 0 : 1)
  const label = `Project for ${areaName}`
  return (
    <Field label={label} required>
      <Select
        label={label}
        labelHidden
        placeholder="Choose a project"
        value={projectKey ?? ''}
        options={[...options.projects]
          .sort((a, b) => rank(a.key) - rank(b.key))
          .slice(0, 500)
          .map(({ key, name }) => ({ value: key, label: name }))}
        onChange={(key) => void chooseProject(areaId, key)}
      />
    </Field>
  )
}

const AgentSelect = ({ options }: { options: StartOptions }) => (
  <Select
    label="Agent"
    value={options.agent}
    options={options.agents.map((one) => ({ value: one.id, label: one.name }))}
    onChange={(id) => void chooseAgent(id)}
  />
)

const StartBox = ({ children }: { children?: OrcaNode }) => (
  <Box border radius="lg" background="card" padding="sm" gap="sm">
    {children}
  </Box>
)

/**
 * Where the agent will work, why there, and the way to change it. The button names only the agent:
 * it cannot cut its text, and a project's name would run past it in a narrow sidebar.
 */
function Place({ project = null, children }: { project?: string | null; children?: OrcaNode }) {
  const open = read(choosing)
  return (
    <Box direction="row" gap="sm" justify="between">
      <Box grow gap="none">
        {project === null || open ? null : (
          <Text weight="medium" truncate>
            {project}
          </Text>
        )}
        <Text muted size="xs">
          {children}
        </Text>
      </Box>
      <Box shrink={false}>
        <Button size="xs" variant="ghost" onPress={() => set(choosing, !open)}>
          {open ? 'Done' : 'Change'}
        </Button>
      </Box>
    </Box>
  )
}

const NoProjects = () => (
  <Callout tone="warning" icon="folder" title="Add a Git project to Orca first">
    <Text>An agent works in a workspace of its own, which Orca creates from a Git project.</Text>
  </Callout>
)

const projectName = (options: StartOptions, key: string | null) =>
  options.projects.find((one) => one.key === key)?.name ?? null

const Failure = () => {
  const failure = read(launchFailure)
  return failure === null ? null : <Problem message={failure.message} />
}

export function StartTask({ detail }: { detail: TaskDetail }) {
  const options = read(launch)
  const { areaId } = detail.ref
  const match = options?.areas[areaId]
  if (options === null || match === undefined)
    return read(launchFailure) === null ? <Skeleton label="Finding the project" shape="block" /> : <Failure />
  if (options.projects.length === 0) return <NoProjects />
  if (read(starting).has(detail.ref.id))
    return (
      <StartBox>
        <Spinner label="Creating the workspace" />
      </StartBox>
    )
  const project = projectName(options, match.projectKey)
  return (
    <StartBox>
      {read(choosing) || project === null ? (
        <>
          <ProjectSelect options={options} areaId={areaId} areaName={detail.areaName} />
          <AgentSelect options={options} />
        </>
      ) : null}
      {project === null || match.why === null ? null : (
        <Place project={project}>{WHY[match.why](detail.areaName)}</Place>
      )}
      <Failure />
      <Main icon="play" onPress={() => void start(detail.ref)} disabled={project === null}>
        {`Start ${agentName(options)}`}
      </Main>
    </StartBox>
  )
}

/** What starting the selected tasks does, at the bottom of the list while any is selected. */
export function StartSelected({ now }: { now: Board }) {
  const refs = read(selected)
  const note = read(selectionNote)
  const tasks = now.tasks.filter(({ ref }) => refs.some(({ id }) => id === ref.id))
  if (tasks.length === 0)
    return note === null ? null : (
      <StartBox>
        <Noted note={note} />
      </StartBox>
    )
  return (
    <StartBox>
      <Box direction="row" gap="sm" justify="between">
        <Text weight="semibold">{count(tasks.length, 'task')} selected</Text>
        <Button size="xs" variant="ghost" onPress={clearSelection}>
          Clear
        </Button>
      </Box>
      {note === null ? null : <Noted note={note} />}
      <Sessions tasks={tasks} areas={now.areas} />
    </StartBox>
  )
}

const Noted = ({ note }: { note: string }) => (
  <Box direction="row" align="start" gap="sm" justify="between">
    <Text muted size="xs">
      {note}
    </Text>
    <IconButton icon="close" label="Dismiss" size="xs" variant="ghost" onPress={() => set(selectionNote, null)} />
  </Box>
)

function Sessions({ tasks, areas }: { tasks: readonly TaskItem[]; areas: readonly TaskArea[] }) {
  const options = read(launch)
  const own = areas.filter(({ areaId }) => tasks.some(({ ref }) => ref.areaId === areaId))
  if (options === null || own.some(({ areaId }) => options.areas[areaId] === undefined))
    return read(launchFailure) === null ? <Skeleton label="Finding the project" shape="block" /> : <Failure />
  if (options.projects.length === 0) return <NoProjects />
  if (tasks.some(({ ref }) => read(starting).has(ref.id))) return <Spinner label="Creating the workspace" />
  const projectOf = (areaId: string) => {
    const key = options.areas[areaId]?.projectKey ?? null
    return projectName(options, key) === null ? null : key
  }
  const { sessions, unplaced } = byProject(tasks, projectOf)
  const asked = read(choosing) ? own : own.filter(({ areaId }) => projectOf(areaId) === null)
  const agent = agentName(options)
  const [only] = sessions
  const alone = sessions.length === 1 && only !== undefined && unplaced.length === 0
  return (
    <>
      {asked.map(({ areaId, name }) => (
        <ProjectSelect key={areaId} options={options} areaId={areaId} areaName={name} />
      ))}
      {asked.length === 0 ? null : <AgentSelect options={options} />}
      {sessions.length < 2 ? null : (
        <Stack gap="xs">
          {sessions.map((one) => (
            <Box key={one.projectKey} direction="row" gap="sm" justify="between">
              <Text size="sm" truncate>
                {projectName(options, one.projectKey)}
              </Text>
              <Box shrink={false}>
                <Text muted size="xs">
                  {count(one.tasks.length, 'task')}
                </Text>
              </Box>
            </Box>
          ))}
        </Stack>
      )}
      {unplaced.length > 0 ? null : (
        <Place project={alone ? projectName(options, only.projectKey) : null}>
          {alone ? why(own, options) : `${agent}, one for each project`}
        </Place>
      )}
      {leftOut(tasks).map(({ id, after }) => (
        <Text key={`${id} ${after}`} tone="warning" size="xs">
          {`${id} comes after ${after}, which is still open.`}
        </Text>
      ))}
      <Failure />
      <Main
        icon="play"
        disabled={unplaced.length > 0}
        onPress={() =>
          void startSelected(
            sessions.map((one) => ({ projectKey: one.projectKey, refs: one.tasks.map(({ ref }) => ref) }))
          )
        }
      >
        {alone || unplaced.length > 0 ? `Start ${agent}` : `Start ${sessions.length} agents`}
      </Main>
    </>
  )
}

function why([area, ...others]: readonly TaskArea[], { areas }: StartOptions): string {
  const reason = area === undefined || others.length > 0 ? null : (areas[area.areaId]?.why ?? null)
  return area === undefined || reason === null ? 'One agent, one task after another' : WHY[reason](area.name)
}

/** What did not go as asked when the selected tasks were started, and what exists now. */
export function Outcomes() {
  const all = read(outcomes)
  if (all.every(({ answer }) => answer.ok && answer.value.skipped.length === 0 && answer.value.agentProblem === null))
    return null
  const options = read(launch)
  const failed = all.some(({ answer }) => !answer.ok)
  return (
    <Callout
      tone={failed ? 'danger' : 'warning'}
      icon={failed ? 'error' : 'warning'}
      title="Not everything was started"
    >
      <Stack gap="xs">
        {all.map(({ projectKey, taskIds, answer }) => (
          <Stack key={taskIds.join()} gap="xs">
            {answer.ok ? (
              <Text>{`Started ${answer.value.taskIds.join(', ')} in the workspace ${answer.value.workspaceName}.`}</Text>
            ) : (
              <Text>
                {`Not started in ${(options && projectName(options, projectKey)) ?? 'the project'}: ${taskIds.join(', ')}. ${answer.message}`}
              </Text>
            )}
            {answer.ok && answer.value.agentProblem !== null ? <Text>{answer.value.agentProblem}</Text> : null}
            {answer.ok
              ? answer.value.skipped.map(({ id, why }) => <Text key={id}>{`Left out ${id}: ${why}.`}</Text>)
              : null}
          </Stack>
        ))}
        <Row>
          <Button size="xs" variant="outline" onPress={() => set(outcomes, [])}>
            Dismiss
          </Button>
        </Row>
      </Stack>
    </Callout>
  )
}
