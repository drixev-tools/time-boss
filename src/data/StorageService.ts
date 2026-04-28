import * as vscode from 'vscode'
import { logError } from '../utils/log'
import { Session, UserConfig, DayStats } from '../types'
import { DEFAULT_CONFIG, SESSION_KEY_PREFIX, CONFIG_KEY } from '../utils/constants'
import { computeDayStats, getTodayDateString } from './StatsAggregator'

/** Provides safe read/write access to VS Code globalState. */
export class StorageService implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = []

  constructor(private readonly state: vscode.Memento) {}

  /** Persist a session to globalState, keyed by local calendar date. */
  saveSession(session: Session): void {
    try {
      const key = this.getDateKey(session.startedAt)
      const existing = this.state.get<Session[]>(key, [])
      this.state.update(key, [...existing, session]).then(
        undefined,
        (err: unknown) => logError('[TimeBoss] saveSession update error:', err)
      )
    } catch (err) {
      logError('[TimeBoss] saveSession error:', err)
    }
  }

  /** Return all sessions stored for the given date string ("YYYY-MM-DD"). */
  getSessionsByDate(dateStr: string): Session[] {
    try {
      return this.state.get<Session[]>(`${SESSION_KEY_PREFIX}${dateStr}`, [])
    } catch (err) {
      logError('[TimeBoss] getSessionsByDate error:', err)
      return []
    }
  }

  /** Return all session date keys currently stored (strips the key prefix). */
  getAllDateKeys(): string[] {
    try {
      return this.state
        .keys()
        .filter(k => k.startsWith(SESSION_KEY_PREFIX))
        .map(k => k.slice(SESSION_KEY_PREFIX.length))
    } catch (err) {
      logError('[TimeBoss] getAllDateKeys error:', err)
      return []
    }
  }

  /** Load user config, merging any stored partial over the defaults. */
  loadConfig(): UserConfig {
    try {
      const stored = this.state.get<Partial<UserConfig>>(CONFIG_KEY, {})
      return { ...DEFAULT_CONFIG, ...stored }
    } catch (err) {
      logError('[TimeBoss] loadConfig error, using defaults:', err)
      return { ...DEFAULT_CONFIG }
    }
  }

  /** Persist user config to globalState. */
  async saveConfig(config: UserConfig): Promise<void> {
    try {
      await this.state.update(CONFIG_KEY, config)
    } catch (err) {
      logError('[TimeBoss] saveConfig error:', err)
    }
  }

  /** Return aggregated stats for today. */
  getTodayStats(): DayStats {
    const today = getTodayDateString()
    const sessions = this.getSessionsByDate(today)
    return computeDayStats(sessions, today)
  }

  /** Return aggregated stats for the last 7 days (today first). */
  getWeekStats(): DayStats[] {
    const result: DayStats[] = []
    const now = new Date()

    for (let i = 0; i < 7; i++) {
      const d = new Date(now)
      d.setDate(d.getDate() - i)
      const year = d.getFullYear()
      const month = String(d.getMonth() + 1).padStart(2, '0')
      const day = String(d.getDate()).padStart(2, '0')
      const dateStr = `${year}-${month}-${day}`
      const sessions = this.getSessionsByDate(dateStr)
      result.push(computeDayStats(sessions, dateStr))
    }

    return result
  }

  /**
   * Delete all session keys whose date is older than `days` days ago.
   * Called on every activate() to prune stale history.
   */
  pruneOlderThan(days: number): void {
    try {
      const cutoff = new Date()
      cutoff.setDate(cutoff.getDate() - days)
      cutoff.setHours(0, 0, 0, 0)

      const keysToDelete = this.state
        .keys()
        .filter(k => {
          if (!k.startsWith(SESSION_KEY_PREFIX)) {
            return false
          }
          const dateStr = k.slice(SESSION_KEY_PREFIX.length)
          const keyDate = new Date(dateStr + 'T00:00:00')
          return keyDate < cutoff
        })

      for (const key of keysToDelete) {
        this.state.update(key, undefined).then(
          undefined,
          (err: unknown) => logError('[TimeBoss] pruneOlderThan delete error:', err)
        )
      }
    } catch (err) {
      logError('[TimeBoss] pruneOlderThan error:', err)
    }
  }

  /** Delete today's sessions from globalState. */
  async resetToday(): Promise<void> {
    try {
      const key = `${SESSION_KEY_PREFIX}${getTodayDateString()}`
      await this.state.update(key, undefined)
    } catch (err) {
      logError('[TimeBoss] resetToday error:', err)
    }
  }

  /** Delete all session keys from globalState. */
  async resetAll(): Promise<void> {
    try {
      const sessionKeys = this.state.keys().filter(k => k.startsWith(SESSION_KEY_PREFIX))
      for (const key of sessionKeys) {
        await this.state.update(key, undefined)
      }
    } catch (err) {
      logError('[TimeBoss] resetAll error:', err)
    }
  }

  dispose(): void {
    this.disposables.forEach(d => d.dispose())
    this.disposables.length = 0
  }

  private getDateKey(timestampMs: number): string {
    const date = new Date(timestampMs)
    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')
    return `${SESSION_KEY_PREFIX}${year}-${month}-${day}`
  }
}
