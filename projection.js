/**
 * Session projection for DeepSeek CNY cost.
 *
 * The fold follows the event path used by DSH's tokenUsage projection:
 * assistant/attempt and assistant/message samples are replaced within one
 * (turn, step), and a retry opens a fresh contribution at its own start time.
 * Fork-inherited history stays in the log but is not billed again. Peak/off-peak
 * selection uses the request start, not its completion.
 */

import { costOf, priceEntryFor } from './pricing.js'

const EMPTY_TURN = Object.freeze({ cost: 0, unpriced: 0 })
const EMPTY_VIEW = Object.freeze({ cost: 0, complete: true, byTurn: Object.freeze({}) })

function cleanCost(value) {
  const clean = Math.max(0, Math.round((Number(value) || 0) * 1e9) / 1e9)
  return Object.is(clean, -0) ? 0 : clean
}

/** Initial state for an empty log. Fork-inherited events are not billed again. */
export function initialUsagePriceState(inheritedCount = 0) {
  const inherited = Number.isSafeInteger(inheritedCount) && inheritedCount > 0 ? inheritedCount : 0
  return {
    inheritedCount: inherited,
    provider: '',
    model: '',
    step: null,
    last: null,
    total: 0,
    unpriced: 0,
    byTurn: {},
    view: EMPTY_VIEW,
  }
}

function streamUsage(stream) {
  if (!Array.isArray(stream)) return undefined
  for (let index = stream.length - 1; index >= 0; index -= 1) {
    const record = stream[index]
    if (record?.type === 'chunk' && record.chunk?.type === 'usage' && record.chunk.usage != null) {
      return record.chunk.usage
    }
  }
  return undefined
}

function usageForEvent(event) {
  const data = event.data
  if (event.type === 'assistant/message') return data?.usage ?? streamUsage(data?.stream)
  if (event.type === 'assistant/attempt') return streamUsage(data?.stream)
  return undefined
}

function routeForEvent(state, event) {
  if (event.type === 'assistant/message') {
    const source = event.data?.message?.source
    return {
      provider: source?.provider || state.provider,
      model: source?.model || state.model,
    }
  }
  return { provider: state.provider, model: state.model }
}

function sameContribution(left, right) {
  return left.cost === right.cost && left.unpriced === right.unpriced
}

function rebuildView(total, unpriced, byTurn) {
  const turnView = {}
  for (const [turn, entry] of Object.entries(byTurn)) {
    turnView[turn] = { cost: cleanCost(entry.cost), complete: entry.unpriced === 0 }
  }
  return {
    cost: cleanCost(total),
    complete: unpriced === 0,
    byTurn: turnView,
  }
}

function addSample(state, event, usage) {
  const turn = Number.isSafeInteger(event.data?.turn) ? event.data.turn : 0
  const step = Number.isSafeInteger(event.data?.step) ? event.data.step : 0
  const key = `${turn}:${step}`
  const pricingTime = state.step?.key === key ? state.step.at : event.time
  const { provider, model } = routeForEvent(state, event)
  const buckets = {
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
    cacheReadTokens: usage.cacheReadTokens ?? 0,
    cacheWriteTokens: usage.cacheWriteTokens ?? 0,
    reasoningTokens: usage.reasoningTokens ?? 0,
  }
  const fingerprint = JSON.stringify([
    provider, model, pricingTime,
    buckets.inputTokens, buckets.outputTokens, buckets.cacheReadTokens,
    buckets.cacheWriteTokens, buckets.reasoningTokens,
  ])
  const previous = state.last?.key === key ? state.last : null
  if (previous !== null && previous.fingerprint === fingerprint) return state

  const entry = priceEntryFor(provider, model)
  const contribution = entry === null
    ? { cost: 0, unpriced: true }
    : { cost: costOf(buckets, entry, pricingTime), unpriced: false }
  const last = {
    key, turn, step, fingerprint,
    cost: cleanCost(contribution.cost),
    unpriced: contribution.unpriced,
  }

  if (previous !== null && sameContribution(previous, last)) {
    return { ...state, last }
  }

  const previousCost = previous?.cost ?? 0
  const previousUnpriced = previous?.unpriced === true ? 1 : 0
  const total = cleanCost(state.total - previousCost + last.cost)
  const unpriced = Math.max(0, state.unpriced - previousUnpriced + (last.unpriced ? 1 : 0))
  const turnBefore = state.byTurn[String(turn)] ?? EMPTY_TURN
  const turnAfter = {
    cost: cleanCost(turnBefore.cost - previousCost + last.cost),
    unpriced: Math.max(0, turnBefore.unpriced - previousUnpriced + (last.unpriced ? 1 : 0)),
  }
  const byTurn = { ...state.byTurn, [String(turn)]: turnAfter }

  return {
    ...state,
    total,
    unpriced,
    byTurn,
    last,
    view: rebuildView(total, unpriced, byTurn),
  }
}

/**
 * Pure projection transition. Unknown events return the same state reference.
 * @param {ReturnType<typeof initialUsagePriceState>} state
 * @param {any} event durable session event
 */
export function applyUsagePrice(state, event) {
  if (!event || typeof event.type !== 'string') return state
  if (state.inheritedCount > 0 && Number.isFinite(event.seq) && event.seq < state.inheritedCount) return state

  if (event.type === 'request/header') {
    const config = event.data?.header?.config
    const provider = typeof config?.provider === 'string' && config.provider.length > 0 ? config.provider : state.provider
    const model = typeof config?.model === 'string' && config.model.length > 0 ? config.model : state.model
    return provider === state.provider && model === state.model ? state : { ...state, provider, model }
  }
  if (event.type === 'step/start') {
    const turn = event.data?.turn ?? 0
    const step = event.data?.step ?? 0
    return { ...state, step: { key: `${turn}:${step}`, at: event.time } }
  }
  if (event.type === 'llm/retry-started') {
    const key = `${event.data?.turn ?? 0}:${event.data?.step ?? 0}`
    const step = state.step?.key === key && Number.isFinite(event.time)
      ? { ...state.step, at: event.time }
      : state.step
    const last = state.last?.key === key ? null : state.last
    return step === state.step && last === state.last ? state : { ...state, step, last }
  }
  if (event.type !== 'assistant/message' && event.type !== 'assistant/attempt') return state

  const usage = usageForEvent(event)
  return usage == null ? state : addSample(state, event, usage)
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** A small Zod-compatible parser; the plugin keeps no external dependencies. */
function schema(validate, label) {
  return {
    parse(value) {
      if (!validate(value)) throw new TypeError(`Invalid ${label}`)
      return value
    },
  }
}

const stateSchema = schema(value => object(value)
  && Number.isSafeInteger(value.inheritedCount) && value.inheritedCount >= 0
  && typeof value.provider === 'string' && typeof value.model === 'string'
  && (value.step === null || (object(value.step) && typeof value.step.key === 'string' && Number.isFinite(value.step.at)))
  && (value.last === null || (object(value.last) && typeof value.last.key === 'string'
    && typeof value.last.fingerprint === 'string' && Number.isFinite(value.last.cost)
    && typeof value.last.unpriced === 'boolean'))
  && Number.isFinite(value.total) && value.total >= 0
  && Number.isSafeInteger(value.unpriced) && value.unpriced >= 0
  && object(value.byTurn) && object(value.view), 'dsh-plugin-cost state')

const viewSchema = schema(value => object(value)
  && Number.isFinite(value.cost) && value.cost >= 0
  && typeof value.complete === 'boolean'
  && object(value.byTurn)
  && Object.values(value.byTurn).every(entry => object(entry)
    && Number.isFinite(entry.cost) && entry.cost >= 0 && typeof entry.complete === 'boolean'),
'dsh-plugin-cost view')

/** Host projection definition consumed by ctx.sessionProjections.register(). */
export const usagePriceProjection = {
  key: 'dshPluginCost',
  stateVersion: 2,
  stateSchema,
  init: (_header, inheritedEventCount) => initialUsagePriceState(inheritedEventCount),
  apply: applyUsagePrice,
  wire: {
    viewSchema,
    view: state => state.view,
    summary: false,
  },
}
