import { Session, DayStats } from '../types'
import { SessionType } from '../utils/enums'
import { StorageService } from './StorageService'

/** Compute aggregated stats for a single calendar day from a raw session array. */
export function computeDayStats(sessions: Session[], date: string): DayStats {
  const focusSessions = sessions.filter(
    s => s.type === SessionType.FOCUS || s.type === SessionType.FLOW
  )
  const breakSessions = sessions.filter(
    s => s.type === SessionType.SHORT_BREAK || s.type === SessionType.LONG_BREAK
  )

  const totalFocusMs = focusSessions.reduce((acc, s) => acc + s.durationActual, 0)
  const totalBreakMs = breakSessions.reduce((acc, s) => acc + s.durationActual, 0)
  const completedSessions = focusSessions.filter(s => s.completed).length
  const skippedBreaks = sessions.filter(s => s.skipped).length

  return {
    date,
    sessions,
    totalFocusMs,
    totalBreakMs,
    completedSessions,
    skippedBreaks
  }
}

/** Compute stats for the last 7 days using StorageService. */
export function computeWeekStats(storage: StorageService): DayStats[] {
  return storage.getWeekStats()
}

/**
 * Compute focus percentage as an integer 0–100.
 * Returns 0 when totalMs is 0 (no divide-by-zero).
 */
export function computeFocusPercentage(focusMs: number, totalMs: number): number {
  if (totalMs === 0) {
    return 0
  }
  return Math.round((focusMs / totalMs) * 100)
}

/**
 * Format a millisecond duration into a human-readable string.
 * Examples: 0 → "0m", 90_000 → "1m 30s", 3_720_000 → "1h 2m"
 */
export function formatDuration(ms: number): string {
  if (ms <= 0) {
    return '0m'
  }

  const totalSeconds = Math.floor(ms / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60

  if (hours > 0) {
    return `${hours}h ${minutes}m`
  }
  if (minutes > 0 && seconds === 0) {
    return `${minutes}m`
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`
  }
  return `${seconds}s`
}

/**
 * Compute earnings from focus time and an hourly rate.
 * Returns the result rounded to two decimal places.
 * Returns 0 if either argument is zero or negative.
 *
 * @param focusMs - Total focus time in milliseconds.
 * @param hourlyRate - The user's hourly rate (must be > 0).
 * @returns Earnings rounded to two decimal places.
 */
export function computeEarnings(focusMs: number, hourlyRate: number): number {
  if (focusMs <= 0 || hourlyRate <= 0) {
    return 0
  }
  const earnings = (focusMs / 3_600_000) * hourlyRate
  return Math.round(earnings * 100) / 100
}

/** Return today's local date as "YYYY-MM-DD". Never uses UTC. */
export function getTodayDateString(): string {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}
