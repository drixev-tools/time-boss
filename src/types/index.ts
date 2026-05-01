import { SessionPhase, SessionType } from '../utils/enums'

// Re-export enums so consumers can import everything from 'types'
export { TimerState, SessionPhase, SessionType, BreakType } from '../utils/enums'

// ─── Domain Interfaces ────────────────────────────────────────────────────────

/**
 * A single focus or break session record.
 */
export interface Session {
  /** Unique identifier — crypto.randomUUID() */
  id: string
  /** The type of session: focus, short break, long break, or flow. */
  type: SessionType
  /** Unix timestamp (ms) when the session started. */
  startedAt: number
  /** Unix timestamp (ms) when the session ended, or null if still running. */
  endedAt: number | null
  /** Intended duration in milliseconds. */
  durationTarget: number
  /** Actual time spent (excluding idle pauses) in milliseconds. */
  durationActual: number
  /** Whether the session ran to completion. */
  completed: boolean
  /** Whether the session was skipped by the user. */
  skipped: boolean
}

/**
 * Aggregated statistics for a single calendar day.
 */
export interface DayStats {
  /** Date string in "YYYY-MM-DD" format (local time). */
  date: string
  /** All sessions recorded on this day. */
  sessions: Session[]
  /** Total milliseconds spent in focus sessions (including incomplete). */
  totalFocusMs: number
  /** Total milliseconds spent in break sessions (including incomplete). */
  totalBreakMs: number
  /** Count of fully completed focus sessions. */
  completedSessions: number
  /** Count of break sessions that were skipped. */
  skippedBreaks: number
}

/**
 * Persistent user configuration, stored via StorageService.
 */
export interface UserConfig {
  /** Focus session duration in minutes (5–120). Default: 25. */
  focusDuration: number
  /** Short break duration in minutes (1–30). Default: 5. */
  shortBreakDuration: number
  /** Long break duration in minutes (5–60). Default: 15. */
  longBreakDuration: number
  /** Number of focus sessions before a long break (2–8). Default: 4. */
  sessionsBeforeLongBreak: number
  /** Seconds of inactivity before auto-pause (30–600). Default: 120. */
  idleThreshold: number
  /** Whether activity detection is enabled. Default: true. */
  activityDetectionEnabled: boolean
  /** Whether breaks auto-start after focus. Default: false. */
  autoStartBreaks: boolean
  /** Whether focus auto-starts after a break. Default: false. */
  autoStartFocus: boolean
  /** Whether Flow Mode is active (no break prompts). Default: false. */
  flowModeEnabled: boolean
  /** Whether the status bar countdown is visible. Default: true. */
  showInStatusBar: boolean
  /** Whether to block the editor with a modal dialog when a break prompt fires. Default: false. */
  blockEditor: boolean
  /** Whether the salary calculator feature is enabled. Default: false. */
  salaryCalculatorEnabled: boolean
  /** User's hourly rate for earnings calculation (≥ 0). Default: 0. */
  hourlyRate: number
  /** Currency symbol displayed alongside earnings. Default: "$". */
  currencySymbol: string
}

// ─── Notification Action Types ────────────────────────────────────────────────

/**
 * The action chosen by the user (or inferred from dismissal) in the break prompt notification.
 * 'SKIP' is also returned when the user dismisses the notification without clicking a button.
 */
export type BreakAction = 'TAKE_BREAK' | 'EXTEND' | 'SKIP'

/**
 * The action chosen by the user in the focus prompt notification (shown after a break ends).
 * 'SKIP' and 'DISMISS' both return to IDLE — dismissal (Escape/timeout) maps to 'SKIP'.
 */
export type FocusAction = 'START_FOCUS' | 'EXTEND' | 'SKIP'

// ─── Webview Message Types (discriminated unions) ─────────────────────────────

/**
 * Messages sent from the webview panel to the extension host.
 */
export type WebviewMessage =
  | { type: 'ready' }
  | { type: 'start' }
  | { type: 'pause' }
  | { type: 'stop' }
  | { type: 'skip' }
  | { type: 'toggleFlowMode' }
  | { type: 'updateConfig'; payload: Partial<UserConfig> }

/**
 * Messages sent from the extension host to the webview panel.
 */
export type ExtensionMessage =
  | { type: 'stateUpdate'; payload: StateUpdatePayload }
  | { type: 'configUpdate'; payload: UserConfig }

/**
 * Full state snapshot sent to the webview on every tick or state change.
 */
export interface StateUpdatePayload {
  /** Current high-level session phase. */
  phase: SessionPhase
  /** Milliseconds remaining in the current session. */
  remainingMs: number
  /**
   * Milliseconds elapsed in the current session (durationTarget − remainingMs).
   * Used as the per-session elapsed contribution in Flow Mode display.
   */
  elapsedMs: number
  /**
   * Total accumulated elapsed time (ms) across all completed flow mode sessions since
   * flow mode was last activated. Combined with `elapsedMs` in the webview to produce
   * the continuously-incrementing cross-cycle counter shown in Flow Mode.
   * Always 0 when Flow Mode is inactive.
   */
  flowTotalElapsedMs: number
  /** Progress ratio from 0.0 (start) to 1.0 (complete). */
  progressRatio: number
  /** Index of the current focus session (0-based) within the cycle. */
  sessionIndex: number
  /** Total focus sessions per cycle before long break. */
  totalSessions: number
  /** Whether Flow Mode is currently active. */
  isFlowMode: boolean
  /** Aggregated stats for today. */
  todayStats: DayStats
  /** Aggregated stats for the last 7 days (index 0 = today). */
  weekStats: DayStats[]
  /** Current user configuration. */
  config: UserConfig
  /**
   * Total accumulated focus milliseconds for all sessions in the current calendar month.
   * Used by the salary calculator to compute monthly earnings.
   */
  monthlyFocusMs: number
}
