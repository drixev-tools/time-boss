import * as assert from 'assert'
import * as vscode from 'vscode'
import { StorageService } from '../../src/data/StorageService'
import { Session } from '../../src/types'
import { SessionType } from '../../src/utils/enums'
import { DEFAULT_CONFIG, SESSION_KEY_PREFIX } from '../../src/utils/constants'

class MockMemento {
  private readonly store = new Map<string, unknown>()

  get<T>(key: string, defaultValue?: T): T {
    return (this.store.has(key) ? this.store.get(key) : defaultValue) as T
  }

  update(key: string, value: unknown): Thenable<void> {
    if (value === undefined) {
      this.store.delete(key)
    } else {
      this.store.set(key, value)
    }
    return Promise.resolve()
  }

  keys(): readonly string[] {
    return [...this.store.keys()]
  }
}

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: 'test-session-id',
    type: SessionType.FOCUS,
    startedAt: Date.now(),
    endedAt: Date.now() + 25 * 60 * 1000,
    durationTarget: 25 * 60 * 1000,
    durationActual: 25 * 60 * 1000,
    completed: true,
    skipped: false,
    ...overrides
  }
}

function toLocalDateStr(timestampMs: number): string {
  const d = new Date(timestampMs)
  const year = d.getFullYear()
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

suite('StorageService', () => {
  let storage: StorageService
  let memento: MockMemento

  setup(() => {
    memento = new MockMemento()
    storage = new StorageService(memento as unknown as vscode.Memento)
  })

  teardown(() => {
    storage.dispose()
  })

  test('saveSession + getSessionsByDate round-trips correctly', async () => {
    const session = makeSession()
    storage.saveSession(session)
    await new Promise<void>(resolve => setTimeout(resolve, 10))

    const dateStr = toLocalDateStr(session.startedAt)
    const retrieved = storage.getSessionsByDate(dateStr)
    assert.strictEqual(retrieved.length, 1)
    assert.strictEqual(retrieved[0].id, session.id)
  })

  test('saveSession appends — does not overwrite existing sessions', async () => {
    const s1 = makeSession({ id: 'session-1' })
    const s2 = makeSession({ id: 'session-2' })
    storage.saveSession(s1)
    storage.saveSession(s2)
    await new Promise<void>(resolve => setTimeout(resolve, 20))

    const dateStr = toLocalDateStr(s1.startedAt)
    const sessions = storage.getSessionsByDate(dateStr)
    assert.strictEqual(sessions.length, 2)
    assert.strictEqual(sessions[0].id, 'session-1')
    assert.strictEqual(sessions[1].id, 'session-2')
  })

  test('getSessionsByDate returns empty array for unknown date', () => {
    const sessions = storage.getSessionsByDate('1999-01-01')
    assert.deepStrictEqual(sessions, [])
  })

  // loadConfig reads from VS Code workspace settings (single source of truth).
  // Values reflect whatever the user has set in their VS Code settings — not necessarily
  // DEFAULT_CONFIG, since the user may have customized them. We verify the values match
  // what vscode.workspace.getConfiguration('TimeBoss') reports for each field.
  test('loadConfig returns values matching VS Code workspace settings', () => {
    const cfg = vscode.workspace.getConfiguration('TimeBoss')
    const config = storage.loadConfig()
    assert.strictEqual(config.focusDuration, cfg.get<number>('focusDuration', DEFAULT_CONFIG.focusDuration))
    assert.strictEqual(config.shortBreakDuration, cfg.get<number>('shortBreakDuration', DEFAULT_CONFIG.shortBreakDuration))
    assert.strictEqual(config.longBreakDuration, cfg.get<number>('longBreakDuration', DEFAULT_CONFIG.longBreakDuration))
    assert.strictEqual(config.sessionsBeforeLongBreak, cfg.get<number>('sessionsBeforeLongBreak', DEFAULT_CONFIG.sessionsBeforeLongBreak))
    assert.strictEqual(config.activityDetectionEnabled, cfg.get<boolean>('activityDetectionEnabled', DEFAULT_CONFIG.activityDetectionEnabled))
    assert.strictEqual(config.autoStartBreaks, cfg.get<boolean>('autoStartBreaks', DEFAULT_CONFIG.autoStartBreaks))
    assert.strictEqual(config.showInStatusBar, cfg.get<boolean>('showInStatusBar', DEFAULT_CONFIG.showInStatusBar))
  })

  test('loadConfig returns a complete UserConfig with all required fields', () => {
    const config = storage.loadConfig()
    assert.ok(typeof config.focusDuration === 'number')
    assert.ok(typeof config.shortBreakDuration === 'number')
    assert.ok(typeof config.longBreakDuration === 'number')
    assert.ok(typeof config.sessionsBeforeLongBreak === 'number')
    assert.ok(typeof config.idleThreshold === 'number')
    assert.ok(typeof config.activityDetectionEnabled === 'boolean')
    assert.ok(typeof config.autoStartBreaks === 'boolean')
    assert.ok(typeof config.autoStartFocus === 'boolean')
    assert.ok(typeof config.flowModeEnabled === 'boolean')
    assert.ok(typeof config.showInStatusBar === 'boolean')
    assert.ok(typeof config.blockEditor === 'boolean')
  })

  // saveConfig writes individual keys to VS Code workspace settings.
  // This test verifies that writeBack → loadConfig round-trips correctly.
  // It restores the original value after testing to avoid polluting the user's settings.
  test('saveConfig + loadConfig round-trips a changed field via VS Code settings', async () => {
    const originalValue = vscode.workspace
      .getConfiguration('TimeBoss')
      .get<number>('focusDuration', DEFAULT_CONFIG.focusDuration)

    try {
      await storage.saveConfig({ focusDuration: 45 })
      const config = storage.loadConfig()
      assert.strictEqual(config.focusDuration, 45, 'loadConfig should reflect the updated VS Code setting')
      assert.strictEqual(config.shortBreakDuration, DEFAULT_CONFIG.shortBreakDuration, 'untouched fields keep defaults')
    } finally {
      // Restore original value so user settings are not permanently changed
      await vscode.workspace
        .getConfiguration('TimeBoss')
        .update('focusDuration', originalValue, vscode.ConfigurationTarget.Global)
    }
  })

  test('session at 11:55 PM is stored under local date, not UTC next day', async () => {
    const localMidnight = new Date()
    localMidnight.setHours(23, 55, 0, 0)
    const ts = localMidnight.getTime()

    const session = makeSession({ startedAt: ts })
    storage.saveSession(session)
    await new Promise<void>(resolve => setTimeout(resolve, 10))

    const expectedDateStr = toLocalDateStr(ts)
    const retrieved = storage.getSessionsByDate(expectedDateStr)
    assert.strictEqual(retrieved.length, 1, `Expected session stored under ${expectedDateStr}`)
  })

  test('pruneOlderThan deletes keys older than N days and leaves recent keys untouched', async () => {
    const now = Date.now()
    const msPerDay = 24 * 60 * 60 * 1000

    const recentSession = makeSession({ id: 'recent', startedAt: now })
    const oldSession = makeSession({ id: 'old', startedAt: now - 95 * msPerDay })

    storage.saveSession(recentSession)
    storage.saveSession(oldSession)
    await new Promise<void>(resolve => setTimeout(resolve, 20))

    storage.pruneOlderThan(90)
    await new Promise<void>(resolve => setTimeout(resolve, 20))

    const recentDateStr = toLocalDateStr(now)
    const retrieved = storage.getSessionsByDate(recentDateStr)
    assert.strictEqual(retrieved.length, 1, 'Recent session should still exist')
    assert.strictEqual(retrieved[0].id, 'recent')

    const oldDateStr = toLocalDateStr(now - 95 * msPerDay)
    const oldRetrieved = storage.getSessionsByDate(oldDateStr)
    assert.strictEqual(oldRetrieved.length, 0, 'Old session should have been pruned')
  })

  test('getAllDateKeys returns only session date strings', async () => {
    const now = Date.now()
    const msPerDay = 24 * 60 * 60 * 1000

    const s1 = makeSession({ id: 'a', startedAt: now })
    const s2 = makeSession({ id: 'b', startedAt: now - msPerDay })
    storage.saveSession(s1)
    storage.saveSession(s2)
    await new Promise<void>(resolve => setTimeout(resolve, 20))

    const keys = storage.getAllDateKeys()
    assert.ok(keys.length >= 1, 'Should return at least one key')
    keys.forEach(k => {
      assert.ok(
        /^\d{4}-\d{2}-\d{2}$/.test(k),
        `Key "${k}" should be in YYYY-MM-DD format`
      )
      assert.ok(
        !k.includes(SESSION_KEY_PREFIX),
        'getAllDateKeys should strip the prefix'
      )
    })
  })

  test('saveSession failure is caught silently — no throw to caller', () => {
    const failingMemento = {
      get<T>(_key: string, defaultValue?: T): T { return (defaultValue ?? []) as T },
      update(_key: string, _value: unknown): Thenable<void> {
        return Promise.reject(new Error('storage failure'))
      },
      keys(): readonly string[] { return [] }
    }
    const failingStorage = new StorageService(failingMemento as unknown as vscode.Memento)
    assert.doesNotThrow(() => {
      failingStorage.saveSession(makeSession())
    })
    failingStorage.dispose()
  })

  test('resetToday clears only today sessions', async () => {
    const session = makeSession()
    storage.saveSession(session)
    await new Promise<void>(resolve => setTimeout(resolve, 10))

    await storage.resetToday()

    const dateStr = toLocalDateStr(session.startedAt)
    const retrieved = storage.getSessionsByDate(dateStr)
    assert.strictEqual(retrieved.length, 0, 'Today sessions should be deleted after resetToday')
  })

  test('resetAll clears all session keys', async () => {
    const now = Date.now()
    const msPerDay = 24 * 60 * 60 * 1000
    storage.saveSession(makeSession({ id: 'a', startedAt: now }))
    storage.saveSession(makeSession({ id: 'b', startedAt: now - msPerDay }))
    await new Promise<void>(resolve => setTimeout(resolve, 20))

    await storage.resetAll()

    const keys = storage.getAllDateKeys()
    assert.strictEqual(keys.length, 0, 'All session keys should be removed after resetAll')
  })
})
