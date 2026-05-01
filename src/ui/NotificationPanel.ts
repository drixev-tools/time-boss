import * as vscode from 'vscode'
import { BreakType, SessionType } from '../utils/enums'
import { BreakAction, FocusAction } from '../types'

/**
 * Displays non-blocking VS Code information message toasts for session transitions.
 *
 * Stateless — no subscriptions or disposables required.
 * Instantiated once in extension.ts and wired to SessionManager events.
 */
export class NotificationPanel {
  /**
   * Show a break prompt notification after a FOCUS session ends.
   *
   * Presents three choices: "Take Break", "+N min", and "Skip", where N is the
   * focus session duration from the user configuration.
   * The message includes the upcoming break duration in minutes (FR-15) so the
   * user knows what break is coming before choosing an action.
   * Dismissing the notification (Escape or clicking away) maps to 'SKIP'
   * to satisfy the non-intrusive philosophy — no forced action.
   *
   * When `modal` is `true` the dialog blocks the editor until the user picks an
   * option. This is an explicit user opt-in via the "Block editor on break" setting
   * (`UserConfig.blockEditor`) and is the only acceptable use of a modal dialog in
   * this extension.
   *
   * @param breakType The type of break recommended (SHORT_BREAK or LONG_BREAK).
   * @param breakDurationMinutes The upcoming break duration in minutes (shortBreakDuration or longBreakDuration from config).
   * @param extendMinutes The number of minutes to extend the focus session (from focusDuration config).
   * @param modal Whether to show a blocking modal dialog (user opt-in only). Default: false.
   * @returns The action chosen by the user.
   */
  async showBreakPrompt(
    _breakType: BreakType,
    breakDurationMinutes: number,
    extendMinutes: number,
    modal = false
  ): Promise<BreakAction> {
    const extendLabel = `+${extendMinutes} min`
    const message = `Focus session complete! Time for a ${breakDurationMinutes} min break.`
    const selected = await vscode.window.showInformationMessage(
      message,
      { modal },
      'Take Break', extendLabel, 'Skip'
    )
    switch (selected) {
      case 'Take Break': return 'TAKE_BREAK'
      case extendLabel:  return 'EXTEND'
      default:           return 'SKIP' // undefined (dismissed) also maps to SKIP
    }
  }

  /**
   * Show a focus prompt notification after a BREAK session ends.
   *
   * Presents three choices: "Focus Again", "+N min", and "Skip", where N is the
   * break session duration from the user configuration.
   * Dismissing the notification (Escape or clicking away) maps to 'SKIP'
   * to satisfy the non-intrusive philosophy.
   *
   * When `modal` is `true` the dialog blocks the editor until the user picks an
   * option. This is an explicit user opt-in via the "Block editor on break" setting
   * (`UserConfig.blockEditor`) and is the only acceptable use of a modal dialog in
   * this extension.
   *
   * @param extendMinutes The number of minutes to extend the break (from shortBreakDuration or longBreakDuration config).
   * @param modal Whether to show a blocking modal dialog (user opt-in only). Default: false.
   * @returns The action chosen by the user.
   */
  async showFocusPrompt(extendMinutes: number, modal = false): Promise<FocusAction> {
    const extendLabel = `+${extendMinutes} min`
    const selected = await vscode.window.showInformationMessage(
      'Break over! Ready to focus?',
      { modal },
      'Focus Again', extendLabel, 'Skip'
    )
    switch (selected) {
      case 'Focus Again': return 'START_FOCUS'
      case extendLabel:   return 'EXTEND'
      default:            return 'SKIP' // undefined (dismissed) also maps to SKIP
    }
  }

  /**
   * Show a non-intrusive, no-button toast when a session ends while Flow Mode is ON.
   *
   * Per FR-14: action-based notifications are suppressed in flow mode. This toast shows
   * a soft informational message with the completed session's actual elapsed duration
   * (in MM:SS format) so the user is aware of the transition without being interrupted.
   *
   * Always uses `modal: false` — blockEditor is forced to false in flow mode (FR-14 §3).
   *
   * @param sessionType The type of session that just completed.
   * @param durationMs The actual elapsed duration of the completed session (durationActual) in milliseconds.
   */
  async showFlowModeToast(sessionType: SessionType, durationMs: number): Promise<void> {
    const formatted = this.fmtElapsed(durationMs)
    const isBreak = sessionType === SessionType.SHORT_BREAK || sessionType === SessionType.LONG_BREAK
    const sessionLabel = isBreak ? 'break' : 'focus'
    const message = `Flow ${sessionLabel}: ${formatted} — keep going!`
    // No buttons — purely informational. Dismissed immediately by VS Code if the user
    // clicks away or starts typing (modal: false is enforced regardless of blockEditor).
    await vscode.window.showInformationMessage(message)
  }

  /**
   * Format a millisecond duration as H:MM:SS (when >= 1 hour) or MM:SS otherwise.
   * Used in flow mode toast messages to show total accumulated time.
   * @param ms Elapsed duration in milliseconds.
   * @returns Formatted string, e.g. "25:00", "04:32", or "1:15:00".
   */
  private fmtElapsed(ms: number): string {
    const total = Math.floor(ms / 1000)
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60).toString().padStart(2, '0')
    const s = (total % 60).toString().padStart(2, '0')
    return h > 0 ? `${h}:${m}:${s}` : `${m}:${s}`
  }
}
