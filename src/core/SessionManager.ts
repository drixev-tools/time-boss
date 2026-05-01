import { EventEmitter } from 'events'
import { randomUUID } from 'crypto'
import { TimerEngine } from './TimerEngine'
import { StorageService } from '../data/StorageService'
import { SessionPhase, SessionType, BreakType } from '../utils/enums'
import { Session, UserConfig, DayStats } from '../types'

/** Orchestrates session lifecycle, sequencing, and business rules. */
export class SessionManager extends EventEmitter {
  private currentSession: Session | null = null
  private phase: SessionPhase = SessionPhase.IDLE
  private completedFocusCount: number = 0
  private isFlowMode: boolean = false
  private lastTickAt: number = 0
  // Tracks the type of session that most recently completed, used by extendSession()
  // to restart the timer from BREAK_PROMPT phase when the timer is already IDLE.
  private lastCompletedSessionType: SessionType | null = null
  // Accumulates the total elapsed time across all completed sessions while flow mode
  // is continuously active. Incremented on each flowSessionEnd cycle. Resets to 0
  // when flow mode is turned off or stop() is called. Never resets between auto-continue cycles.
  private flowTotalElapsedMs: number = 0

  // Stored handlers so dispose() can remove exactly these listeners — not all listeners (typescript_patterns.md §9)
  private readonly _onTick = (remainingMs: number): void => this.onTick(remainingMs)
  private readonly _onComplete = (): void => this.onTimerComplete()

  constructor(
    private readonly timer: TimerEngine,
    private readonly storage: StorageService,
    private config: UserConfig
  ) {
    super()
    this.isFlowMode = config.flowModeEnabled
    this.timer.on('tick', this._onTick)
    this.timer.on('complete', this._onComplete)
  }

  // Typed emit overloads for compile-time event shape checking (typescript_patterns.md §1)
  emit(event: 'sessionStart', session: Session): boolean
  emit(event: 'sessionEnd', session: Session): boolean
  emit(event: 'stateChange', phase: SessionPhase): boolean
  emit(event: 'tick', remainingMs: number, phase: SessionPhase): boolean
  emit(event: 'breakPrompt', breakType: BreakType): boolean
  emit(event: 'focusPrompt', breakType: BreakType): boolean
  /**
   * Emitted instead of breakPrompt/focusPrompt when Flow Mode is ON.
   * `sessionType` is the type of session that just completed.
   * `totalElapsedMs` is the **total accumulated** elapsed time across all completed flow
   * cycles since flow mode was last activated. Used by the toast to show the running
   * total (e.g. "Flow focus: 1:15:00 — keep going!"), not just the per-session duration.
   */
  emit(event: 'flowSessionEnd', sessionType: SessionType, totalElapsedMs: number): boolean
  emit(event: string | symbol, ...args: unknown[]): boolean {
    return super.emit(event, ...args)
  }

  /** Start a new FOCUS session. No-op if a session is already active. */
  startFocus(): void {
    if (this.phase !== SessionPhase.IDLE && this.phase !== SessionPhase.BREAK_PROMPT) {
      return
    }
    const durationMs = this.config.focusDuration * 60_000
    const session = this.buildSession(SessionType.FOCUS, durationMs)
    this.currentSession = session
    this.lastTickAt = Date.now()
    this.timer.start(durationMs)
    this.setPhase(SessionPhase.FOCUS)
    this.emit('sessionStart', session)
  }

  /** Start a break session of the given type. */
  startBreak(type: BreakType): void {
    if (this.phase !== SessionPhase.IDLE && this.phase !== SessionPhase.BREAK_PROMPT) {
      return
    }
    const durationMs =
      type === BreakType.LONG_BREAK
        ? this.config.longBreakDuration * 60_000
        : this.config.shortBreakDuration * 60_000

    const sessionType =
      type === BreakType.LONG_BREAK ? SessionType.LONG_BREAK : SessionType.SHORT_BREAK

    const session = this.buildSession(sessionType, durationMs)
    this.currentSession = session
    this.lastTickAt = Date.now()
    this.timer.start(durationMs)

    const nextPhase =
      type === BreakType.LONG_BREAK ? SessionPhase.LONG_BREAK : SessionPhase.SHORT_BREAK
    this.setPhase(nextPhase)
    this.emit('sessionStart', session)
  }

  /** Pause the active session. No-op if not running. */
  pause(): void {
    if (this.phase !== SessionPhase.FOCUS && this.phase !== SessionPhase.SHORT_BREAK && this.phase !== SessionPhase.LONG_BREAK) {
      return
    }
    this.timer.pause()
    this.setPhase(SessionPhase.PAUSED)
  }

  /** Resume from a paused session. No-op if not paused. */
  resume(): void {
    if (this.phase !== SessionPhase.PAUSED) {
      return
    }
    this.lastTickAt = Date.now()
    this.timer.resume()

    const resumePhase = this.currentSession
      ? this.sessionTypeToPhase(this.currentSession.type)
      : SessionPhase.FOCUS
    this.setPhase(resumePhase)
  }

  /** Stop the current session immediately without completing it. */
  stop(): void {
    if (this.phase === SessionPhase.IDLE) {
      return
    }
    this.timer.stop()
    this.finalizeSession(false)
    // Reset flow accumulator — stopping ends the continuous flow run
    this.flowTotalElapsedMs = 0
    this.setPhase(SessionPhase.IDLE)
  }

  /**
   * Extend the current session by the given number of minutes.
   *
   * When called while a session is actively running or paused, this simply adds time
   * to the live timer (no restart needed).
   *
   * When called from BREAK_PROMPT phase the timer is already IDLE (it reached 0 and
   * was reset). In this case a new session of the same type is started so the status
   * bar resumes counting and the session record is saved correctly.
   */
  extendSession(minutes: number): void {
    if (this.phase === SessionPhase.BREAK_PROMPT && this.lastCompletedSessionType !== null) {
      // Timer is IDLE after completion — restart it for the same session type
      const durationMs = minutes * 60_000
      const session = this.buildSession(this.lastCompletedSessionType, durationMs)
      this.currentSession = session
      this.lastTickAt = Date.now()
      this.timer.start(durationMs)
      const resumePhase = this.sessionTypeToPhase(this.lastCompletedSessionType)
      this.setPhase(resumePhase)
      this.emit('sessionStart', session)
      return
    }
    this.timer.extend(minutes * 60_000)
  }

  /** Skip the current break — returns to IDLE without saving. */
  skipBreak(): void {
    if (this.phase !== SessionPhase.SHORT_BREAK && this.phase !== SessionPhase.LONG_BREAK && this.phase !== SessionPhase.BREAK_PROMPT) {
      return
    }
    if (this.currentSession) {
      this.currentSession.skipped = true
    }
    this.timer.stop()
    this.finalizeSession(false)
    this.setPhase(SessionPhase.IDLE)
  }

  /** Return the current active session, or null if idle. */
  getCurrentSession(): Session | null {
    return this.currentSession
  }

  /** Return the current session phase. */
  getPhase(): SessionPhase {
    return this.phase
  }

  /** Return the 0-based index of the current focus session within the cycle. */
  getSessionIndex(): number {
    return this.completedFocusCount % this.config.sessionsBeforeLongBreak
  }

  /** Return the current user configuration. */
  getConfig(): UserConfig {
    return { ...this.config }
  }

  /** Return the current Flow Mode flag. */
  getIsFlowMode(): boolean {
    return this.isFlowMode
  }

  /**
   * Return the total accumulated elapsed time (ms) across all completed flow mode sessions
   * since flow mode was last activated. This value is 0 when flow mode is inactive.
   * It is used by the sidebar to display an ever-growing counter across cycles.
   */
  getFlowTotalElapsedMs(): number {
    return this.flowTotalElapsedMs
  }

  /** Return aggregated stats for today. */
  getTodayStats(): DayStats {
    const today = this.getLocalDateString(Date.now())
    const sessions = this.storage.getSessionsByDate(today)
    return this.computeDayStats(sessions, today)
  }

  /**
   * Update the in-memory configuration for future sessions.
   * Does NOT write to storage — callers that need persistence must call storage.saveConfig() separately.
   * Does NOT interrupt the currently running session.
   */
  updateConfig(partial: Partial<UserConfig>): void {
    this.config = { ...this.config, ...partial }
    if (typeof partial.flowModeEnabled === 'boolean') {
      this.isFlowMode = partial.flowModeEnabled
    }
  }

  /**
   * Toggle Flow Mode on or off, persist the flag to VS Code settings, and emit stateChange.
   * Flow Mode suppresses break prompts so sessions loop silently.
   */
  toggleFlowMode(): void {
    this.isFlowMode = !this.isFlowMode
    this.config = { ...this.config, flowModeEnabled: this.isFlowMode }
    // When turning flow mode OFF, reset the accumulated counter — the flow run has ended.
    if (!this.isFlowMode) {
      this.flowTotalElapsedMs = 0
    }
    // Write only the changed key to VS Code settings so the Settings UI reflects the toggle
    this.storage.saveConfig({ flowModeEnabled: this.isFlowMode }).catch(() => { /* fire-and-forget */ })
    // Emit the display phase so UI consumers (status bar, sidebar) reflect the new flow state
    this.emit('stateChange', this.getDisplayPhase())
  }

  /**
   * Delete today's sessions from storage, then emit stateChange so the
   * sidebar panel refreshes its stats display immediately.
   */
  resetToday(): void {
    this.storage.resetToday()
      .then(() => { this.emit('stateChange', this.getDisplayPhase()) })
      .catch(() => { /* errors logged inside StorageService */ })
  }

  /**
   * Delete all session history from storage, then emit stateChange so the
   * sidebar panel refreshes its stats display immediately.
   */
  resetAll(): void {
    this.storage.resetAll()
      .then(() => { this.emit('stateChange', this.getDisplayPhase()) })
      .catch(() => { /* errors logged inside StorageService */ })
  }

  /** Disconnect timer listeners and dispose resources. */
  dispose(): void {
    this.timer.off('tick', this._onTick)
    this.timer.off('complete', this._onComplete)
  }

  private onTick(remainingMs: number): void {
    const now = Date.now()
    const elapsed = now - this.lastTickAt
    this.lastTickAt = now

    if (this.currentSession && this.phase !== SessionPhase.PAUSED) {
      this.currentSession.durationActual += elapsed
    }

    this.emit('tick', remainingMs, this.getDisplayPhase())
  }

  private onTimerComplete(): void {
    // Capture session type and elapsed durations before finalizeSession nulls currentSession.
    // durationActual accumulates real elapsed time excluding pauses.
    const completedType = this.currentSession?.type ?? null
    const completedElapsedMs = this.currentSession?.durationActual ?? 0
    // Store for extendSession() — needed when the user extends from BREAK_PROMPT
    // phase where the timer is already IDLE and must be restarted.
    this.lastCompletedSessionType = completedType
    this.finalizeSession(true)

    const isBreakSession =
      completedType === SessionType.SHORT_BREAK ||
      completedType === SessionType.LONG_BREAK

    // When Flow Mode is ON, action-based prompt events are always suppressed.
    // The next FOCUS session starts immediately (auto-continue) so the timer
    // runs continuously. A soft no-button toast is emitted via 'flowSessionEnd'
    // after the new session has started so listeners observe the live FOCUS phase.
    // blockEditor is forced false per FR-14 — it cannot override this path.
    if (this.isFlowMode) {
      // Accumulate the completed session's actual elapsed time into the running total.
      // This total is what the sidebar displays and what the toast message shows — it
      // reflects the full continuous focus time since flow mode was last activated.
      this.flowTotalElapsedMs += completedElapsedMs

      // Transition through IDLE so startFocus() guard passes, then immediately
      // start the next focus cycle. The IDLE→FOCUS transition is synchronous so
      // the status bar never visually settles on IDLE between sessions.
      this.phase = SessionPhase.IDLE
      this.startFocus()
      // Emit the toast notification after the new session is already running so
      // that listeners observe the correct FOCUS / FLOW phase and a live timer.
      // Pass flowTotalElapsedMs (the running total) so the toast shows the accumulated
      // time across all cycles, not just the per-session duration.
      this.emit('flowSessionEnd', completedType ?? SessionType.FOCUS, this.flowTotalElapsedMs)
      return
    }

    if (isBreakSession) {
      this.setPhase(SessionPhase.BREAK_PROMPT)
      // Pass the completed break type so the handler can use the correct extend duration
      const completedBreakType =
        completedType === SessionType.LONG_BREAK ? BreakType.LONG_BREAK : BreakType.SHORT_BREAK
      this.emit('focusPrompt', completedBreakType)
      return
    }

    this.setPhase(SessionPhase.BREAK_PROMPT)
    const breakType = this.computeNextBreakType()
    this.emit('breakPrompt', breakType)
  }

  private finalizeSession(completed: boolean): void {
    if (!this.currentSession) {
      return
    }
    const session = this.currentSession
    session.endedAt = Date.now()
    session.completed = completed

    if (completed && session.type === SessionType.FOCUS) {
      this.completedFocusCount++
    }

    this.storage.saveSession(session)
    this.emit('sessionEnd', session)
    this.currentSession = null
  }

  private computeNextBreakType(): BreakType {
    return this.completedFocusCount % this.config.sessionsBeforeLongBreak === 0
      ? BreakType.LONG_BREAK
      : BreakType.SHORT_BREAK
  }

  private buildSession(type: SessionType, durationMs: number): Session {
    return {
      id: randomUUID(),
      type,
      startedAt: Date.now(),
      endedAt: null,
      durationTarget: durationMs,
      durationActual: 0,
      completed: false,
      skipped: false
    }
  }

  private setPhase(phase: SessionPhase): void {
    this.phase = phase
    this.emit('stateChange', this.getDisplayPhase())
  }

  /**
   * Return the display phase for UI consumers.
   * When flow mode is active and the internal phase is FOCUS,
   * returns FLOW so the status bar and sidebar show the "flowing" state.
   */
  private getDisplayPhase(): SessionPhase {
    if (this.isFlowMode && this.phase === SessionPhase.FOCUS) {
      return SessionPhase.FLOW
    }
    return this.phase
  }

  private sessionTypeToPhase(type: SessionType): SessionPhase {
    switch (type) {
      case SessionType.FOCUS: return SessionPhase.FOCUS
      case SessionType.SHORT_BREAK: return SessionPhase.SHORT_BREAK
      case SessionType.LONG_BREAK: return SessionPhase.LONG_BREAK
      case SessionType.FLOW: return SessionPhase.FLOW
    }
  }

  private getLocalDateString(timestampMs: number): string {
    const date = new Date(timestampMs)
    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
  }

  private computeDayStats(sessions: Session[], date: string): DayStats {
    const focusSessions = sessions.filter(s => s.type === SessionType.FOCUS)
    const breakSessions = sessions.filter(
      s => s.type === SessionType.SHORT_BREAK || s.type === SessionType.LONG_BREAK
    )
    return {
      date,
      sessions,
      totalFocusMs: focusSessions.reduce((acc, s) => acc + s.durationActual, 0),
      totalBreakMs: breakSessions.reduce((acc, s) => acc + s.durationActual, 0),
      completedSessions: focusSessions.filter(s => s.completed).length,
      skippedBreaks: sessions.filter(s => s.skipped).length
    }
  }
}
