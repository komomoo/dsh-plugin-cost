import assert from 'node:assert/strict'
import test from 'node:test'
import {
  costOf, formatYuan, isPeakHour, priceEntryFor, tierFor,
} from '../pricing.js'

const MILLION = {
  inputTokens: 1_000_000,
  outputTokens: 1_000_000,
  cacheReadTokens: 1_000_000,
  cacheWriteTokens: 0,
}

const beijing = (text) => Date.parse(`${text}+08:00`)

test('peak windows use half-open Beijing-hour boundaries', () => {
  const samples = [
    ['2026-12-24T08:59:59', false],
    ['2026-12-24T09:00:00', true],
    ['2026-12-24T11:59:59', true],
    ['2026-12-24T12:00:00', false],
    ['2026-12-24T13:59:59', false],
    ['2026-12-24T14:00:00', true],
    ['2026-12-24T17:59:59', true],
    ['2026-12-24T18:00:00', false],
  ]
  for (const [time, peak] of samples) assert.equal(isPeakHour(beijing(time)), peak, time)
})

test('weekends and Chinese public holidays are off-peak all day', () => {
  assert.equal(isPeakHour(beijing('2026-12-26T10:00:00')), false)
  assert.equal(isPeakHour(beijing('2027-01-01T10:00:00')), false) // New Year's Day, Friday
  assert.equal(isPeakHour(beijing('2027-02-05T10:00:00')), false) // Spring Festival
  assert.equal(isPeakHour(beijing('2027-01-31T10:00:00')), false) // make-up work Sunday
  assert.equal(isPeakHour(beijing('2027-02-01T10:00:00')), true)
})

test('current Flash rates select peak and off-peak tiers', () => {
  const flash = priceEntryFor('deepseek-account', 'deepseek-flash')
  assert.ok(flash)
  assert.equal(costOf(MILLION, flash, beijing('2026-12-24T10:00:00')), 10.04)
  assert.equal(costOf(MILLION, flash, beijing('2026-12-26T10:00:00')), 5.02)
})

test('Flash before 2026-09-10 12:00 Beijing uses the previous rate version', () => {
  const flash = priceEntryFor('deepseek-official', 'deepseek-flash')
  assert.ok(flash)
  assert.equal(costOf(MILLION, flash, beijing('2026-09-10T11:59:59')), 12.1)
  assert.equal(costOf(MILLION, flash, beijing('2026-09-10T12:00:00')), 5.02)
})

test('Pro prices follow the selected tier and legacy boundary', () => {
  const pro = priceEntryFor('deepseek-official', 'deepseek-v4-pro')
  assert.ok(pro)
  assert.equal(costOf(MILLION, pro, beijing('2026-12-24T10:00:00')), 36.3)
  assert.equal(costOf(MILLION, pro, beijing('2026-12-26T10:00:00')), 18.15)
  assert.equal(costOf(MILLION, pro, beijing('2026-08-16T23:00:00')), 9.025)
})

test('price lookup never applies official DeepSeek prices to another provider', () => {
  assert.ok(priceEntryFor('deepseek', 'deepseek-flash'))
  assert.ok(priceEntryFor('llm-deepseek-account', 'deepseek-flash'))
  assert.ok(priceEntryFor('deepseek-modlens', 'deepseek-flash'))
  assert.equal(priceEntryFor('openrouter', 'deepseek-flash'), null)
  assert.equal(priceEntryFor('deepseek-account', 'another-model'), null)
})

test('costOf uses disjoint token buckets, including cache write fallback', () => {
  const flash = priceEntryFor('deepseek-account', 'deepseek-flash')
  const peak = beijing('2026-12-24T10:00:00')
  assert.equal(costOf({ inputTokens: 500_000, cacheWriteTokens: 250_000 }, flash, peak), 1.01)
  assert.equal(costOf({ outputTokens: 250_000, reasoningTokens: 250_000 }, flash, peak), 2)
  assert.equal(costOf({}, flash, peak), 0)
})

test('tierFor routes historical Flash rates through the same peak choice', () => {
  const flash = priceEntryFor('deepseek-account', 'deepseek-flash')
  const oldPeak = tierFor(flash, beijing('2026-09-10T11:59:59'))
  assert.deepEqual(oldPeak, { cacheHit: 0.1, cacheMiss: 3, output: 9 })
  const newOffPeak = tierFor(flash, beijing('2026-09-10T12:00:00'))
  assert.deepEqual(newOffPeak, { cacheHit: 0.02, cacheMiss: 1, output: 4 })
})

test('display keeps exactly two decimals', () => {
  assert.equal(formatYuan(0), '¥0.00')
  assert.equal(formatYuan(0.0143), '¥0.01')
  assert.equal(formatYuan(12.345), '¥12.35')
  assert.equal(formatYuan(Number.NaN), '¥0.00')
})
