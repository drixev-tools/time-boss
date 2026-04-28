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
   * Presents three choices: "Take Break", "+5 min", and "Skip".
   * Dismissing the notification (Escape or clicking away) maps to 'SKIP'
   * to satisfy the non-intrusive philosophy — no forced action.
   *
   * When `modal` is `true` the dialog blocks the editor until the user picks an
   * option. This is an explicit user opt-in via the "Block editor on break" setting
   * (`UserConfig.blockEditor`) and is the only acceptable use of a modal dialog in
   * this extension.
   *
   * @param breakType The type of break recommended (SHORT_BREAK or LONG_BREAK).
   * @param modal Whether to show a blocking modal dialog (user opt-in only). Default: false.
   * @returns The action chosen by the user.
   */
  async showBreakPrompt(breakType: BreakType, modal = false): Promise<BreakAction> {
    const label = breakType === BreakType.LONG_BREAK ? '15 min break' : '5 min break'
    const selected = await vscode.window.showInformationMessage(
      `Focus session complete! Time for a ${label}.`,
      { modal },
      'Take Break', '+5 min', 'Skip'
    )
    switch (selected) {
      case 'Take Break': return 'TAKE_BREAK'
      case '+5 min':     return 'EXTEND_5'
      default:           return 'SKIP' // undefined (dismissed) also maps to SKIP
    }
  }

  /**
   * Show a focus prompt notification after a BREAK session ends.
   *
   * Presents three choices: "Focus Again", "+5 min", and "Skip".
   * Dismissing the notification (Escape or clicking away) maps to 'SKIP'
   * to satisfy the non-intrusive philosophy.
   *
   * When `modal` is `true` the dialog blocks the editor until the user picks an
   * option. This is an explicit user opt-in via the "Block editor on break" setting
   * (`UserConfig.blockEditor`) and is the only acceptable use of a modal dialog in
   * this extension.
   *
   * @param modal Whether to show a blocking modal dialog (user opt-in only). Default: false.
   * @returns The action chosen by the user.
   */
  async showFocusPrompt(modal = false): Promise<FocusAction> {
    const selected = await vscode.window.showInformationMessage(
      'Break over! Ready to focus?',
      { modal },
      'Focus Again', '+5 min', 'Skip'
    )
    switch (selected) {
      case 'Focus Again': return 'START_FOCUS'
      case '+5 min':      return 'EXTEND_5'
      default:            return 'SKIP' // undefined (dismissed) also maps to SKIP
    }
  }
}
