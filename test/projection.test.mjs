import assert from 'node:assert/strict'
import test from 'node:test'
import { applyUsagePrice, initialUsagePriceState } from '../projection.js'

const beijing = (text) => Date.parse(`${text}+08:00`)
const usage = inputTokens => ({
  inputTokens,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
})
const attempt = (turn, step, time, sample) => ({
  type: 'assistant/attempt',
  seq: step,
  time,
  data: {
    turn,
    step,
    stream: [{ type: 'chunk', time, chunk: { type: 'usage', usage: sample } }],
  },
})
const message = (turn, step, time, sample) => ({
  type: 'assistant/message',
  seq: step,
  time,
  data: {
    turn,
    step,
    usage: sample,
    stream: [],
    message: { source: { provider: 'deepseek-account', model: 'deepseek-flash' } },
  },
})

function prepare(time = beijing('2026-12-24T10:00:00')) {
  let state = initialUsagePriceState()
  state = applyUsagePrice(state, {
    type: 'request/header', seq: 0, time,
    data: { header: { config: { provider: 'deepseek-account', model: 'deepseek-flash' } } },
  })
  state = applyUsagePrice(state, { type: 'step/start', seq: 1, time, data: { turn: 1, step: 1 } })
  return state
}

test('a step sample is replaced instead of double counted, and request start picks the tier', () => {
  let state = prepare()
  const time = beijing('2026-12-24T11:00:00')
  state = applyUsagePrice(state, attempt(1, 1, time, usage(500_000)))
  assert.equal(state.view.cost, 1)

  const duplicate = applyUsagePrice(state, attempt(1, 1, time, usage(500_000)))
  assert.equal(duplicate, state)

  state = applyUsagePrice(state, attempt(1, 1, time, usage(1_000_000)))
  assert.equal(state.view.cost, 2)
  assert.equal(state.view.complete, true)
  assert.deepEqual(state.view.byTurn['1'], { cost: 2, complete: true })

  state = applyUsagePrice(state, message(1, 1, beijing('2026-12-24T12:30:00'), usage(1_000_000)))
  // The request began at 09:00 peak; completion after 12:00 must keep the peak rate.
  assert.equal(state.view.cost, 2)
})

test('crossing a peak boundary between turns adds each request at its own tier', () => {
  let state = prepare()
  state = applyUsagePrice(state, message(1, 1, beijing('2026-12-24T09:20:00'), usage(1_000_000)))
  assert.equal(state.view.cost, 2)

  const offPeakStart = beijing('2026-12-24T12:10:00')
  state = applyUsagePrice(state, { type: 'step/start', seq: 2, time: offPeakStart, data: { turn: 1, step: 2 } })
  state = applyUsagePrice(state, message(1, 2, beijing('2026-12-24T12:20:00'), usage(1_000_000)))
  assert.equal(state.view.cost, 3)
  assert.equal(state.view.byTurn['1'].cost, 3)
})

test('a retry contributes a new request while a final sample replaces its own attempt', () => {
  let state = prepare()
  state = applyUsagePrice(state, attempt(1, 1, beijing('2026-12-24T10:01:00'), usage(1_000_000)))
  state = applyUsagePrice(state, {
    type: 'llm/retry-started', seq: 2, time: beijing('2026-12-24T10:02:00'),
    data: { turn: 1, step: 1 },
  })
  state = applyUsagePrice(state, attempt(1, 1, beijing('2026-12-24T10:03:00'), usage(500_000)))
  assert.equal(state.view.cost, 3)
})

test('a retry uses its own start time when it crosses a pricing boundary', () => {
  let state = prepare(beijing('2026-12-24T11:59:00'))
  state = applyUsagePrice(state, attempt(1, 1, beijing('2026-12-24T11:59:30'), usage(1_000_000)))
  assert.equal(state.view.cost, 2) // Peak rate for the first request.

  state = applyUsagePrice(state, {
    type: 'llm/retry-started', seq: 2, time: beijing('2026-12-24T12:01:00'),
    data: { turn: 1, step: 1 },
  })
  state = applyUsagePrice(state, attempt(1, 1, beijing('2026-12-24T12:01:30'), usage(1_000_000)))
  assert.equal(state.view.cost, 3) // The retry started at the off-peak rate.
})

test('an unpriced route makes the affected turn and session incomplete until replaced', () => {
  let state = prepare()
  state = { ...state, model: 'unknown-model' }
  state = applyUsagePrice(state, attempt(1, 1, beijing('2026-12-24T10:02:00'), usage(1_000_000)))
  assert.equal(state.view.cost, 0)
  assert.equal(state.view.complete, false)
  assert.deepEqual(state.view.byTurn['1'], { cost: 0, complete: false })

  state = applyUsagePrice(state, message(1, 1, beijing('2026-12-24T10:03:00'), usage(1_000_000)))
  assert.equal(state.view.cost, 2)
  assert.equal(state.view.complete, true)
})

test('fork-inherited events are not counted again', () => {
  let state = initialUsagePriceState(3)
  state = applyUsagePrice(state, {
    type: 'request/header', seq: 0, time: beijing('2026-12-24T10:00:00'),
    data: { header: { config: { provider: 'deepseek-account', model: 'deepseek-flash' } } },
  })
  state = applyUsagePrice(state, { type: 'step/start', seq: 1, time: beijing('2026-12-24T10:00:00'), data: { turn: 1, step: 1 } })
  state = applyUsagePrice(state, message(1, 1, beijing('2026-12-24T10:01:00'), usage(1_000_000)))
  assert.equal(state.view.cost, 0)

  state = applyUsagePrice(state, {
    type: 'request/header', seq: 3, time: beijing('2026-12-24T10:00:00'),
    data: { header: { config: { provider: 'deepseek-account', model: 'deepseek-flash' } } },
  })
  state = applyUsagePrice(state, { type: 'step/start', seq: 4, time: beijing('2026-12-24T10:00:00'), data: { turn: 2, step: 1 } })
  state = applyUsagePrice(state, { ...message(2, 1, beijing('2026-12-24T10:01:00'), usage(1_000_000)), seq: 5 })
  assert.equal(state.view.cost, 2)
})
