import { Box, read, Spinner } from 'orca'
import { ConnectView, TooOldView } from './views/connect'
import { Logo } from './views/marks'
import { TaskView } from './views/task'
import { TasksView } from './views/tasks'
import { connection, showConnection, task } from './state'

export { setup } from './state'

export default function Panel() {
  const now = read(connection)
  if (now === null)
    return (
      <Box align="center" gap="md" paddingY="lg">
        <Logo />
        <Spinner label="Opening Ntasks" labelHidden />
      </Box>
    )
  if (now.state === 'orca_too_old') return <TooOldView />
  if (now.state !== 'connected' || read(showConnection)) return <ConnectView now={now} />
  const open = read(task)
  return open === null ? <TasksView /> : <TaskView open={open} />
}
