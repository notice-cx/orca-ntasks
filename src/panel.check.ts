import { defineCheck } from 'orca/testing'
import { ADDRESS, board, connected, decision, detail, ok, startOptions, together, unclear } from './testing/sample'

const requests = {
  'connection.read': connected,
  'tasks.list': ok(board),
  'tasks.get': ok({ task: detail, started: null }),
  'start.options': ok(startOptions)
}
const open = (id: string) => ({ plugin: { open: { ...detail.ref, id } } })

export default defineCheck({
  ready: { requests },
  waiting: { requests, persisted: { plugin: { tab: 'waiting' } } },
  started: { requests, persisted: { plugin: { tab: 'started' } } },
  task: { requests, persisted: open('rcp-a1b2') },
  decision: {
    requests: { ...requests, 'tasks.get': ok({ task: decision, started: null }) },
    persisted: open('rcp-b7c8')
  },
  'task-started': {
    requests: {
      ...requests,
      'tasks.get': ok({ task: detail, started: { workspaceId: 'ws-1', workspaceName: 'rcp-a1b2' } })
    },
    persisted: open('rcp-a1b2')
  },
  held: {
    requests: {
      ...requests,
      'tasks.get': ok({
        task: { ...detail, state: 'in_progress', assignee: { name: 'Ntasks for Orca', kind: 'agent' }, can: ['release', 'close'] },
        started: null
      })
    },
    persisted: open('rcp-a1b2')
  },
  'project-unclear': { requests: { ...requests, 'start.options': ok(unclear) }, persisted: open('rcp-a1b2') },
  selected: { requests, persisted: { plugin: { selected: board.tasks.slice(0, 3).map(({ ref }) => ref) } } },
  'started-together': {
    requests: { ...requests, 'tasks.list': ok(together) },
    persisted: { plugin: { tab: 'started' } }
  },
  'not-connected': { requests: { 'connection.read': ok({ state: 'not_connected', address: '' }) } },
  approve: {
    requests: {
      'connection.read': ok({ state: 'signing_in', address: ADDRESS, url: `${ADDRESS}/approve` }),
      'signIn.wait': { ok: false, code: 'unexpected', message: '' }
    }
  },
  'signed-out': { requests: { 'connection.read': ok({ state: 'signed_out', address: ADDRESS }) } },
  offline: {
    requests: {
      ...requests,
      'tasks.list': { ok: false, code: 'offline', message: 'ntasks.example.com did not answer.' }
    }
  },
  'no-tasks': { requests: { ...requests, 'tasks.list': ok({ ...board, tasks: [], sessions: [] }) } },
  'orca-too-old': { requests: { 'connection.read': ok({ state: 'orca_too_old' }) } }
})
