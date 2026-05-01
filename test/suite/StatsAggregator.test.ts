import * as assert from 'assert'
import {
  computeDayStats,
  computeEarnings,
  computeFocusPercentage,
  formatDuration,
  getTodayDateString
} from '../../src/data/StatsAggregator'
import { Session } from '../../src/types'
import { SessionType } from '../../src/utils/enums'

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: Math.random().toString(),
    type: SessionType.FOCUS,
    startedAt: Date.now(),
    endedAt: Date.now() + 25 * 60 * 1000,
    durationTarget: 25 * 60 * 1000,
    durationActual: 25 * 60 * 1000,
    completed: true,
    skipped: false,
    ...overrides
  }
}

suite('StatsAggregator', () => {
  suite('computeDayStats', () => {
    test('empty sessions → all zeros', () => {
      const stats = computeDayStats([], '2026-04-24')
      assert.strictEqual(stats.date, '2026-04-24')
      assert.strictEqual(stats.totalFocusMs, 0)
      assert.strictEqual(stats.totalBreakMs, 0)
      assert.strictEqual(stats.completedSessions, 0)
      assert.strictEqual(stats.skippedBreaks, 0)
      assert.deepStrictEqual(stats.sessions, [])
    })

    test('sums totalFocusMs from all FOCUS sessions regardless of completed', () => {
      const sessions = [
        makeSession({ durationActual: 25 * 60 * 1000, completed: true }),
        makeSession({ durationActual: 20 * 60 * 1000, completed: false })
      ]
      const stats = computeDayStats(sessions, '2026-04-24')
      assert.strictEqual(stats.totalFocusMs, 45 * 60 * 1000)
    })

    test('completedSessions counts only FOCUS sessions where completed === true', () => {
      const sessions = [
        makeSession({ completed: true }),
        makeSession({ completed: false }),
        makeSession({ type: SessionType.SHORT_BREAK, completed: true, skipped: false })
      ]
      const stats = computeDayStats(sessions, '2026-04-24')
      assert.strictEqual(stats.completedSessions, 1)
    })

    test('totalBreakMs sums SHORT_BREAK and LONG_BREAK durationActual', () => {
      const sessions = [
        makeSession({ type: SessionType.SHORT_BREAK, durationActual: 5 * 60 * 1000, completed: false }),
        makeSession({ type: SessionType.LONG_BREAK, durationActual: 15 * 60 * 1000, completed: false })
      ]
      const stats = computeDayStats(sessions, '2026-04-24')
      assert.strictEqual(stats.totalBreakMs, 20 * 60 * 1000)
    })

    test('skippedBreaks counts sessions where skipped === true', () => {
      const sessions = [
        makeSession({ skipped: true }),
        makeSession({ skipped: false }),
        makeSession({ type: SessionType.SHORT_BREAK, skipped: true })
      ]
      const stats = computeDayStats(sessions, '2026-04-24')
      assert.strictEqual(stats.skippedBreaks, 2)
    })

    test('sessions array is passed through unchanged', () => {
      const sessions = [makeSession({ id: 'a' }), makeSession({ id: 'b' })]
      const stats = computeDayStats(sessions, '2026-04-24')
      assert.strictEqual(stats.sessions.length, 2)
      assert.strictEqual(stats.sessions[0].id, 'a')
    })

    test('FLOW sessions count toward totalFocusMs', () => {
      const sessions = [makeSession({ type: SessionType.FLOW, durationActual: 30 * 60 * 1000 })]
      const stats = computeDayStats(sessions, '2026-04-24')
      assert.strictEqual(stats.totalFocusMs, 30 * 60 * 1000)
    })
  })

  suite('computeFocusPercentage', () => {
    test('returns 0 when totalMs is 0 — no divide-by-zero', () => {
      assert.strictEqual(computeFocusPercentage(0, 0), 0)
    })

    test('returns 100 when all time is focus', () => {
      assert.strictEqual(computeFocusPercentage(100, 100), 100)
    })

    test('returns 50 for half focus', () => {
      assert.strictEqual(computeFocusPercentage(50, 100), 50)
    })

    test('rounds to nearest integer', () => {
      const result = computeFocusPercentage(1, 3)
      assert.strictEqual(result, 33)
    })
  })

  suite('formatDuration', () => {
    test('0ms → "0m"', () => {
      assert.strictEqual(formatDuration(0), '0m')
    })

    test('negative ms → "0m"', () => {
      assert.strictEqual(formatDuration(-1000), '0m')
    })

    test('90_000ms (1m 30s) → "1m 30s"', () => {
      assert.strictEqual(formatDuration(90_000), '1m 30s')
    })

    test('1_500_000ms (25m exact) → "25m"', () => {
      assert.strictEqual(formatDuration(1_500_000), '25m')
    })

    test('3_600_000ms (1h exact) → "1h 0m"', () => {
      assert.strictEqual(formatDuration(3_600_000), '1h 0m')
    })

    test('3_720_000ms (1h 2m) → "1h 2m"', () => {
      assert.strictEqual(formatDuration(3_720_000), '1h 2m')
    })

    test('59_000ms (59s) → "59s"', () => {
      assert.strictEqual(formatDuration(59_000), '59s')
    })

    test('60_000ms (1m 0s) → "1m"', () => {
      assert.strictEqual(formatDuration(60_000), '1m')
    })
  })

  suite('computeEarnings', () => {
    test('1 hour at $50/hr → 50', () => {
      assert.strictEqual(computeEarnings(3_600_000, 50), 50)
    })

    test('30 minutes at $40/hr → 20', () => {
      assert.strictEqual(computeEarnings(1_800_000, 40), 20)
    })

    test('0 ms → 0 regardless of rate', () => {
      assert.strictEqual(computeEarnings(0, 100), 0)
    })

    test('zero hourly rate → 0', () => {
      assert.strictEqual(computeEarnings(3_600_000, 0), 0)
    })

    test('negative focusMs → 0', () => {
      assert.strictEqual(computeEarnings(-1000, 50), 0)
    })

    test('negative hourlyRate → 0', () => {
      assert.strictEqual(computeEarnings(3_600_000, -10), 0)
    })

    test('result has at most two decimal places', () => {
      // 1h 1s = 3_601_000ms at $100/hr → 100.027... → rounded to 100.03
      const result = computeEarnings(3_601_000, 100)
      const decimals = (result.toString().split('.')[1] ?? '').length
      assert.ok(decimals <= 2, `Expected ≤ 2 decimal places but got ${decimals} in ${result}`)
    })

    test('fractional earnings round correctly — 10 min at $60/hr → 10', () => {
      // 600_000ms / 3_600_000 * 60 = 10.0
      assert.strictEqual(computeEarnings(600_000, 60), 10)
    })

    test('fractional earnings that need rounding — 1 min at $1/hr → 0.02', () => {
      // 60_000 / 3_600_000 * 1 = 0.01666... → 0.02
      assert.strictEqual(computeEarnings(60_000, 1), 0.02)
    })
  })

  suite('getTodayDateString', () => {
    test('returns string in YYYY-MM-DD format', () => {
      const result = getTodayDateString()
      assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(result), `"${result}" is not in YYYY-MM-DD format`)
    })

    test('matches local date (not UTC)', () => {
      const now = new Date()
      const year = now.getFullYear()
      const month = String(now.getMonth() + 1).padStart(2, '0')
      const day = String(now.getDate()).padStart(2, '0')
      const expected = `${year}-${month}-${day}`
      assert.strictEqual(getTodayDateString(), expected)
    })
  })
})
