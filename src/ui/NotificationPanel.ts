import * as vscode from 'vscode'
import { BreakType } from '../utils/enums'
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
   * Dismissing the notification (Escape or clicking away) maps to 'SKIP'
   * to satisfy the non-intrusive philosophy — no forced action.
   *
   * When `modal` is `true` the dialog blocks the editor until the user picks an
   * option. This is an explicit user opt-in via the "Block editor on break" setting
   * (`UserConfig.blockEditor`) and is the only acceptable use of a modal dialog in
   * this extension.
   *
   * When `flowMode` is `true` a softer message is shown acknowledging the user was
   * in a flow state — only relevant when `modal` is also `true` (blockEditor override).
   *
   * @param breakType The type of break recommended (SHORT_BREAK or LONG_BREAK).
   * @param extendMinutes The number of minutes to extend the focus session (from focusDuration config).
   * @param modal Whether to show a blocking modal dialog (user opt-in only). Default: false.
   * @param flowMode Whether Flow Mode was active when the session ended. Default: false.
   * @returns The action chosen by the user.
   */
  async showBreakPrompt(breakType: BreakType, extendMinutes: number, modal = false, flowMode = false): Promise<BreakAction> {
    const label = breakType === BreakType.LONG_BREAK ? '15 min break' : '5 min break'
    const extendLabel = `+${extendMinutes} min`
    const message = flowMode
      ? `Great flow session! When you're ready, take a ${label}.`
      : `Focus session complete! Time for a ${label}.`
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
   * When `flowMode` is `true` a softer message is shown — only relevant when `modal`
   * is also `true` (blockEditor override).
   *
   * @param extendMinutes The number of minutes to extend the break (from shortBreakDuration or longBreakDuration config).
   * @param modal Whether to show a blocking modal dialog (user opt-in only). Default: false.
   * @param flowMode Whether Flow Mode was active when the break ended. Default: false.
   * @returns The action chosen by the user.
   */
  async showFocusPrompt(extendMinutes: number, modal = false, flowMode = false): Promise<FocusAction> {
    const extendLabel = `+${extendMinutes} min`
    const message = flowMode
      ? 'Break over — dive back into the flow whenever you\'re ready.'
      : 'Break over! Ready to focus?'
    const selected = await vscode.window.showInformationMessage(
      message,
      { modal },
      'Focus Again', extendLabel, 'Skip'
    )
    switch (selected) {
      case 'Focus Again': return 'START_FOCUS'
      case extendLabel:   return 'EXTEND'
      default:            return 'SKIP' // undefined (dismissed) also maps to SKIP
    }
  }
}
