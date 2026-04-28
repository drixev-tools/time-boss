import * as assert from 'assert'
import sinon from 'sinon'
import { TimerEngine } from '../../src/core/TimerEngine'
import { TimerState } from '../../src/utils/enums'

suite('TimerEngine', () => {
  let engine: TimerEngine
  let clock: sinon.SinonFakeTimers

  setup(() => {
    clock = sinon.useFakeTimers({ now: Date.now() })
    engine = new TimerEngine()
  })

  teardown(() => {
    engine.dispose()
    clock.restore()
  })

  test('initial state is IDLE', () => {
    assert.strictEqual(engine.getState(), TimerState.IDLE)
  })

  test('start() transitions to RUNNING', () => {
    engine.start(5000)
    assert.strictEqual(engine.getState(), TimerState.RUNNING)
  })

  test('pause() transitions to PAUSED', () => {
    engine.start(5000)
    engine.pause()
    assert.strictEqual(engine.getState(), TimerState.PAUSED)
  })

  test('resume() from PAUSED transitions to RUNNING', () => {
    engine.start(5000)
    engine.pause()
    engine.resume()
    assert.strictEqual(engine.getState(), TimerState.RUNNING)
  })

  test('stop() resets to IDLE', () => {
    engine.start(5000)
    engine.stop()
    assert.strictEqual(engine.getState(), TimerState.IDLE)
    assert.strictEqual(engine.getRemainingMs(), 0)
  })

  test('stop() from PAUSED resets to IDLE', () => {
    engine.start(5000)
    engine.pause()
    engine.stop()
    assert.strictEqual(engine.getState(), TimerState.IDLE)
  })

  test('complete event fires after duration', done => {
    engine.on('complete', () => done())
    engine.start(5000)
    clock.tick(5100)
  })

  test('complete event fires with no overshoot (remainingMs reaches 0)', done => {
    engine.on('complete', () => {
      assert.strictEqual(engine.getRemainingMs(), 0)
      done()
    })
    engine.start(3000)
    clock.tick(3100)
  })

  test('tick events fire with decreasing remainingMs', () => {
    const ticks: number[] = []
    engine.on('tick', (ms: number) => ticks.push(ms))
    engine.start(3000)
    clock.tick(3000)
    assert.ok(ticks.length >= 2, `Expected at least 2 ticks, got ${ticks.length}`)
    assert.ok(ticks[0] < 3000, 'First tick remainingMs should be less than start')
  })

  test('remainingMs decreases over time', () => {
    engine.start(10000)
    clock.tick(2000)
    const remaining = engine.getRemainingMs()
    assert.ok(remaining < 10000, 'remaining should decrease')
    assert.ok(remaining > 0, 'remaining should not be 0 yet')
  })

  test('extend() increases remaining time while RUNNING', () => {
    engine.start(5000)
    clock.tick(2000)
    const before = engine.getRemainingMs()
    engine.extend(3000)
    const after = engine.getRemainingMs()
    assert.ok(after > before, 'remaining should increase after extend')
  })

  test('extend() increases remaining time while PAUSED', () => {
    engine.start(5000)
    clock.tick(2000)
    engine.pause()
    const before = engine.getRemainingMs()
    engine.extend(3000)
    const after = engine.getRemainingMs()
    assert.ok(after > before, 'remaining should increase after extend while paused')
  })

  test('start() while RUNNING is no-op', () => {
    engine.start(5000)
    const remainingBefore = engine.getRemainingMs()
    engine.start(10000)
    const remainingAfter = engine.getRemainingMs()
    assert.strictEqual(remainingBefore, remainingAfter)
    assert.strictEqual(engine.getState(), TimerState.RUNNING)
  })

  test('resume() while RUNNING is no-op', () => {
    engine.start(5000)
    assert.doesNotThrow(() => engine.resume())
    assert.strictEqual(engine.getState(), TimerState.RUNNING)
  })

  test('getProgressRatio returns 0 when IDLE', () => {
    assert.strictEqual(engine.getProgressRatio(), 0)
  })

  test('getProgressRatio returns value between 0 and 1 at midpoint', () => {
    engine.start(10000)
    clock.tick(5000)
    const ratio = engine.getProgressRatio()
    assert.ok(ratio >= 0 && ratio <= 1, `ratio ${ratio} is out of bounds`)
    assert.ok(ratio > 0.4 && ratio < 0.6, `ratio ${ratio} expected near 0.5`)
  })

  test('dispose() stops the interval — no more tick events', () => {
    const ticks: number[] = []
    engine.on('tick', (ms: number) => ticks.push(ms))
    engine.start(10000)
    clock.tick(2000)
    const countBeforeDispose = ticks.length
    engine.dispose()
    clock.tick(5000)
    assert.strictEqual(ticks.length, countBeforeDispose, 'No ticks should fire after dispose()')
  })

  test('drift stays under 1 second per 10-minute session', () => {
    const tenMinutesMs = 10 * 60 * 1000
    engine.start(tenMinutesMs)
    clock.tick(tenMinutesMs)
    const remaining = engine.getRemainingMs()
    assert.ok(remaining <= 1000, `Drift too high: ${remaining}ms remaining after 10 min`)
  })

  test('scheduleInterval fires callback at the given interval', () => {
    const calls: number[] = []
    const handle = engine.scheduleInterval(() => calls.push(Date.now()), 500)
    clock.tick(1600)
    handle.dispose()
    // Expect 3 fires: at 500ms, 1000ms, 1500ms
    assert.strictEqual(calls.length, 3, `Expected 3 calls, got ${calls.length}`)
  })

  test('scheduleInterval dispose() stops further callbacks', () => {
    const calls: number[] = []
    const handle = engine.scheduleInterval(() => calls.push(Date.now()), 500)
    clock.tick(1000)
    const countAtDispose = calls.length
    handle.dispose()
    clock.tick(2000)
    assert.strictEqual(calls.length, countAtDispose, 'No callbacks should fire after dispose()')
  })
})
