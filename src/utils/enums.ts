/** Internal state of the countdown engine. */
export enum TimerState {
  IDLE = 'IDLE',
  RUNNING = 'RUNNING',
  PAUSED = 'PAUSED'
}

/** High-level phase the user is in. */
export enum SessionPhase {
  IDLE = 'IDLE',
  FOCUS = 'FOCUS',
  SHORT_BREAK = 'SHORT_BREAK',
  LONG_BREAK = 'LONG_BREAK',
  FLOW = 'FLOW',
  PAUSED = 'PAUSED',
  BREAK_PROMPT = 'BREAK_PROMPT'
}

/** The type of a completed or in-progress session record. */
export enum SessionType {
  FOCUS = 'FOCUS',
  SHORT_BREAK = 'SHORT_BREAK',
  LONG_BREAK = 'LONG_BREAK',
  FLOW = 'FLOW'
}

/** The type of break to schedule after a focus session. */
export enum BreakType {
  SHORT_BREAK = 'SHORT_BREAK',
  LONG_BREAK = 'LONG_BREAK'
}
