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
    m.on('stateChange', (phase: SessionPhase) => {
      if (phase === SessionPhase.IDLE) {
        assert.strictEqual(breakPromptFired, false, 'breakPrompt should not fire in flow mode')
        m.dispose()
        isolatedEngine.dispose()
        done()
      }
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

  test('flow mode ON + blockEditor ON: timer complete emits breakPrompt (modal override)', done => {
    // When blockEditor is true the user opted in to modal interruptions —
    // prompt events fire even in flow mode so extension.ts can show the modal.
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ focusDuration: 1, flowModeEnabled: true, blockEditor: true })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    m.on('breakPrompt', (_bt: BreakType) => {
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startFocus()
    clock.tick(60_000 + 100)
  })

  test('flow mode ON + blockEditor ON: breakPrompt goes to BREAK_PROMPT phase', done => {
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ focusDuration: 1, flowModeEnabled: true, blockEditor: true })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    m.on('breakPrompt', () => {
      assert.strictEqual(m.getPhase(), SessionPhase.BREAK_PROMPT)
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startFocus()
    clock.tick(60_000 + 100)
  })

  test('flow mode ON + blockEditor ON: focusPrompt fires after break ends', done => {
    // Same override logic: block-editor setting causes focusPrompt to fire in flow mode.
    const isolatedEngine = new TimerEngine()
    const cfg = makeConfig({ shortBreakDuration: 1, flowModeEnabled: true, blockEditor: true })
    const m = new SessionManager(isolatedEngine, storage, cfg)
    m.on('focusPrompt', (_bt: BreakType) => {
      m.dispose()
      isolatedEngine.dispose()
      done()
    })
    m.startBreak(BreakType.SHORT_BREAK)
    clock.tick(60_000 + 100)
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
    m.on('stateChange', (phase: SessionPhase) => {
      if (phase === SessionPhase.IDLE) {
        assert.strictEqual(focusPromptFired, false, 'focusPrompt should not fire in flow mode')
        m.dispose()
        isolatedEngine.dispose()
        done()
      }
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
})
