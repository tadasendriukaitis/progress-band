import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionRateLimit, SessionContextUsage } from 'claude-code'

import type { Plan, StepStatus, Turn, Usage, Window } from '../types'

const plan = atom({ plugin: 'progress-band', key: 'plan' } as const, null)
const usage = atom({ plugin: 'progress-band', key: 'usage' } as const, { weekly: null, fiveHour: null, context: null })
const turn = atom({ plugin: 'progress-band', key: 'turn' } as const, null)
const alerted = atom({ plugin: 'progress-band', key: 'alerted' } as const, [] as string[])
const tick = atom({ plugin: 'progress-band', key: 'tick' } as const, 0)

const ORANGE = '#D97757'

// A small pixel creature in Claude orange, drawn for this mod.
const MASCOT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 10" shape-rendering="crispEdges">
<rect x="2" y="1" width="8" height="6" fill="${ORANGE}"/>
<rect x="0" y="3" width="2" height="2" fill="${ORANGE}"/>
<rect x="10" y="3" width="2" height="2" fill="${ORANGE}"/>
<rect x="4" y="3" width="1" height="2" fill="#1f1e1d"/>
<rect x="7" y="3" width="1" height="2" fill="#1f1e1d"/>
<rect x="2" y="7" width="1" height="2" fill="${ORANGE}"/>
<rect x="4" y="7" width="1" height="2" fill="${ORANGE}"/>
<rect x="7" y="7" width="1" height="2" fill="${ORANGE}"/>
<rect x="9" y="7" width="1" height="2" fill="${ORANGE}"/>
</svg>`

const barSvg = (done: number, total: number): string => {
  const w = 140
  const fill = total > 0 ? Math.round((w * done) / total) : 0
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} 8">` +
    `<rect x="0" y="0" width="${w}" height="8" rx="4" fill="${ORANGE}" fill-opacity="0.22"/>` +
    (fill > 0 ? `<rect x="0" y="0" width="${fill}" height="8" rx="4" fill="${ORANGE}"/>` : '') +
    `</svg>`
}

// A bar with a segment sliding across it, for work with no known end.
const RUNNING_BAR = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 8">` +
  `<rect x="0" y="0" width="140" height="8" rx="4" fill="${ORANGE}" fill-opacity="0.22"/>` +
  `<rect x="-50" y="0" width="50" height="8" rx="4" fill="${ORANGE}">` +
  `<animate attributeName="x" from="-50" to="140" dur="1.6s" repeatCount="indefinite"/></rect>` +
  `</svg>`

const barText = (done: number, total: number): string => {
  const cells = 12
  const fill = total > 0 ? Math.round((cells * done) / total) : 0
  return '█'.repeat(fill) + '░'.repeat(cells - fill)
}

const PLAN_TOOL = 'mcp__ccd_turn__update_plan'
const WRAP_TOOL = 'mcp__ccd_turn__wrap_up'

const isStatus = (s: unknown): s is StepStatus =>
  s === 'pending' || s === 'in_progress' || s === 'completed'

const statusesOf = (items: unknown): StepStatus[] | null => {
  if (!Array.isArray(items)) return null
  return items.map(item => {
    const s = (item as { status?: unknown } | null)?.status
    return isStatus(s) ? s : 'pending'
  })
}

const startNext = (steps: StepStatus[]): StepStatus[] => {
  const i = steps.indexOf('pending')
  return i < 0 ? steps : steps.map((s, j) => (j === i ? 'in_progress' : s))
}

// Mirrors how the desktop task list reads update_plan's arguments.
const applyPlanCall = (prev: Plan | null, input: Record<string, unknown>, now: number): Plan | null => {
  const fresh = statusesOf(input.items)
  if (fresh) {
    const keepClock = prev !== null && prev.doneAt === null
    return { steps: fresh, startedAt: keepClock ? prev.startedAt : now, doneAt: null }
  }
  if (prev === null) return null

  let steps = [...prev.steps]
  if (input.advance === true) {
    const i = steps.indexOf('in_progress')
    if (i >= 0) steps[i] = 'completed'
    steps = startNext(steps)
  }
  if (Array.isArray(input.done)) {
    for (const n of input.done) {
      if (typeof n === 'number' && steps[n - 1] !== undefined) steps[n - 1] = 'completed'
    }
  }
  if (typeof input.start === 'number' && steps[input.start - 1] !== undefined) {
    steps = steps.map(s => (s === 'in_progress' ? 'pending' : s))
    steps[input.start - 1] = 'in_progress'
  }
  const isDone = steps.length > 0 && steps.every(s => s === 'completed')
  return { ...prev, steps, doneAt: isDone ? now : null }
}

const windowOf = (limits: readonly SessionRateLimit[], kind: string): Window | null => {
  const w = limits.find(l => l.kind === kind)
  return w ? { percent: Math.round(w.percentUsed), resetsAt: w.resetsAt ?? null } : null
}

const saveUsage = async (
  $: EngineInterface,
  rateLimits: readonly SessionRateLimit[],
  context: SessionContextUsage,
) => {
  const next: Usage = {
    weekly: windowOf(rateLimits, 'seven_day'),
    fiveHour: windowOf(rateLimits, 'five_hour'),
    context: context.percent ?? null,
  }
  await update($, usage, prev => ({
    weekly: next.weekly ?? prev.weekly,
    fiveHour: next.fiveHour ?? prev.fiveHour,
    context: next.context ?? prev.context,
  }))
}

// Warn once per limit window as it crosses these.
const LIMIT_ALERTS = [
  { kind: 'five_hour', name: '5-hour limit', at: 80 },
  { kind: 'seven_day', name: 'Weekly limit', at: 90 },
] as const

async function alertLimits($: EngineInterface, rateLimits: readonly SessionRateLimit[]): Promise<void> {
  const already = await read($, alerted)
  const fresh: string[] = []
  for (const a of LIMIT_ALERTS) {
    const w = rateLimits.find(l => l.kind === a.kind)
    if (!w || w.percentUsed < a.at) continue
    const key = `${a.kind}:${w.resetsAt ?? 'now'}`
    if (already.includes(key)) continue
    fresh.push(key)
    const text = `${a.name}: ${Math.round(w.percentUsed)}% used. Finish the most important work first.`
    $.ui.toast(text, { timeoutMs: 10000 })
    try {
      await $.ui.notify(text, { title: 'Limits' })
    } catch {
      // the toast already said it
    }
  }
  if (fresh.length > 0) await update($, alerted, prev => [...prev, ...fresh].slice(-20))
}

const minutes = (ms: number): string => {
  const m = Math.round(ms / 60000)
  if (m < 1) return '<1 min'
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  return m % 60 === 0 ? `${h} h` : `${h} h ${m % 60} min`
}

const resetsIn = (iso: string | null, now: number): string | null => {
  if (!iso) return null
  const t = Date.parse(iso)
  if (!Number.isFinite(t) || t <= now) return null
  const hours = (t - now) / 3600000
  if (hours < 1) return `resets in ${Math.max(1, Math.round(hours * 60))} min`
  return hours >= 24 ? `resets in ${Math.round(hours / 24)} d` : `resets in ${Math.max(1, Math.round(hours))} h`
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    const u = await $.session.usage()
    await saveUsage($, u.rateLimits, u.context)
    // Keeps the elapsed time moving while a task runs.
    $.clock.every(30000, () => {
      void (async () => {
        const p = await read($, plan)
        const t = await read($, turn)
        const isRunning = (p !== null && p.doneAt === null) || (t !== null && t.doneAt === null)
        if (isRunning) await update($, tick, n => n + 1)
      })()
    })
    return result
  })

  on('session.measure', async ($, e, next) => {
    await saveUsage($, e.rateLimits, e.context)
    await alertLimits($, e.rateLimits)
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    const now = await $.clock.now()
    await update($, turn, prev =>
      prev !== null && prev.doneAt === null ? prev : { startedAt: now, actions: 0, doneAt: null },
    )
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    const now = await $.clock.now()
    await update($, turn, prev => (prev === null || prev.doneAt !== null ? prev : { ...prev, doneAt: now }))
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    if ('deny' in result && result.deny !== undefined) return result
    if (e.agentId !== undefined) return result

    const input = e as unknown as Record<string, unknown>
    const now = await $.clock.now()

    if (e.tool !== PLAN_TOOL && e.tool !== WRAP_TOOL) {
      await update($, turn, prev => (prev === null || prev.doneAt !== null ? prev : { ...prev, actions: prev.actions + 1 }))
    }

    if (e.tool === PLAN_TOOL) {
      await update($, plan, prev => {
        const p = applyPlanCall(prev, input, now)
        return p === null ? null : { ...p, updatedAt: now }
      })
    } else if (e.tool === WRAP_TOOL) {
      await update($, plan, prev =>
        prev === null || prev.doneAt !== null
          ? prev
          : { ...prev, steps: prev.steps.map(() => 'completed' as const), doneAt: now, updatedAt: now },
      )
    } else if (e.tool === 'TodoWrite') {
      const steps = statusesOf(input.todos)
      if (steps) {
        const isDone = steps.length > 0 && steps.every(s => s === 'completed')
        await update($, plan, prev => {
          const keepClock = prev !== null && prev.doneAt === null
          return { steps, startedAt: keepClock ? prev.startedAt : now, doneAt: isDone ? now : null, updatedAt: now }
        })
      }
    }
    return result
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)

    const p = await read($, plan)
    const t: Turn | null = await read($, turn)
    const u = await read($, usage)
    await read($, tick)
    const now = await $.clock.now()

    // The task list wins while it is live or was touched in the current turn;
    // otherwise the band follows the turn itself (chats that keep no task list).
    const planIsCurrent =
      p !== null && p.steps.length > 0 && (p.doneAt === null || t === null || (p.updatedAt ?? 0) >= t.startedAt)
    const hasPlan = planIsCurrent
    const hasTurn = !hasPlan && t !== null
    const hasUsage = u.weekly !== null || u.context !== null
    if (!hasPlan && !hasTurn && !hasUsage) return next(e)

    const parts: string[] = []
    let progress: { done: number; total: number } | null = null

    if (hasPlan && p) {
      const total = p.steps.length
      const done = p.steps.filter(s => s === 'completed').length
      progress = { done, total }
      if (p.doneAt !== null) {
        parts.push(`Done in ${minutes(p.doneAt - p.startedAt)}`)
      } else {
        const elapsed = now - p.startedAt
        let line = minutes(elapsed)
        if (done > 0 && done < total) {
          line += `, ~${minutes((elapsed / done) * (total - done))} left`
        }
        parts.push(line)
      }
    }
    let turnLabel: string | null = null
    let isTurnRunning = false
    if (hasTurn && t) {
      const acts = `${t.actions} ${t.actions === 1 ? 'action' : 'actions'}`
      if (t.doneAt !== null) {
        turnLabel = 'Done'
        parts.push(`Done in ${minutes(t.doneAt - t.startedAt)}, ${acts}`)
      } else {
        isTurnRunning = true
        turnLabel = 'Working'
        parts.push(`${minutes(now - t.startedAt)}, ${acts}`)
      }
    }
    if (u.weekly) {
      const reset = resetsIn(u.weekly.resetsAt, now)
      parts.push(`Weekly ${u.weekly.percent}%${reset ? ` (${reset})` : ''}`)
    }
    if (u.fiveHour) {
      const reset = resetsIn(u.fiveHour.resetsAt, now)
      parts.push(`5h limit ${u.fiveHour.percent}%${reset ? ` (${reset})` : ''}`)
    }
    if (u.context !== null) parts.push(`Context ${u.context}%`)

    const info = parts.join('  |  ')
    const steps = progress ? `${progress.done} of ${progress.total} steps` : ''

    if (e.surface === 'terminal') {
      const { Box, Text } = $.ui.resolve(e)
      return (
        <Box flexDirection="row">
          <Text color={ORANGE}>{'▐▛▜▌ '}</Text>
          {progress ? <Text color={ORANGE}>{`${barText(progress.done, progress.total)} `}</Text> : null}
          {progress ? <Text bold>{`${steps}  `}</Text> : null}
          {turnLabel ? <Text color={ORANGE}>{`${isTurnRunning ? '▒▒▒▒▒▒░░░░░░' : barText(1, 1)} `}</Text> : null}
          {turnLabel ? <Text bold>{`${turnLabel}  `}</Text> : null}
          <Text dimColor>{info}</Text>
        </Box>
      )
    }

    if (e.surface === 'desktop' || e.surface === 'vscode' || e.surface === 'mobile') {
      const { Box, Text, Svg } = $.ui.resolve(e)
      return (
        <Box flexDirection="row" alignItems="center" gap={1}>
          <Svg source={MASCOT} alt="" width={22} height={18} />
          {progress ? (
            <Svg source={barSvg(progress.done, progress.total)} alt={`Task progress: ${steps}`} width={140} height={8} />
          ) : null}
          {progress ? <Text bold>{steps}</Text> : null}
          {turnLabel ? (
            <Svg
              source={isTurnRunning ? RUNNING_BAR : barSvg(1, 1)}
              alt={turnLabel}
              width={140}
              height={8}
            />
          ) : null}
          {turnLabel ? <Text bold>{turnLabel}</Text> : null}
          <Text dimColor>{info}</Text>
        </Box>
      )
    }

    return next(e)
  })
}
