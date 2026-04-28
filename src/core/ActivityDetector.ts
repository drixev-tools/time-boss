import * as vscode from 'vscode'

/**
 * Watches VS Code workspace and window events to detect developer activity.
 * Fires `onIdle` exactly once when the user has been inactive for `idleThresholdMs`.
 * Fires `onActive` exactly once when activity resumes after an idle period.
 * Idle poll scheduling is injected via `pollScheduler` so all `setInterval` calls
 * remain inside `TimerEngine` per the CLAUDE.md Timer & Event Primitives rule.
 */
export class ActivityDetector implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = []
  private idleThresholdMs: number
  private readonly onIdleCallback: () => void
  private readonly onActiveCallback: () => void
  private readonly pollScheduler: (callback: () => void) => { dispose(): void }
  private lastActivityAt: number = Date.now()
  private isIdle: boolean = false
  private pollHandle: { dispose(): void } | null = null

  constructor(
    idleThresholdMs: number,
    onIdle: () => void,
    onActive: () => void,
    pollScheduler: (callback: () => void) => { dispose(): void }
  ) {
    this.idleThresholdMs = idleThresholdMs
    this.onIdleCallback = onIdle
    this.onActiveCallback = onActive
    this.pollScheduler = pollScheduler
  }

  /** Start listening for VS Code events and polling for idle state. */
  enable(): void {
    if (this.pollHandle !== null) {
      return
    }

    this.lastActivityAt = Date.now()
    this.isIdle = false

    this.disposables.push(
      vscode.workspace.onDidChangeTextDocument(() => this.recordActivity())
    )
    this.disposables.push(
      vscode.window.onDidChangeActiveTextEditor(editor => {
        if (editor) {
          this.recordActivity()
        }
      })
    )
    this.disposables.push(
      vscode.window.onDidChangeWindowState(state => {
        if (state.focused) {
          this.recordActivity()
        }
      })
    )

    // Scheduling is delegated to the injected pollScheduler so that setInterval
    // remains solely within TimerEngine (CLAUDE.md #6 — Timer & Event Primitives).
    this.pollHandle = this.pollScheduler(() => this.checkIdleState())
  }

  /** Stop listening for VS Code events and cancel the idle poll. */
  disable(): void {
    if (this.pollHandle !== null) {
      this.pollHandle.dispose()
      this.pollHandle = null
    }

    this.disposables.forEach(d => d.dispose())
    this.disposables.length = 0
    this.isIdle = false
  }

  /**
   * Update the idle threshold. Takes effect on the next poll cycle.
   */
  updateThreshold(ms: number): void {
    this.idleThresholdMs = ms
  }

  /** Equivalent to `disable()`. */
  dispose(): void {
    this.disable()
  }

  private recordActivity(): void {
    this.lastActivityAt = Date.now()
    if (this.isIdle) {
      this.isIdle = false
      this.onActiveCallback()
    }
  }

  private checkIdleState(): void {
    const idleDuration = Date.now() - this.lastActivityAt
    if (idleDuration >= this.idleThresholdMs && !this.isIdle) {
      this.isIdle = true
      this.onIdleCallback()
    }
  }
}
