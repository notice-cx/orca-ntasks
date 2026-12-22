/** What the panel asks the worker, and what the worker tells the panel. */
import type { Match } from './match'
import type { NtasksErrorCode } from './ntasks/errors'
import type { Change, TaskDetail, TaskItem, TaskList, TaskRef } from './ntasks/source'

export type FailureCode =
  | NtasksErrorCode
  /** Nobody has connected an Ntasks yet. */
  | 'not_connected'
  /** The task changed since the panel drew it, so it was not started. */
  | 'not_ready'
  | 'unexpected'

/**
 * Every answer carries its failure as data. Orca passes on a thrown error's code only when it is
 * one of its own, and the panel needs to tell these apart.
 */
export type Answer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: FailureCode; readonly message: string }

export type Connection =
  | { readonly state: 'not_connected'; readonly address: string }
  | { readonly state: 'signing_in'; readonly address: string; readonly url: string }
  | { readonly state: 'signed_out'; readonly address: string }
  | { readonly state: 'connected'; readonly address: string; readonly canChange: boolean }
  | { readonly state: 'orca_too_old' }

export type SignInOutcome = { readonly state: 'pending' } | { readonly state: 'connected' | 'cancelled' }

/** A task an agent was started on from this Orca. */
export interface StartedTask {
  readonly task: TaskItem
  readonly areaName: string
  readonly workspaceId: string
  readonly workspaceName: string
}

export interface ProjectChoice {
  readonly key: string
  readonly name: string
}

export interface StartOptions {
  readonly projects: readonly ProjectChoice[]
  /** The project for each Area asked about, by its id. */
  readonly areas: Readonly<Record<string, Match>>
  readonly agents: readonly { readonly id: string; readonly name: string }[]
  /** The agent chosen last. */
  readonly agent: string
}

export interface StartResult {
  readonly workspaceId: string
  readonly workspaceName: string
  /** Why the agent is not running in the workspace, or null when it is. */
  readonly agentProblem: string | null
}

export interface Board extends TaskList {
  readonly started: readonly StartedTask[]
  readonly readAt: number
  readonly revision: number
}

declare module 'orca' {
  interface PluginRequests {
    'connection.read': { input: Record<string, never>; output: Answer<Connection> }
    /** With `change`, asks to change tasks as well as read them. */
    'signIn.start': { input: { address: string; change: boolean }; output: Answer<{ url: string }> }
    /** Answers when the sign-in ends, or `pending` before Orca would give up on the request. */
    'signIn.wait': { input: Record<string, never>; output: Answer<SignInOutcome> }
    'signIn.cancel': { input: Record<string, never>; output: Answer<null> }
    /** `revoked` is false when Ntasks could not be told; the sign-in is gone from Orca either way. */
    'connection.end': { input: Record<string, never>; output: Answer<{ revoked: boolean }> }
    /** With `have`, the revision the panel shows: null when it is still the newest. */
    'tasks.list': { input: { have: number | null }; output: Answer<Board | null> }
    'tasks.search': { input: { words: string }; output: Answer<{ tasks: readonly TaskItem[]; total: number }> }
    'tasks.get': {
      input: { ref: TaskRef }
      output: Answer<{ task: TaskDetail; started: { workspaceId: string; workspaceName: string } | null }>
    }
    'task.change': { input: { ref: TaskRef; change: Change }; output: Answer<null> }
    'start.options': { input: { areaIds: readonly string[] }; output: Answer<StartOptions> }
    /** Keeps a choice for the next start: the project for an Area, or the agent. */
    'start.choose': { input: { areaId: string; projectKey: string } | { agent: string }; output: Answer<null> }
    'start.run': {
      input: { ref: TaskRef; projectKey: string; agent: string }
      output: Answer<StartResult>
    }
    'workspace.open': { input: { workspaceId: string }; output: Answer<null> }
  }
  interface PluginPanelEvents {
    /** A start ended, also one the panel stopped waiting for. */
    'start.ended': { taskId: string; answer: Answer<StartResult> }
  }
}
