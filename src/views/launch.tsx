/** Starting an agent: the button that names the agent and the project, and the way to change either. */
import { Box, Button, Callout, Field, read, Select, set, Skeleton, Spinner, Stack, Text, type OrcaNode } from 'orca'
import type { TaskDetail } from '../ntasks/source'
import type { StartOptions } from '../protocol'
import { chooseAgent, chooseProject, choosing, launch, launchFailure, start, starting } from '../state'
import { WHY } from '../words'
import { ActorMark } from './marks'
import { Main, Problem } from './parts'

/** A button is one line. The whole name is in the list under Change. */
const NAME = 24
const brief = (name: string) => (name.length <= NAME ? name : `${name.slice(0, NAME).trimEnd()}…`)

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

export function StartTask({ detail }: { detail: TaskDetail }) {
  const options = read(launch)
  const { areaId } = detail.ref
  const match = options?.areas[areaId]
  const failure = read(launchFailure)
  const problem = failure === null ? null : <Problem message={failure.message} />
  if (options === null || match === undefined) return problem ?? <Skeleton label="Finding the project" shape="block" />
  if (options.projects.length === 0)
    return (
      <Callout tone="warning" icon="folder" title="Add a Git project to Orca first">
        <Text>An agent works in a workspace of its own, which Orca creates from a Git project.</Text>
      </Callout>
    )
  if (read(starting).has(detail.ref.id))
    return (
      <StartBox>
        <Spinner label="Creating the workspace" />
      </StartBox>
    )
  const project = options.projects.find((one) => one.key === match.projectKey)
  const open = read(choosing) || project === undefined
  return (
    <StartBox>
      {open ? (
        <Stack gap="sm">
          <ProjectSelect options={options} areaId={areaId} areaName={detail.areaName} />
          <AgentSelect options={options} />
        </Stack>
      ) : null}
      {problem}
      <Main icon="play" onPress={() => void start(detail.ref)} disabled={project === undefined}>
        {project === undefined
          ? `Start ${agentName(options)}`
          : `Start ${agentName(options)} in ${brief(project.name)}`}
      </Main>
      {project === undefined ? null : (
        <Box direction="row" gap="sm" justify="between">
          <Text muted size="xs">
            {match.why === null ? '' : WHY[match.why](detail.areaName)}
          </Text>
          <Button size="xs" variant="ghost" onPress={() => set(choosing, !open)}>
            {open ? 'Done' : 'Change'}
          </Button>
        </Box>
      )}
    </StartBox>
  )
}
