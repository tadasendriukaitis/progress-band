export type StepStatus = 'pending' | 'in_progress' | 'completed'

export type Plan = {
  steps: StepStatus[]
  startedAt: number
  doneAt: number | null
  updatedAt?: number
}

export type Turn = {
  startedAt: number
  actions: number
  doneAt: number | null
}

export type Window = { percent: number; resetsAt: string | null }

export type Usage = {
  weekly: Window | null
  fiveHour: Window | null
  context: number | null
}

declare module 'claude-code' {
  interface PluginState {
    'progress-band': { plan: Plan | null; turn: Turn | null; usage: Usage; tick: number; alerted: string[] }
  }
}
