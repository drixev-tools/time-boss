import * as vscode from 'vscode'
import { setLogOutputChannel, logInfo, logError } from './utils/log'
import { TimerEngine } from './core/TimerEngine'
import { SessionManager } from './core/SessionManager'
import { ActivityDetector } from './core/ActivityDetector'
import { StorageService } from './data/StorageService'
import { TimeBossStatusBar } from './ui/StatusBarItem'
import { NotificationPanel } from './ui/NotificationPanel'
import { SidebarPanel } from './ui/SidebarPanel'
import { registerCommands } from './commands'
import { BreakType, SessionPhase, SessionType } from './utils/enums'
import { HISTORY_RETENTION_DAYS, IDLE_POLL_INTERVAL_MS } from './utils/constants'

/**
 * Called once when the extension activates.
 */
export function activate(context: vscode.ExtensionContext): void {
  const logOutput = vscode.window.createOutputChannel('TimeBoss')
  context.subscriptions.push(logOutput)
  setLogOutputChannel(logOutput)

  logInfo('[TimeBoss] Extension activated')

  const storage = new StorageService(context.globalState)
  storage.pruneOlderThan(HISTORY_RETENTION_DAYS)

  const config = storage.loadConfig()
  const timer = new TimerEngine()
  const sessionManager = new SessionManager(timer, storage, config)

  const detector = new ActivityDetector(
    config.idleThreshold * 1000,
    () => {
      if (sessionManager.getPhase() === SessionPhase.FOCUS) {
        sessionManager.pause()
      }
    },
    () => {
      if (sessionManager.getPhase() === SessionPhase.PAUSED) {
        sessionManager.resume()
      }
    },
    // Delegate scheduling to TimerEngine so setInterval stays within that class only
    // (CLAUDE.md #6 — Timer & Event Primitives).
    (cb) => timer.scheduleInterval(cb, IDLE_POLL_INTERVAL_MS)
  )

  if (config.activityDetectionEnabled) {
    detector.enable()
  }

  const statusBar = new TimeBossStatusBar(sessionManager)
  const notifications = new NotificationPanel()
  const sidebarPanel = new SidebarPanel(context, sessionManager, storage)
  // Activity bar "Focus Timer" view — id must match package.json `contributes.views` → `TimeBoss.panel`
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('TimeBoss.panel', sidebarPanel, {
      webviewOptions: { retainContextWhenHidden: true },
    })
  )

  // Wire break prompt — fires when a FOCUS session ends (only when flow mode is OFF)
  sessionManager.on('breakPrompt', (breakType: BreakType) => {
    // Use void IIFE so the async work is awaited internally while keeping the event
    // handler synchronous. Errors are caught here — never thrown from the handler.
    void (async (): Promise<void> => {
      try {
        // Read blockEditor directly from VS Code configuration at notification time so
        // the setting change takes effect without restarting the extension.
        // When blockEditor is enabled the user explicitly opted in to a modal
        // dialog that holds focus until they take action — this is intentional.
        // Note: breakPrompt is never emitted in flow mode (SessionManager suppresses it),
        // so blockEditor is always the raw user setting here.
        const useModal = vscode.workspace.getConfiguration('TimeBoss').get<boolean>('blockEditor', false)
        const cfg = sessionManager.getConfig()
        // extendMinutes comes from focusDuration so button label and extend amount match (FR-02 / FR-04).
        const extendMinutes = cfg.focusDuration
        // breakDurationMinutes is the upcoming break duration so the user knows what break
        // is coming before choosing an action (FR-15).
        const breakDurationMinutes =
          breakType === BreakType.LONG_BREAK ? cfg.longBreakDuration : cfg.shortBreakDuration
        const action = await notifications.showBreakPrompt(breakType, breakDurationMinutes, extendMinutes, useModal)
        switch (action) {
          case 'TAKE_BREAK': sessionManager.startBreak(breakType);          break
          case 'EXTEND':     sessionManager.extendSession(extendMinutes);   break
          case 'SKIP':       sessionManager.stop();                         break
        }
      } catch (err: unknown) {
        logError('[TimeBoss] breakPrompt handler error', err)
      }
    })()
  })

  // Wire focus prompt — fires when a BREAK session ends (only when flow mode is OFF)
  sessionManager.on('focusPrompt', (breakType: BreakType) => {
    void (async (): Promise<void> => {
      try {
        // Read blockEditor directly from VS Code configuration at notification time.
        // focusPrompt is never emitted in flow mode, so no flow-mode override is needed.
        const useModal = vscode.workspace.getConfiguration('TimeBoss').get<boolean>('blockEditor', false)
        // extendMinutes comes from the break duration that just ended (FR-07 / FR-09).
        const cfg = sessionManager.getConfig()
        const extendMinutes =
          breakType === BreakType.LONG_BREAK ? cfg.longBreakDuration : cfg.shortBreakDuration
        const action = await notifications.showFocusPrompt(extendMinutes, useModal)
        switch (action) {
          case 'START_FOCUS': sessionManager.startFocus();                  break
          case 'EXTEND':      sessionManager.extendSession(extendMinutes);  break
          case 'SKIP':        sessionManager.stop();                        break
        }
      } catch (err: unknown) {
        logError('[TimeBoss] focusPrompt handler error', err)
      }
    })()
  })

  // Wire flow session end — fires when any session ends while Flow Mode is ON.
  // Shows a soft no-button toast; blockEditor is ignored (forced false per FR-14).
  sessionManager.on('flowSessionEnd', (sessionType: SessionType, durationMs: number) => {
    void (async (): Promise<void> => {
      try {
        await notifications.showFlowModeToast(sessionType, durationMs)
      } catch (err: unknown) {
        logError('[TimeBoss] flowSessionEnd handler error', err)
      }
    })()
  })

  registerCommands(context, sessionManager, sidebarPanel)

  vscode.workspace.onDidChangeConfiguration(event => {
    if (event.affectsConfiguration('TimeBoss')) {
      const updated = storage.loadConfig()
      sessionManager.updateConfig(updated)

      const thresholdMs = updated.idleThreshold * 1000
      detector.updateThreshold(thresholdMs)

      if (updated.activityDetectionEnabled) {
        detector.enable()
      } else {
        detector.disable()
      }

      if (event.affectsConfiguration('TimeBoss.showInStatusBar')) {
        const show = vscode.workspace.getConfiguration('TimeBoss').get<boolean>('showInStatusBar', true)
        if (show) {
          statusBar.show()
        } else {
          statusBar.hide()
        }
      }
    }
  }, null, context.subscriptions)

  context.subscriptions.push(storage)
  context.subscriptions.push(detector)
  context.subscriptions.push(statusBar)
  context.subscriptions.push(sidebarPanel)
}

/**
 * Called when the extension is deactivated.
 * context.subscriptions handles disposal of all registered Disposables.
 */
export function deactivate(): void {
  // Intentionally empty — subscriptions handle cleanup
}
