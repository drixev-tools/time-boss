import { EventEmitter } from 'events'
import { TimerState } from '../utils/enums'
import { TIMER_TICK_INTERVAL_MS } from '../utils/constants'

/** Countdown state machine with drift-corrected ticks. No VS Code dependency. */
export class TimerEngine extends EventEmitter {
  private state: TimerState = TimerState.IDLE
  private remainingMs: number = 0
  private targetMs: number = 0
  private lastTickAt: number = 0
  private intervalHandle: NodeJS.Timeout | null = null

  /** Start a new countdown for the given duration. No-op if already running. */
  start(durationMs: number): void {
    if (this.state !== TimerState.IDLE) {
      return
    }
    this.targetMs = durationMs
    this.remainingMs = durationMs
    this.setState(TimerState.RUNNING)
    this.startInterval()
  }

  /** Pause the running timer. No-op if not running. */
  pause(): void {
    if (this.state !== TimerState.RUNNING) {
      return
    }
    this.clearTimerInterval()
    this.setState(TimerState.PAUSED)
  }

  /** Resume from a paused state. No-op if not paused. */
  resume(): void {
    if (this.state !== TimerState.PAUSED) {
      return
    }
    this.setState(TimerState.RUNNING)
    this.startInterval()
  }

  /** Stop and reset the timer to IDLE. Works from any state. */
  stop(): void {
    this.clearTimerInterval()
    this.remainingMs = 0
    this.targetMs = 0
    this.setState(TimerState.IDLE)
  }

  /**
   * Add time to the current session without restarting the interval.
   * Works in both RUNNING and PAUSED states.
   */
  extend(additionalMs: number): void {
    if (this.state === TimerState.IDLE) {
      return
    }
    this.remainingMs += additionalMs
    this.targetMs += additionalMs
  }

  /** Return the current timer state. */
  getState(): TimerState {
    return this.state
  }

  /** Return the remaining time in milliseconds. */
  getRemainingMs(): number {
    return this.remainingMs
  }

  /**
   * Return progress ratio from 0.0 (session start) to 1.0 (session complete).
   * Returns 0 when IDLE.
   */
  getProgressRatio(): number {
    if (this.targetMs === 0) {
      return 0
    }
    return Math.min(1, (this.targetMs - this.remainingMs) / this.targetMs)
  }

  /**
   * Schedule a recurring callback at the given interval.
   * This is the only place outside of the internal tick loop where
   * `setInterval` is created — keeping all scheduling primitives inside TimerEngine.
   * Returns a handle whose `dispose()` clears the interval.
   */
  scheduleInterval(callback: () => void, intervalMs: number): { dispose(): void } {
    const handle = setInterval(callback, intervalMs)
    return {
      dispose(): void {
        clearInterval(handle)
      }
    }
  }

  /** Stop the interval — no lingering callbacks after disposal. */
  dispose(): void {
    this.clearTimerInterval()
  }

  private tick(): void {
    const now = Date.now()
    const elapsed = now - this.lastTickAt
    this.lastTickAt = now

    this.remainingMs = Math.max(0, this.remainingMs - elapsed)
    this.emit('tick', this.remainingMs)

    if (this.remainingMs === 0) {
      this.clearTimerInterval()
      this.setState(TimerState.IDLE)
      this.emit('complete')
    }
  }

  private setState(s: TimerState): void {
    this.state = s
  }

  private startInterval(): void {
    this.lastTickAt = Date.now()
    this.intervalHandle = setInterval(() => this.tick(), TIMER_TICK_INTERVAL_MS)
  }

  private clearTimerInterval(): void {
    if (this.intervalHandle !== null) {
      clearInterval(this.intervalHandle)
      this.intervalHandle = null
    }
  }
}
