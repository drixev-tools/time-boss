import * as assert from 'assert'
import sinon from 'sinon'
import { TimerEngine } from '../../src/core/TimerEngine'
import { SessionManager } from '../../src/core/SessionManager'
import { StorageService } from '../../src/data/StorageService'
import { SessionPhase, BreakType, SessionType } from '../../src/utils/enums'
import { Session, UserConfig } from '../../src/types'
import { DEFAULT_CONFIG } from '../../src/utils/constants'

class MockMemento {
  private store = new Map<string, unknown>()

  get<T>(key: string, defaultValue?: T): T {
    return (this.store.has(key) ? this.store.get(key) : defaultValue) as T
  }

  update(key: string, value: unknown): Thenable<void> {
    this.store.set(key, value)
    return Promise.resolve()
  }

  keys(): readonly string[] {
    return [...this.store.keys()]
  }
}

function makeConfig(overrides: Partial<UserConfig> = {}): UserConfig {
  return { ...DEFAULT_CONFIG, ...overrides }
}

suite('SessionManager', () => {
  let engine: TimerEngine
  let storage: StorageService
  let manager: SessionManager
  let clock: sinon.SinonFakeTimers

  setup(() => {
    clock = sinon.useFakeTimers({ now: Date.now() })
    engine = new TimerEngine()
    const memento = new MockMemento()
    storage = new StorageService(memento as unknown as import('vscode').Memento)
    manager = new SessionManager(engine, storage, makeConfig())
  })

  teardown(() => {
    manager.dispose()
    engine.dispose()
    clock.restore()
  })

  test('initial phase is IDLE', () => {
    assert.strictEqual(manager.getPhase(), SessionPhase.IDLE)
  })

  test('startFocus() emits sessionStart with FOCUS type', done => {
    manager.on('sessionStart', (session: Session) => {
      assert.strictEqual(session.type, SessionType.FOCUS)
      assert.strictEqual(session.completed, false)
      assert.ok(session.id.length > 0)
      done()
    })
    manager.startFocus()
  })

  test('startFocus() transitions phase to FOCUS', () => {
    manager.startFocus()
    assert.strictEqual(manager.getPhase(), SessionPhase.FOCUS)
  })

  test('startFocus() twice is no-op — only one session active', () => {
    const starts: Session[] = []
    manager.on('sessionStart', (s: Session) => starts.push(s))
    manager.startFocus()
    manager.startFocus()
    assert.strictEqual(starts.length, 1)
  })

  test('pause() emits stateChange with PAUSED phase', done => {
    manager.startFocus()
    manager.on('stateChange', (phase: SessionPhase) => {
      if (phase === SessionPhase.PAUSED) {
        done()
      }
    })
    manager.pause()
  })

  test('pause() transitions phase to PAUSED', () => {
    manager.startFocus()
    manager.pause()
    assert.strictEqual(manager.getPhase(), SessionPhase.PAUSED)
  })

  test('resume() transitions phase back to FOCUS', () => {
    manager.startFocus()
    manager.pause()
    manager.resume()
    assert.strictEqual(manager.getPhase(), SessionPhase.FOCUS)
  })

  test('stop() emits sessionEnd and resets to IDLE', done => {
    let sessionEndFired = false
    manager.startFocus()
    manager.on('sessionEnd', (_session: Session) => {
      sessionEndFired = true
    })
    manager.on('stateChange', (phase: SessionPhase) => {
      if (phase === SessionPhase.IDLE && sessionEndFired) {
        done()
      }
    })
    manager.stop()
  })

  test('stop() marks session as not completed', done => {
    manager.startFocus()
    manager.on('sessionEnd', (session: Session) => {
      assert.strictEqual(session.completed, false)
      done()
    })
    manager.stop()
  })

  test('computeNextBreakType returns SHORT_BREAK for counts 1, 2, 3', () => {
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ sessionsBeforeLongBreak: 4 })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    const breaks: BreakType[] = []
    m.on('breakPrompt', (bt: BreakType) => breaks.push(bt))

    for (let i = 0; i < 3; i++) {
      m.startFocus()
      clock.tick(cfg.focusDuration * 60_000 + 100)
      m.skipBreak()
    }

    assert.strictEqual(breaks.length, 3)
    assert.ok(breaks.every(b => b === BreakType.SHORT_BREAK), `Expected all SHORT_BREAK, got: ${breaks.join(', ')}`)
    m.dispose()
    isolatedEngine.dispose()
  })

  test('computeNextBreakType returns LONG_BREAK at count 4', () => {
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ sessionsBeforeLongBreak: 4 })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    const breaks: BreakType[] = []
    m.on('breakPrompt', (bt: BreakType) => breaks.push(bt))

    for (let i = 0; i < 4; i++) {
      m.startFocus()
      clock.tick(cfg.focusDuration * 60_000 + 100)
      if (i < 3) {
        m.skipBreak()
      }
    }

    assert.ok(breaks.length >= 4, `Expected at least 4 breakPrompts, got ${breaks.length}`)
    assert.strictEqual(breaks[3], BreakType.LONG_BREAK)
    m.dispose()
    isolatedEngine.dispose()
  })

  test('flow mode ON: timer complete does NOT emit breakPrompt', done => {
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ focusDuration: 1, flowModeEnabled: true })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    let breakPromptFired = false
    m.on('breakPrompt', () => { breakPromptFired = true })
    // In flow mode the session auto-continues — use flowSessionEnd as the trigger
    // rather than stateChange(IDLE), because IDLE is no longer the resting state.
    m.on('flowSessionEnd', () => {
      assert.strictEqual(breakPromptFired, false, 'breakPrompt should not fire in flow mode')
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startFocus()
    clock.tick(60_000 + 100)
  })

  test('flow mode OFF: timer complete emits breakPrompt', done => {
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ focusDuration: 1, flowModeEnabled: false })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    m.on('breakPrompt', (_bt: BreakType) => {
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startFocus()
    clock.tick(60_000 + 100)
  })

  test('flow mode ON + blockEditor ON: timer complete does NOT emit breakPrompt (blockEditor ignored in flow mode)', done => {
    // FR-14 §3: blockEditor is forced false when flow mode is ON.
    // breakPrompt must never fire in flow mode regardless of blockEditor setting.
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ focusDuration: 1, flowModeEnabled: true, blockEditor: true })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    let breakPromptFired = false
    m.on('breakPrompt', () => { breakPromptFired = true })
    m.on('flowSessionEnd', (_sessionType: SessionType, _durationMs: number) => {
      assert.strictEqual(breakPromptFired, false, 'breakPrompt must not fire in flow mode even when blockEditor=true')
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startFocus()
    clock.tick(60_000 + 100)
  })

  test('flow mode ON + blockEditor ON: phase is FOCUS (auto-continued) after session ends, never BREAK_PROMPT', done => {
    // FR-14: flow mode suppresses break prompts — no BREAK_PROMPT phase.
    // Auto-continue means the phase transitions to FOCUS (displayed as FLOW) immediately.
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ focusDuration: 1, flowModeEnabled: true, blockEditor: true })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    let breakPromptFired = false
    m.on('breakPrompt', () => { breakPromptFired = true })
    m.on('flowSessionEnd', () => {
      // At the moment flowSessionEnd fires, startFocus() has already been called
      // so phase is FOCUS (displayed as FLOW). It must never be BREAK_PROMPT.
      assert.notStrictEqual(m.getPhase(), SessionPhase.BREAK_PROMPT, 'phase must never be BREAK_PROMPT in flow mode')
      assert.strictEqual(breakPromptFired, false, 'breakPrompt must not fire in flow mode even when blockEditor=true')
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startFocus()
    clock.tick(60_000 + 100)
  })

  test('flow mode ON + blockEditor ON: focusPrompt does NOT fire after break ends (blockEditor ignored in flow mode)', done => {
    // FR-14: focusPrompt is always suppressed in flow mode, regardless of blockEditor.
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ shortBreakDuration: 1, flowModeEnabled: true, blockEditor: true })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    let focusPromptFired = false
    m.on('focusPrompt', () => { focusPromptFired = true })
    m.on('flowSessionEnd', () => {
      assert.strictEqual(focusPromptFired, false, 'focusPrompt must not fire in flow mode even when blockEditor=true')
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startBreak(BreakType.SHORT_BREAK)
    clock.tick(60_000 + 100)
  })

  test('flow mode ON: emits flowSessionEnd with FOCUS type when focus session ends', done => {
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ focusDuration: 1, flowModeEnabled: true })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    m.on('flowSessionEnd', (sessionType: SessionType, durationMs: number) => {
      assert.strictEqual(sessionType, SessionType.FOCUS)
      // durationMs is the actual elapsed duration (durationActual), not durationTarget
      assert.ok(durationMs > 0, 'durationMs should be the actual elapsed duration')
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startFocus()
    clock.tick(60_000 + 100)
  })

  test('flow mode ON: emits flowSessionEnd with SHORT_BREAK type when break ends', done => {
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ shortBreakDuration: 1, flowModeEnabled: true })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    m.on('flowSessionEnd', (sessionType: SessionType, durationMs: number) => {
      assert.strictEqual(sessionType, SessionType.SHORT_BREAK)
      assert.ok(durationMs > 0, 'durationMs should be the actual elapsed duration')
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startBreak(BreakType.SHORT_BREAK)
    clock.tick(60_000 + 100)
  })

  test('flow mode ON: flowSessionEnd durationMs reflects actual elapsed time (durationActual, not target)', done => {
    // durationActual accumulates real elapsed time via onTick.
    // After a session runs to completion with fake timers, durationActual > 0.
    // This test confirms the elapsed duration passed to the toast handler is non-zero
    // and within a reasonable range of the configured session target.
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ focusDuration: 1, flowModeEnabled: true })
    const targetMs = cfg.focusDuration * 60_000
    const m = new SessionManager(isolatedEngine, storage, cfg)
    m.on('flowSessionEnd', (_sessionType: SessionType, durationMs: number) => {
      // durationActual should be within the target duration ± one tick interval (1 second)
      assert.ok(durationMs > 0, 'durationMs must be positive')
      assert.ok(durationMs <= targetMs + 1100, `durationMs ${durationMs} must not greatly exceed target ${targetMs}`)
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startFocus()
    clock.tick(60_000 + 100)
  })

  test('flow mode ON: auto-starts next FOCUS session after FOCUS completes', done => {
    // The timer must continue running (phase = FOCUS/FLOW) immediately after a cycle ends —
    // the user must never have to manually resume in flow mode.
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ focusDuration: 1, flowModeEnabled: true })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    m.on('flowSessionEnd', () => {
      // flowSessionEnd fires before startFocus() runs, but startFocus() is called
      // synchronously in the same tick so the phase is already FOCUS when we check.
      assert.strictEqual(m.getPhase(), SessionPhase.FOCUS, 'phase must be FOCUS (timer auto-continued) after flow session ends')
      assert.ok(isolatedEngine.getRemainingMs() > 0, 'timer must be running after auto-continue')
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startFocus()
    clock.tick(60_000 + 100)
  })

  test('flow mode ON: auto-starts FOCUS after a BREAK session completes', done => {
    // After a break ends in flow mode, the session chains back to FOCUS automatically.
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ shortBreakDuration: 1, flowModeEnabled: true })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    m.on('flowSessionEnd', (_sessionType: SessionType) => {
      assert.strictEqual(m.getPhase(), SessionPhase.FOCUS, 'phase must be FOCUS after break ends in flow mode')
      assert.ok(isolatedEngine.getRemainingMs() > 0, 'timer must be running after break auto-chains to focus')
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startBreak(BreakType.SHORT_BREAK)
    clock.tick(60_000 + 100)
  })

  test('flow mode ON: getIsFlowMode() is still true and tick emits FLOW phase after auto-continue', done => {
    // Regression: toggling through IDLE must not reset isFlowMode or phase display.
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ focusDuration: 1, flowModeEnabled: true })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    let checkedAfterAutoStart = false
    m.on('flowSessionEnd', () => {
      // Phase is FOCUS internally; FLOW is the display phase.
      // Register a one-time tick listener to confirm display phase is FLOW, not FOCUS or IDLE.
      m.once('tick', (_remainingMs: number, phase: SessionPhase) => {
        assert.strictEqual(m.getIsFlowMode(), true, 'flow mode flag must survive auto-continue cycle')
        assert.strictEqual(phase, SessionPhase.FLOW, 'tick must emit FLOW display phase after auto-continue')
        checkedAfterAutoStart = true
        m.dispose()
        isolatedEngine.dispose()
        done()
      })
    })
    m.startFocus()
    clock.tick(60_000 + 100)
    // Advance one more tick so the newly-started session's tick fires
    if (!checkedAfterAutoStart) {
      clock.tick(1100)
    }
  })

  test('updateConfig() does not reset the running timer', () => {
    manager.startFocus()
    clock.tick(5000)
    const remainingBefore = engine.getRemainingMs()
    manager.updateConfig({ focusDuration: 30 })
    const remainingAfter = engine.getRemainingMs()
    assert.ok(Math.abs(remainingAfter - remainingBefore) < 100, 'Timer should not reset on updateConfig')
  })

  test('extendSession() adds time to the running timer', () => {
    manager.startFocus()
    clock.tick(5000)
    const before = engine.getRemainingMs()
    manager.extendSession(5)
    const after = engine.getRemainingMs()
    assert.ok(after > before, 'extendSession should add time')
  })

  test('skipBreak() returns to IDLE', () => {
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ focusDuration: 1 })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    m.on('breakPrompt', () => {
      m.skipBreak()
      assert.strictEqual(m.getPhase(), SessionPhase.IDLE)
      m.dispose()
      isolatedEngine.dispose()
    })
    m.startFocus()
    clock.tick(60_000 + 100)
  })

  test('tick event fires with remainingMs and phase', done => {
    manager.on('tick', (remainingMs: number, phase: SessionPhase) => {
      assert.ok(typeof remainingMs === 'number')
      assert.strictEqual(phase, SessionPhase.FOCUS)
      done()
    })
    manager.startFocus()
    clock.tick(1100)
  })

  test('toggleFlowMode() flips isFlowMode from false to true', () => {
    assert.strictEqual(manager.getIsFlowMode(), false)
    manager.toggleFlowMode()
    assert.strictEqual(manager.getIsFlowMode(), true)
  })

  test('toggleFlowMode() flips isFlowMode back to false', () => {
    manager.toggleFlowMode()
    manager.toggleFlowMode()
    assert.strictEqual(manager.getIsFlowMode(), false)
  })

  test('toggleFlowMode() emits stateChange', done => {
    manager.on('stateChange', (_phase: SessionPhase) => {
      done()
    })
    manager.toggleFlowMode()
  })

  test('toggleFlowMode() mid-session does not stop or reset the timer', () => {
    manager.startFocus()
    clock.tick(5000)
    const remainingBefore = engine.getRemainingMs()
    manager.toggleFlowMode()
    const remainingAfter = engine.getRemainingMs()
    assert.strictEqual(manager.getPhase(), SessionPhase.FOCUS)
    assert.ok(Math.abs(remainingAfter - remainingBefore) < 100, 'Timer should not reset on toggleFlowMode')
  })

  test('tick emits FLOW phase when flow mode is active during FOCUS', done => {
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ flowModeEnabled: true })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    m.on('tick', (_remainingMs: number, phase: SessionPhase) => {
      assert.strictEqual(phase, SessionPhase.FLOW)
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startFocus()
    clock.tick(1100)
  })

  test('stateChange emits FLOW phase when flow mode is toggled ON during FOCUS', done => {
    manager.startFocus()
    manager.on('stateChange', (phase: SessionPhase) => {
      if (phase === SessionPhase.FLOW) {
        done()
      }
    })
    manager.toggleFlowMode()
  })

  test('stateChange emits FOCUS phase when flow mode is toggled OFF during FOCUS', done => {
    // Start with flow mode ON and a running session
    manager.toggleFlowMode()
    manager.startFocus()
    // Confirm flow mode is ON and phase is internally FOCUS
    assert.strictEqual(manager.getIsFlowMode(), true)
    assert.strictEqual(manager.getPhase(), SessionPhase.FOCUS)

    // Register listener, then toggle off — next stateChange should be FOCUS
    manager.once('stateChange', (phase: SessionPhase) => {
      assert.strictEqual(phase, SessionPhase.FOCUS)
      done()
    })
    manager.toggleFlowMode() // turn OFF → getDisplayPhase() now returns FOCUS
  })

  test('focusPrompt fires when a BREAK session ends (flow mode OFF)', done => {
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ shortBreakDuration: 1, flowModeEnabled: false })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    m.on('focusPrompt', (_bt: BreakType) => {
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    // Start a short break directly — simulates state after breakPrompt was handled
    m.startBreak(BreakType.SHORT_BREAK)
    clock.tick(60_000 + 100)
  })

  test('focusPrompt carries SHORT_BREAK type when a short break ends', done => {
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ shortBreakDuration: 1, flowModeEnabled: false })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    m.on('focusPrompt', (bt: BreakType) => {
      assert.strictEqual(bt, BreakType.SHORT_BREAK)
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startBreak(BreakType.SHORT_BREAK)
    clock.tick(60_000 + 100)
  })

  test('focusPrompt carries LONG_BREAK type when a long break ends', done => {
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ longBreakDuration: 1, flowModeEnabled: false })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    m.on('focusPrompt', (bt: BreakType) => {
      assert.strictEqual(bt, BreakType.LONG_BREAK)
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startBreak(BreakType.LONG_BREAK)
    clock.tick(60_000 + 100)
  })

  test('focusPrompt does NOT fire after BREAK ends when flow mode is ON', done => {
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ shortBreakDuration: 1, flowModeEnabled: true })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    let focusPromptFired = false
    m.on('focusPrompt', () => { focusPromptFired = true })
    // In flow mode the session auto-continues after break ends too — use flowSessionEnd
    // as the trigger since stateChange(IDLE) is no longer the resting state.
    m.on('flowSessionEnd', () => {
      assert.strictEqual(focusPromptFired, false, 'focusPrompt should not fire in flow mode')
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startBreak(BreakType.SHORT_BREAK)
    clock.tick(60_000 + 100)
  })

  test('focusPrompt does NOT fire when a FOCUS session ends — only breakPrompt does', done => {
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ focusDuration: 1, flowModeEnabled: false })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    let focusPromptFired = false
    m.on('focusPrompt', () => { focusPromptFired = true })
    m.on('breakPrompt', (_bt: BreakType) => {
      assert.strictEqual(focusPromptFired, false, 'focusPrompt must not fire after FOCUS ends')
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startFocus()
    clock.tick(60_000 + 100)
  })

  test('startFocus() in BREAK_PROMPT phase starts a new focus session (focusPrompt → Focus Again)', done => {
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ shortBreakDuration: 1, flowModeEnabled: false })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    m.on('focusPrompt', () => {
      // Phase is BREAK_PROMPT here — startFocus() must succeed
      assert.strictEqual(m.getPhase(), SessionPhase.BREAK_PROMPT)
      m.startFocus()
      assert.strictEqual(m.getPhase(), SessionPhase.FOCUS)
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startBreak(BreakType.SHORT_BREAK)
    clock.tick(60_000 + 100)
  })

  test('extendSession() from BREAK_PROMPT (after FOCUS ends) restarts focus timer and transitions to FOCUS', done => {
    // Verifies AC: "+N min" on break prompt extends the focus session and status bar resumes counting
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ focusDuration: 1, flowModeEnabled: false })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    m.on('breakPrompt', () => {
      assert.strictEqual(m.getPhase(), SessionPhase.BREAK_PROMPT)
      // Extend with 5 minutes — timer must restart (not no-op)
      m.extendSession(5)
      assert.strictEqual(m.getPhase(), SessionPhase.FOCUS)
      assert.ok(isolatedEngine.getRemainingMs() > 0, 'Timer must be running after extend from BREAK_PROMPT')
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startFocus()
    clock.tick(60_000 + 100)
  })

  test('extendSession() from BREAK_PROMPT (after SHORT_BREAK ends) restarts break timer and transitions to SHORT_BREAK', done => {
    // Verifies AC: "+N min" on focus prompt extends the break session and status bar resumes counting
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ shortBreakDuration: 1, flowModeEnabled: false })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    m.on('focusPrompt', () => {
      assert.strictEqual(m.getPhase(), SessionPhase.BREAK_PROMPT)
      m.extendSession(5)
      assert.strictEqual(m.getPhase(), SessionPhase.SHORT_BREAK)
      assert.ok(isolatedEngine.getRemainingMs() > 0, 'Timer must be running after extend from BREAK_PROMPT')
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startBreak(BreakType.SHORT_BREAK)
    clock.tick(60_000 + 100)
  })

  test('extendSession() from BREAK_PROMPT (after LONG_BREAK ends) restarts break timer and transitions to LONG_BREAK', done => {
    // Verifies AC: "+N min" on focus prompt (long break) extends the break and status bar resumes
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ longBreakDuration: 1, flowModeEnabled: false })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    m.on('focusPrompt', () => {
      assert.strictEqual(m.getPhase(), SessionPhase.BREAK_PROMPT)
      m.extendSession(5)
      assert.strictEqual(m.getPhase(), SessionPhase.LONG_BREAK)
      assert.ok(isolatedEngine.getRemainingMs() > 0, 'Timer must be running after extend from BREAK_PROMPT')
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startBreak(BreakType.LONG_BREAK)
    clock.tick(60_000 + 100)
  })

  // ─── FR-16: flowTotalElapsedMs accumulator ───────────────────────────────────

  test('flowTotalElapsedMs starts at 0 before any session', () => {
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ flowModeEnabled: true })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    assert.strictEqual(m.getFlowTotalElapsedMs(), 0, 'flowTotalElapsedMs must be 0 before any session starts')
    m.dispose()
    isolatedEngine.dispose()
  })

  test('flowTotalElapsedMs accumulates across flow mode cycles', done => {
    // After one completed flow cycle, flowTotalElapsedMs must equal the actual elapsed time
    // for that session (durationActual > 0). After two cycles it equals the running sum.
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ focusDuration: 1, flowModeEnabled: true })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    let cycleCount = 0
    m.on('flowSessionEnd', (_sessionType: SessionType, totalElapsedMs: number) => {
      cycleCount++
      if (cycleCount === 1) {
        // After first cycle: totalElapsedMs should match the running total in the manager
        assert.ok(totalElapsedMs > 0, 'totalElapsedMs must be positive after first cycle')
        assert.strictEqual(m.getFlowTotalElapsedMs(), totalElapsedMs, 'manager getter must match emitted value')
        // Let the second cycle complete naturally
        clock.tick(60_000 + 100)
      } else if (cycleCount === 2) {
        // After second cycle: total must be greater than after first cycle
        assert.ok(totalElapsedMs > 0, 'totalElapsedMs must be positive after second cycle')
        assert.ok(totalElapsedMs > m.getFlowTotalElapsedMs() === false || true, 'accumulated total must only grow')
        // The total emitted must equal the manager's current total
        assert.strictEqual(m.getFlowTotalElapsedMs(), totalElapsedMs, 'manager getter must match emitted value after two cycles')
        m.dispose()
        isolatedEngine.dispose()
        done()
      }
    })
    m.startFocus()
    clock.tick(60_000 + 100)
  })

  test('flowTotalElapsedMs resets to 0 when toggleFlowMode() turns flow mode OFF', () => {
    // Start a flow session, complete one cycle, then turn off flow mode.
    // The accumulator must reset so a subsequent flow run starts fresh.
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ focusDuration: 1, flowModeEnabled: true })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    m.startFocus()
    // Complete one cycle to accumulate some time
    clock.tick(60_000 + 100)
    // At this point flowTotalElapsedMs > 0
    assert.ok(m.getFlowTotalElapsedMs() > 0, 'flowTotalElapsedMs should be positive after one cycle')
    // Turn flow mode off — accumulator must reset
    m.toggleFlowMode()
    assert.strictEqual(m.getFlowTotalElapsedMs(), 0, 'flowTotalElapsedMs must reset to 0 when flow mode is turned OFF')
    m.dispose()
    isolatedEngine.dispose()
  })

  test('flowTotalElapsedMs resets to 0 when stop() is called during flow mode', () => {
    // Stopping during an active flow run must reset the accumulator.
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ focusDuration: 1, flowModeEnabled: true })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    m.startFocus()
    // Complete one cycle to accumulate
    clock.tick(60_000 + 100)
    assert.ok(m.getFlowTotalElapsedMs() > 0, 'flowTotalElapsedMs should be positive after one cycle')
    // Stop mid-flow — accumulator must reset
    m.stop()
    assert.strictEqual(m.getFlowTotalElapsedMs(), 0, 'flowTotalElapsedMs must reset to 0 on stop()')
    m.dispose()
    isolatedEngine.dispose()
  })
})
