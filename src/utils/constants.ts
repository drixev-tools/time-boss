import { UserConfig } from '../types'

/** Default user configuration values. */
export const DEFAULT_CONFIG: UserConfig = {
  focusDuration: 25,
  shortBreakDuration: 5,
  longBreakDuration: 15,
  sessionsBeforeLongBreak: 4,
  idleThreshold: 120,
  activityDetectionEnabled: true,
  autoStartBreaks: false,
  autoStartFocus: false,
  flowModeEnabled: false,
  showInStatusBar: true,
  blockEditor: false,
  salaryCalculatorEnabled: false,
  hourlyRate: 0,
  currencySymbol: '$',
}

/** globalState key prefix for session storage. */
export const SESSION_KEY_PREFIX = 'TimeBoss:sessions:'

/** Number of days to retain session history before pruning. */
export const HISTORY_RETENTION_DAYS = 90

/** Timer tick interval in milliseconds. */
export const TIMER_TICK_INTERVAL_MS = 1000

/** Idle detection poll interval in milliseconds. */
export const IDLE_POLL_INTERVAL_MS = 10_000

/** Extension output channel name. */
export const OUTPUT_CHANNEL_NAME = 'TimeBoss'

/** VS Code command IDs. */
export const COMMAND_START = 'TimeBoss.start'
export const COMMAND_PAUSE = 'TimeBoss.pause'
export const COMMAND_SKIP = 'TimeBoss.skip'
export const COMMAND_STOP = 'TimeBoss.stop'
export const COMMAND_OPEN_PANEL = 'TimeBoss.openPanel'
export const COMMAND_TOGGLE_FLOW_MODE = 'TimeBoss.toggleFlowMode'
export const COMMAND_RESET_TODAY = 'TimeBoss.resetToday'
export const COMMAND_RESET_ALL = 'TimeBoss.resetAll'
export const COMMAND_TOGGLE_SALARY_CALCULATOR = 'TimeBoss.toggleSalaryCalculator'
