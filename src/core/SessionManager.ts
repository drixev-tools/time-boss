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
    this.setPhase(SessionPhase.IDLE)
  }

  /** Extend the current session by the given number of minutes. */
  extendSession(minutes: number): void {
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
    // Capture session type before finalizeSession nulls currentSession
    const completedType = this.currentSession?.type ?? null
    this.finalizeSession(true)

    const isBreakSession =
      completedType === SessionType.SHORT_BREAK ||
      completedType === SessionType.LONG_BREAK

    // Flow mode suppresses prompt events only when blockEditor is NOT enabled.
    // When blockEditor is true the user explicitly opted in to modal interruptions,
    // so prompts are emitted even during flow mode — extension.ts will show modal dialogs.
    const suppressForFlowMode = this.isFlowMode && !this.config.blockEditor

    if (isBreakSession) {
      // Break just ended — prompt to start next focus session
      if (suppressForFlowMode) {
        this.setPhase(SessionPhase.IDLE)
        return
      }
      this.setPhase(SessionPhase.BREAK_PROMPT)
      // Pass the completed break type so the handler can use the correct extend duration
      const completedBreakType =
        completedType === SessionType.LONG_BREAK ? BreakType.LONG_BREAK : BreakType.SHORT_BREAK
      this.emit('focusPrompt', completedBreakType)
      return
    }

    // Focus session (or flow) just ended
    if (suppressForFlowMode) {
      this.setPhase(SessionPhase.IDLE)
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
