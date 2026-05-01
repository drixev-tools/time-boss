import * as vscode from 'vscode'
import { SessionManager } from '../core/SessionManager'
import { SidebarPanel } from '../ui/SidebarPanel'
import { SessionPhase } from '../utils/enums'
import { logError } from '../utils/log'
import {
  COMMAND_START,
  COMMAND_PAUSE,
  COMMAND_SKIP,
  COMMAND_STOP,
  COMMAND_OPEN_PANEL,
  COMMAND_TOGGLE_FLOW_MODE,
  COMMAND_RESET_TODAY,
  COMMAND_RESET_ALL,
  COMMAND_TOGGLE_SALARY_CALCULATOR,
} from '../utils/constants'

/**
 * Registers all TimeBoss commands with the VS Code extension host.
 * Every command is a thin wrapper that delegates to SessionManager or SidebarPanel.
 * Invalid-state calls are silently ignored by the respective methods.
 *
 * @param context - The extension context to push disposables into.
 * @param sessionManager - Manages session lifecycle and state.
 * @param sidebar - The sidebar webview panel.
 */
export function registerCommands(
  context: vscode.ExtensionContext,
  sessionManager: SessionManager,
  sidebar: SidebarPanel,
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(COMMAND_START, () => {
      sessionManager.startFocus()
    }),

    vscode.commands.registerCommand(COMMAND_PAUSE, () => {
      // Toggle: resume if paused, otherwise pause
      if (sessionManager.getPhase() === SessionPhase.PAUSED) {
        sessionManager.resume()
      } else {
        sessionManager.pause()
      }
    }),

    vscode.commands.registerCommand(COMMAND_SKIP, () => {
      sessionManager.skipBreak()
    }),

    vscode.commands.registerCommand(COMMAND_STOP, () => {
      sessionManager.stop()
    }),

    vscode.commands.registerCommand(COMMAND_OPEN_PANEL, () => {
      sidebar.show()
    }),

    vscode.commands.registerCommand(COMMAND_TOGGLE_FLOW_MODE, () => {
      sessionManager.toggleFlowMode()
    }),

    vscode.commands.registerCommand(COMMAND_RESET_TODAY, async () => {
      const choice = await vscode.window.showWarningMessage(
        "Reset today's TimeBoss stats? This cannot be undone.",
        'Reset',
        'Cancel',
      )
      if (choice === 'Reset') {
        sessionManager.resetToday()
      }
    }),

    vscode.commands.registerCommand(COMMAND_RESET_ALL, async () => {
      const choice = await vscode.window.showWarningMessage(
        'Reset ALL TimeBoss history? This cannot be undone.',
        'Reset All',
        'Cancel',
      )
      if (choice === 'Reset All') {
        sessionManager.resetAll()
      }
    }),

    vscode.commands.registerCommand(COMMAND_TOGGLE_SALARY_CALCULATOR, async () => {
      const currentEnabled = sessionManager.getConfig().salaryCalculatorEnabled
      const newEnabled = !currentEnabled
      try {
        await vscode.workspace
          .getConfiguration('TimeBoss')
          .update('salaryCalculatorEnabled', newEnabled, vscode.ConfigurationTarget.Global)
        const label = newEnabled ? 'enabled' : 'disabled'
        vscode.window.showInformationMessage(`TimeBoss: Salary Calculator ${label}`)
      } catch (err) {
        logError('[TimeBoss] toggleSalaryCalculator error:', err)
      }
    }),
  )
}
