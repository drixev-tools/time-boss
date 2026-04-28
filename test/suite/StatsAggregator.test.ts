import * as assert from 'assert'
import {
  computeDayStats,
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
