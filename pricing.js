/**
 * DeepSeek official CNY pricing for token usage.
 *
 * The tier selection, historical-rate lookup and token-bucket formula are
 * adapted from dsh-cost-meter (MIT, Copyright (c) 2026 dsh-cost-meter
 * contributors): lib/pricing.js, functions priceAt / isPeakHour / tierFor /
 * costOf. This file keeps only the DeepSeek CNY data and peak rules needed by
 * this plugin; see THIRD_PARTY_NOTICES.md.
 */

/** Peak windows are half-open UTC hours: [start, end). */
export const PEAK_WINDOWS = Object.freeze([
  Object.freeze({ start: 1, end: 4 }),
  Object.freeze({ start: 6, end: 10 }),
])

/** Chinese public holidays that fall after peak pricing took effect. */
export const PEAK_HOLIDAYS = Object.freeze([
  '2026-09-25', '2026-09-26', '2026-09-27',
  '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04',
  '2026-10-05', '2026-10-06', '2026-10-07',
  // State Council 2027 holiday schedule (国办发明电〔2026〕10号).
  '2027-01-01', '2027-01-02', '2027-01-03',
  '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09',
  '2027-02-10', '2027-02-11', '2027-02-12', '2027-02-13',
  '2027-04-03', '2027-04-04', '2027-04-05',
  '2027-05-01', '2027-05-02', '2027-05-03', '2027-05-04', '2027-05-05',
  '2027-06-09', '2027-09-15',
  '2027-10-01', '2027-10-02', '2027-10-03', '2027-10-04',
  '2027-10-05', '2027-10-06', '2027-10-07',
])

/** Weekends became all-day off-peak at 00:00 Beijing time on 2026-08-23. */
const WEEKEND_OFFPEAK_EFFECTIVE_AT = Date.parse('2026-08-22T16:00:00Z')

/** Peak pricing began at 00:00 Beijing time on 2026-08-17. */
const LEGACY_BASE_BOUNDARY = Date.parse('2026-08-16T16:00:00Z')

/** Daily boundaries in UTC; the date keys below use Beijing calendar days. */
const DAY_MS = 86_400_000
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000

function beijingDayIndex(atMs) {
  return Math.floor((atMs + BEIJING_OFFSET_MS) / DAY_MS)
}

/** The all-day off-peak zone for a Beijing weekend, or null on a weekday. */
function weekendZoneAt(atMs) {
  if (!Number.isFinite(atMs) || atMs < WEEKEND_OFFPEAK_EFFECTIVE_AT) return null
  const day = beijingDayIndex(atMs)
  const weekday = (day + 4) % 7 // 1970-01-01 was a Thursday.
  if (weekday !== 6 && weekday !== 0) return null
  return true
}

/** The all-day off-peak zone for a configured Beijing-date holiday. */
function holidayZoneAt(atMs, holidays) {
  if (!Number.isFinite(atMs) || atMs < WEEKEND_OFFPEAK_EFFECTIVE_AT || !Array.isArray(holidays)) return null
  const day = beijingDayIndex(atMs)
  const date = new Date(day * DAY_MS).toISOString().slice(0, 10)
  return holidays.includes(date) ? true : null
}

/**
 * Whether a request started in a peak-price period.
 *
 * Weekends and configured Chinese public holidays are off-peak all day, even
 * when a weekend is a make-up working day. Peak windows use UTC hours 1–4
 * and 6–10, i.e. 09:00–12:00 and 14:00–18:00 in Beijing.
 */
export function isPeakHour(atMs, holidays = PEAK_HOLIDAYS) {
  if (!Array.isArray(PEAK_WINDOWS) || PEAK_WINDOWS.length === 0) return false
  if (holidayZoneAt(atMs, holidays) !== null || weekendZoneAt(atMs) !== null) return false
  if (!Number.isFinite(atMs)) return false
  const hour = new Date(atMs).getUTCHours()
  return PEAK_WINDOWS.some(({ start, end }) => hour >= start && hour < end)
}

const BEFORE_FLASH_REPRICING = Object.freeze({
  before: '2026-09-10T04:00:00Z',
  cacheHit: 0.05,
  cacheMiss: 1.5,
  output: 4.5,
  offPeak: Object.freeze({ cacheHit: 0.05, cacheMiss: 1.5, output: 4.5 }),
  peak: Object.freeze({ cacheHit: 0.1, cacheMiss: 3, output: 9 }),
})

const FLASH_PRICE = Object.freeze({
  cacheHit: 0.02,
  cacheMiss: 1,
  output: 4,
  offPeak: Object.freeze({ cacheHit: 0.02, cacheMiss: 1, output: 4 }),
  peak: Object.freeze({ cacheHit: 0.04, cacheMiss: 2, output: 8 }),
  rateHistory: Object.freeze([BEFORE_FLASH_REPRICING]),
})

const FLASH_LEGACY_PRICE = Object.freeze({
  ...FLASH_PRICE,
  legacyBase: Object.freeze({ cacheHit: 0.02, cacheMiss: 1, output: 2 }),
})

const PRO_PRICE = Object.freeze({
  cacheHit: 0.15,
  cacheMiss: 4.5,
  output: 13.5,
  offPeak: Object.freeze({ cacheHit: 0.15, cacheMiss: 4.5, output: 13.5 }),
  peak: Object.freeze({ cacheHit: 0.3, cacheMiss: 9, output: 27 }),
  legacyBase: Object.freeze({ cacheHit: 0.025, cacheMiss: 3, output: 6 }),
})

const PRICES = Object.freeze({
  'deepseek-flash': FLASH_PRICE,
  'deepseek-v4.1-flash': FLASH_PRICE,
  'deepseek-v4-flash': FLASH_LEGACY_PRICE,
  'deepseek-v4-flash-vision-exp': FLASH_PRICE,
  'deepseek-v4-pro': PRO_PRICE,
})

const OFFICIAL_PROVIDERS = new Set(['', 'deepseek', 'deepseek-official', 'deepseek-account'])

function normalizeProvider(provider) {
  let value = typeof provider === 'string' ? provider.trim().toLowerCase() : ''
  if (value.startsWith('llm-')) value = value.slice(4)
  if (value === 'deepseek-modlens') value = 'deepseek-official'
  return value
}

/**
 * Resolve the official CNY price record for one route.
 *
 * Other providers are deliberately left unpriced: a model id alone does not
 * make a reseller's price equal to DeepSeek's official API price.
 */
export function priceEntryFor(provider, model) {
  if (!OFFICIAL_PROVIDERS.has(normalizeProvider(provider))) return null
  const id = typeof model === 'string' ? model.trim().toLowerCase() : ''
  return PRICES[id] ?? null
}

/** Pick the rate version in effect at an instant. */
export function priceAt(entry, atMs) {
  if (!entry || !Number.isFinite(atMs) || !Array.isArray(entry.rateHistory)) return entry
  let chosen = null
  let boundary = Infinity
  for (const period of entry.rateHistory) {
    const until = Date.parse(period.before)
    if (atMs < until && until < boundary) {
      chosen = period
      boundary = until
    }
  }
  if (chosen === null) return entry
  const { before: _before, ...rates } = chosen
  return { ...entry, ...rates }
}

/**
 * Choose the peak, off-peak or pre-peak-base tier for a request start time.
 * The request's `step/start` timestamp is the billing instant, not completion.
 */
export function tierFor(entry, atMs) {
  const base = priceAt(entry, atMs) ?? { cacheHit: 0, cacheMiss: 0, output: 0 }
  if (Number.isFinite(atMs) && atMs < LEGACY_BASE_BOUNDARY) return base.legacyBase ?? base
  return isPeakHour(atMs) ? (base.peak ?? base) : (base.offPeak ?? base)
}

/**
 * Price one successful or failed provider-reported model attempt.
 * Token buckets are disjoint. cacheWrite falls back to cacheHit when no
 * separate write price exists, matching the reference implementation.
 */
export function costOf(tokens, entry, atMs) {
  const tier = tierFor(entry, atMs)
  const amount = value => {
    const n = Number(value)
    return Number.isFinite(n) && n > 0 ? n : 0
  }
  const input = amount(tokens?.inputTokens)
  const output = amount(tokens?.outputTokens)
  const cacheRead = amount(tokens?.cacheReadTokens)
  const cacheWrite = amount(tokens?.cacheWriteTokens)
  const reasoning = amount(tokens?.reasoningTokens)
  const reasoningPrice = typeof tier.reasoning === 'number' ? tier.reasoning : 0
  const cost = (input * tier.cacheMiss
    + output * tier.output
    + cacheRead * tier.cacheHit
    + cacheWrite * (tier.cacheWrite ?? tier.cacheHit)
    + reasoning * reasoningPrice) / 1_000_000
  return Number.isFinite(cost) && cost > 0 ? cost : 0
}

/** Display the exact requested format: ¥x.xx. */
export function formatYuan(cost) {
  const value = Number.isFinite(cost) && cost > 0 ? cost : 0
  return `¥${value.toFixed(2)}`
}
