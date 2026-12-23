import { expect, mock, test } from 'claude-code/testing'

const BAND = {
  plugin: 'progress-band',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: true,
    maxRows: 6,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 6 },
    view: {},
  },
} as const

test('the band shows steps, weekly and 5h usage on every surface', async ($, on) => {
  const clock = mock.clock(on)
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { window: 200000, tokens: 40000, percent: 20 },
      rateLimits: [
        { kind: 'seven_day', percentUsed: 27 },
        { kind: 'five_hour', percentUsed: 41.5 },
      ],
    },
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {} }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({
    tool: 'mcp__ccd_turn__update_plan',
    items: [
      { content: 'one', status: 'in_progress' },
      { content: 'two', status: 'pending' },
    ],
  } as never)
  await clock.advance(5 * 60000)
  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', advance: true } as never)

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const info = await ui.find({ type: 'Text', text: /Weekly 27%/ })
    expect(info?.text).toMatch(/5h limit 42%/)
    expect(info?.text).toMatch(/Context 20%/)
    expect(info?.text).toMatch(/5 min, ~5 min left/)
    expect((await ui.find({ type: 'Text', text: /steps/ }))?.text).toMatch(/1 of 2 steps/)
    await ui.unmount()
  }
})

test('a chat with no task list shows the running turn', async ($, on) => {
  const clock = mock.clock(on)
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200000 }, rateLimits: [{ kind: 'seven_day', percentUsed: 10 }] },
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: {} }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'hi' })
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.tool.call({ tool: 'Bash', command: 'pwd' })
  await clock.advance(3 * 60000)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /Working/ }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /Weekly 10%/ }))?.text).toMatch(/3 min, 2 actions/)
    await ui.unmount()
  }
})

test('limits warn once per window as they cross 80% (5h) and 90% (weekly)', async ($, on) => {
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.notify', () => ({ value: { isSent: true, channel: 'test' } }))
  on('session.measure', () => ({ changed: ['rateLimits'] }) as never)

  const measure = (fiveHour: number, weekly: number) =>
    $.session.measure({
      context: { window: 200000 },
      rateLimits: [
        { kind: 'five_hour', percentUsed: fiveHour, resetsAt: '2026-12-01T12:00:00Z' },
        { kind: 'seven_day', percentUsed: weekly, resetsAt: '2026-12-05T00:00:00Z' },
      ],
      changed: ['rateLimits'],
    } as never)

  await measure(70, 50)
  expect(toasts.length).toBe(0)
  await measure(82, 50)
  expect(toasts.length).toBe(1)
  expect(toasts[0]).toMatch(/5-hour limit: 82%/)
  await measure(85, 91)
  expect(toasts.length).toBe(2)
  expect(toasts[1]).toMatch(/Weekly limit: 91%/)
})
