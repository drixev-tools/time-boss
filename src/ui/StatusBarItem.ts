import * as vscode from 'vscode'
import { SessionManager } from '../core/SessionManager'
import { SessionPhase } from '../utils/enums'
import {
  COMMAND_START,
  COMMAND_PAUSE,
  COMMAND_SKIP
} from '../utils/constants'

/**
 * Reactive status bar component that displays the current timer state.
 * Subscribes to SessionManager events and renders on every tick and state change.
 * No business logic — purely a display sink.
 */
export class TimeBossStatusBar implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem
  private readonly disposables: vscode.Disposable[] = []

  // Store bound handler references so they can be removed in dispose()
  private readonly onTickBound: (remainingMs: number, phase: SessionPhase) => void
  private readonly onChangeBound: (phase: SessionPhase) => void

  constructor(sm: SessionManager) {
    this.item = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Left,
      100
    )

    this.onTickBound = (remainingMs: number, phase: SessionPhase): void =>
      this.render(phase, remainingMs)

    this.onChangeBound = (phase: SessionPhase): void =>
      this.render(phase, null)

    sm.on('tick', this.onTickBound)
    sm.on('stateChange', this.onChangeBound)

    // Push a disposable that removes the EventEmitter listeners and the VS Code item
    this.disposables.push({
      dispose: () => {
        sm.off('tick', this.onTickBound)
        sm.off('stateChange', this.onChangeBound)
        this.item.dispose()
      }
    })

    // Render the initial idle state, then apply visibility from settings
    this.render(SessionPhase.IDLE, null)
    this.applyVisibility()
  }

  /** Release all resources — removes event listeners and disposes the VS Code item. */
  dispose(): void {
    this.disposables.forEach(d => d.dispose())
    this.disposables.length = 0
  }

  /** Show the status bar item. */
  show(): void {
    this.item.show()
  }

  /** Hide the status bar item. */
  hide(): void {
    this.item.hide()
  }

  /**
   * Apply visibility based on the `TimeBoss.showInStatusBar` setting.
   * Called during construction so the item respects the initial setting.
   */
  private applyVisibility(): void {
    const config = vscode.workspace.getConfiguration('TimeBoss')
    const show = config.get<boolean>('showInStatusBar', true)
    if (show) {
      this.item.show()
    } else {
      this.item.hide()
    }
  }

  /**
   * Render the status bar text and click command for the given phase.
   * @param phase - The current session phase.
   * @param remainingMs - Remaining milliseconds, or null when unavailable (shows last tick value).
   */
  private render(phase: SessionPhase, remainingMs: number | null): void {
    switch (phase) {
      case SessionPhase.IDLE:
        this.item.text = '⚡ TimeBoss'
        this.item.command = COMMAND_START
        this.item.tooltip = 'TimeBoss: Click to start a focus session'
        break

      case SessionPhase.FOCUS:
        this.item.text = `⚡ ${this.fmt(remainingMs ?? 0)}`
        this.item.command = COMMAND_PAUSE
        this.item.tooltip = 'TimeBoss: Focus — click to pause'
        break

      case SessionPhase.PAUSED:
        this.item.text = `⏸ ${this.fmt(remainingMs ?? 0)}`
        this.item.command = COMMAND_PAUSE
        this.item.tooltip = 'TimeBoss: Paused — click to resume'
        break

      case SessionPhase.SHORT_BREAK:
        this.item.text = `☕ ${this.fmt(remainingMs ?? 0)}`
        this.item.command = COMMAND_SKIP
        this.item.tooltip = 'TimeBoss: Short break — click to skip'
        break

      case SessionPhase.LONG_BREAK:
        this.item.text = `🌿 ${this.fmt(remainingMs ?? 0)}`
        this.item.command = COMMAND_SKIP
        this.item.tooltip = 'TimeBoss: Long break — click to skip'
        break

      case SessionPhase.FLOW:
        this.item.text = '🌊 flowing'
        this.item.command = COMMAND_PAUSE
        this.item.tooltip = 'TimeBoss: Flow mode active — click to pause'
        break

      case SessionPhase.BREAK_PROMPT:
        // Break prompt phase: show idle-style while user decides
        this.item.text = '⚡ TimeBoss'
        this.item.command = COMMAND_START
        this.item.tooltip = 'TimeBoss: Session complete'
        break

      default:
        // Unreachable in well-typed code — guard for future phases
        this.item.text = '⚡ TimeBoss'
        this.item.command = COMMAND_START
        this.item.tooltip = 'TimeBoss'
        break
    }
  }

  /**
   * Format a millisecond duration as MM:SS.
   * Uses Math.ceil so the display counts down from the full second (e.g. 25:00 not 24:59).
   */
  private fmt(ms: number): string {
    const total = Math.ceil(ms / 1000)
    const m = Math.floor(total / 60).toString().padStart(2, '0')
    const s = (total % 60).toString().padStart(2, '0')
    return `${m}:${s}`
  }
}
