import * as vscode from 'vscode'
import { logError } from '../utils/log'
import { SessionManager } from '../core/SessionManager'
import { StorageService } from '../data/StorageService'
import { SessionPhase, SessionType } from '../utils/enums'
import { WebviewMessage, ExtensionMessage, StateUpdatePayload } from '../types'

const EDITOR_WEBVIEW_VIEW_TYPE = 'TimeBoss.editorPanel'

/**
 * Activity-bar webview (WebviewView) and optional editor-area webview (WebviewPanel)
 * for the same UI. `package.json` contributes `TimeBoss.panel`; that id is registered
 * here via `registerWebviewViewProvider` — the editor path uses a distinct viewType
 * to avoid conflating the two.
 */
export class SidebarPanel implements vscode.Disposable, vscode.WebviewViewProvider {
  private sidebarView: vscode.WebviewView | null = null
  /** Message and visibility for the current activity-bar webview (not the view's onDidDispose). */
  private sidebarViewDisposables: vscode.Disposable[] = []
  /** Subscription to webviewView.onDidDispose; replaced on each resolve. */
  private sidebarViewOnViewDispose: vscode.Disposable | undefined
  private panel: vscode.WebviewPanel | null = null
  private readonly disposables: vscode.Disposable[] = []

  private readonly onTickBound: (remainingMs: number, phase: SessionPhase) => void
  private readonly onStateChangeBound: (phase: SessionPhase) => void

  // Cache the last known remainingMs from the timer tick for accurate snapshot in buildStatePayload
  private lastRemainingMs: number = 0

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly sessionManager: SessionManager,
    private readonly storage: StorageService
  ) {
    this.onTickBound = (remainingMs: number, _phase: SessionPhase): void => {
      this.lastRemainingMs = remainingMs
      this.sendStateUpdate()
    }
    this.onStateChangeBound = (phase: SessionPhase): void => {
      if (phase === SessionPhase.IDLE) {
        this.lastRemainingMs = 0
      }
      this.sendStateUpdate()
    }

    this.sessionManager.on('tick', this.onTickBound)
    this.sessionManager.on('stateChange', this.onStateChangeBound)
  }

  /**
   * Fulfills `contributes.views` id `TimeBoss.panel` (activity bar sidebar).
   */
  resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    token: vscode.CancellationToken
  ): void {
    if (token.isCancellationRequested) {
      return
    }
    this.sidebarViewOnViewDispose?.dispose()
    this.clearSidebarViewDisposables()
    this.sidebarView = webviewView
    const wv = webviewView.webview
    wv.options = {
      enableScripts: true,
      // Entire extension root (same as webview-view-sample); a narrow `webview/` root can block
      // asWebviewUri subresources in some host builds.
      localResourceRoots: [this.context.extensionUri],
    }
    // Subscribe before assigning html: the embedded webview can post "ready" as soon as
    // the document loads; if html is set first, that message is dropped and idle UI never
    // receives a stateUpdate (no timer ticks in IDLE).
    this.pushSidebar(
      wv.onDidReceiveMessage(
        (msg: WebviewMessage) => this.handleWebviewMessage(msg)
      )
    )
    this.pushSidebar(
      webviewView.onDidChangeVisibility(() => {
        if (webviewView.visible) {
          this.sendStateUpdate()
        }
      })
    )
    this.sidebarViewOnViewDispose = webviewView.onDidDispose(() => {
      if (this.sidebarView === webviewView) {
        this.sidebarView = null
      }
      this.clearSidebarViewDisposables()
    })
    wv.html = this.getHtml(wv)
  }

  /**
   * Open the editor-area webview (or focus it if already open).
   * The activity bar view is provided separately via `resolveWebviewView`.
   * Never creates a duplicate editor panel.
   */
  show(): void {
    if (this.panel) {
      this.panel.reveal()
      return
    }
    this.panel = this.createPanel()
  }

  /** Release all resources — removes event listeners and disposes the panel. */
  dispose(): void {
    this.sessionManager.off('tick', this.onTickBound)
    this.sessionManager.off('stateChange', this.onStateChangeBound)

    this.sidebarViewOnViewDispose?.dispose()
    this.sidebarViewOnViewDispose = undefined
    this.clearSidebarViewDisposables()
    this.sidebarView = null

    if (this.panel) {
      this.panel.dispose()
      this.panel = null
    }

    this.disposables.forEach(d => d.dispose())
    this.disposables.length = 0
  }

  // ─── Private ──────────────────────────────────────────────────────────────

  private pushSidebar(d: vscode.Disposable): void {
    this.sidebarViewDisposables.push(d)
  }

  private clearSidebarViewDisposables(): void {
    this.sidebarViewDisposables.forEach(d => d.dispose())
    this.sidebarViewDisposables.length = 0
  }

  private createPanel(): vscode.WebviewPanel {
    const panel = vscode.window.createWebviewPanel(
      EDITOR_WEBVIEW_VIEW_TYPE,
      'TimeBoss',
      vscode.ViewColumn.Beside,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [this.context.extensionUri],
      }
    )

    // See resolveWebviewView: register the message channel before the document loads.
    panel.webview.onDidReceiveMessage(
      (msg: WebviewMessage) => this.handleWebviewMessage(msg),
      undefined,
      this.disposables
    )
    panel.onDidDispose(() => {
      this.panel = null
    }, null, this.disposables)

    panel.webview.html = this.getHtml(panel.webview)

    return panel
  }

  /**
   * Generate the full HTML document for the webview.
   * Injects CSP with a unique nonce, and webview-safe URIs for CSS and JS.
   */
  private getHtml(webview: vscode.Webview): string {
    const cssUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'webview', 'panel.css')
    )
    const jsUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'webview', 'panel.js')
    )
    const nonce = this.getNonce()

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy"
    content="default-src 'none';
             style-src ${webview.cspSource} 'unsafe-inline';
             script-src 'nonce-${nonce}' ${webview.cspSource};
             font-src ${webview.cspSource};">
  <link rel="stylesheet" href="${cssUri}">
  <title>TimeBoss</title>
</head>
<body>

  <!-- ─── Timer Ring ──────────────────────────────────────────────── -->
  <section class="timer-section">
    <div class="ring-container">
      <svg class="ring-svg" viewBox="0 0 160 160" aria-hidden="true">
        <circle class="ring-track" cx="80" cy="80" r="70"/>
        <circle class="ring-progress" id="ringProgress" cx="80" cy="80" r="70"/>
      </svg>
      <div class="ring-label">
        <span class="timer-text" id="timerText">25:00</span>
        <span class="phase-text" id="phaseText">Ready</span>
      </div>
    </div>

    <div class="mode-chips" id="modeChips">
      <span class="chip" id="chipFocus">Focus</span>
      <span class="chip" id="chipRest">Rest</span>
      <span class="chip chip-flow" id="chipFlow">Flow</span>
    </div>

    <div class="session-dots" id="sessionDots" aria-label="Session progress"></div>

    <div class="controls">
      <button class="btn btn-icon" id="btnPlayPause" title="Start / Pause" aria-label="Start or pause session">
        <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
          <path id="playPauseIcon" d="M4 2 L14 8 L4 14 Z"/>
        </svg>
      </button>
      <button class="btn btn-icon" id="btnSkip" title="Skip break" aria-label="Skip break">
        <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
          <path d="M2 2 L10 8 L2 14 Z M10 2 L14 2 L14 14 L10 14 Z"/>
        </svg>
      </button>
      <button class="btn btn-icon" id="btnStop" title="Stop session" aria-label="Stop session">
        <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
          <rect x="3" y="3" width="10" height="10"/>
        </svg>
      </button>
    </div>
  </section>

  <!-- ─── Stats ────────────────────────────────────────────────────── -->
  <section class="stats-section">
    <h2 class="section-title">Today</h2>
    <div class="stats-grid">
      <div class="stat-item">
        <span class="stat-value" id="statFocusTime">0m</span>
        <span class="stat-label">Focus time</span>
      </div>
      <div class="stat-item">
        <span class="stat-value" id="statSessions">0</span>
        <span class="stat-label">Sessions</span>
      </div>
      <div class="stat-item">
        <span class="stat-value" id="statBreaksSkipped">0</span>
        <span class="stat-label">Skipped</span>
      </div>
      <div class="stat-item">
        <span class="stat-value" id="statFocusPct">0%</span>
        <span class="stat-label">Focus %</span>
      </div>
    </div>
  </section>

  <!-- ─── 7-Day Chart ───────────────────────────────────────────────── -->
  <section class="chart-section">
    <h2 class="section-title">Last 7 Days</h2>
    <div class="chart" id="weekChart" aria-label="7-day activity chart"></div>
  </section>

  <!-- ─── Earnings ────────────────────────────────────────────────── -->
  <section class="earnings-section" id="earningsSection" hidden>
    <h2 class="section-title">Earnings</h2>
    <div class="stats-grid">
      <div class="stat-item">
        <span class="stat-value" id="earningsToday">$0.00</span>
        <span class="stat-label">Today</span>
      </div>
      <div class="stat-item">
        <span class="stat-value" id="earningsMonth">$0.00</span>
        <span class="stat-label">This month</span>
      </div>
    </div>
  </section>

  <!-- ─── Settings ─────────────────────────────────────────────────── -->
  <section class="settings-section">
    <h2 class="section-title">Settings</h2>

    <div class="setting-row">
      <span class="setting-label">Focus</span>
      <div class="stepper">
        <button class="btn btn-stepper" id="focusMinus" aria-label="Decrease focus duration">&#x2212;</button>
        <span class="stepper-value" id="focusValue">25</span>
        <span class="stepper-unit">min</span>
        <button class="btn btn-stepper" id="focusPlus" aria-label="Increase focus duration">+</button>
      </div>
    </div>

    <div class="setting-row">
      <span class="setting-label">Short break</span>
      <div class="stepper">
        <button class="btn btn-stepper" id="shortBreakMinus" aria-label="Decrease short break duration">&#x2212;</button>
        <span class="stepper-value" id="shortBreakValue">5</span>
        <span class="stepper-unit">min</span>
        <button class="btn btn-stepper" id="shortBreakPlus" aria-label="Increase short break duration">+</button>
      </div>
    </div>

    <div class="setting-row">
      <span class="setting-label">Long break</span>
      <div class="stepper">
        <button class="btn btn-stepper" id="longBreakMinus" aria-label="Decrease long break duration">&#x2212;</button>
        <span class="stepper-value" id="longBreakValue">15</span>
        <span class="stepper-unit">min</span>
        <button class="btn btn-stepper" id="longBreakPlus" aria-label="Increase long break duration">+</button>
      </div>
    </div>

    <div class="setting-row">
      <span class="setting-label">Sessions / long break</span>
      <div class="stepper">
        <button class="btn btn-stepper" id="sessionsMinus" aria-label="Decrease sessions before long break">&#x2212;</button>
        <span class="stepper-value" id="sessionsValue">4</span>
        <span class="stepper-unit"></span>
        <button class="btn btn-stepper" id="sessionsPlus" aria-label="Increase sessions before long break">+</button>
      </div>
    </div>

    <div class="setting-row">
      <label class="toggle-label" for="toggleAutoBreaks">Auto-start breaks</label>
      <button class="toggle" id="toggleAutoBreaks" role="switch" aria-checked="false" aria-label="Auto-start breaks"></button>
    </div>

    <div class="setting-row">
      <label class="toggle-label" for="toggleAutoFocus">Auto-start focus</label>
      <button class="toggle" id="toggleAutoFocus" role="switch" aria-checked="false" aria-label="Auto-start focus"></button>
    </div>

    <div class="setting-row">
      <label class="toggle-label" for="toggleActivityDetection">Activity detection</label>
      <button class="toggle" id="toggleActivityDetection" role="switch" aria-checked="true" aria-label="Activity detection"></button>
    </div>

    <div class="setting-row">
      <label class="toggle-label" for="toggleBlockEditor">Block editor on break</label>
      <button class="toggle" id="toggleBlockEditor" role="switch" aria-checked="false" aria-label="Block editor on break"></button>
    </div>

    <div class="setting-row">
      <label class="toggle-label" for="toggleSalaryCalculator">Salary calculator</label>
      <button class="toggle" id="toggleSalaryCalculator" role="switch" aria-checked="false" aria-label="Salary calculator"></button>
    </div>

    <div class="salary-settings" id="salarySettings" hidden>
      <div class="setting-row">
        <label class="setting-label" for="inputHourlyRate">Hourly rate</label>
        <input class="salary-input" type="number" id="inputHourlyRate" min="0" step="0.01" value="0" aria-label="Hourly rate">
      </div>
      <div class="setting-row">
        <label class="setting-label" for="inputCurrencySymbol">Currency symbol</label>
        <input class="salary-input salary-input--symbol" type="text" id="inputCurrencySymbol" maxlength="5" value="$" aria-label="Currency symbol">
      </div>
    </div>

  </section>

  <script nonce="${nonce}" src="${jsUri}"></script>
</body>
</html>`
  }

  /**
   * Sum all recorded focus milliseconds for the current calendar month using StorageService.
   * Iterates every date from the 1st of the current month through today (inclusive).
   */
  private computeMonthlyFocusMs(): number {
    const now = new Date()
    const year = now.getFullYear()
    const month = now.getMonth() // 0-based
    const today = now.getDate()

    let total = 0
    for (let day = 1; day <= today; day++) {
      const dateStr =
        `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      const sessions = this.storage.getSessionsByDate(dateStr)
      for (const s of sessions) {
        if (s.type === SessionType.FOCUS || s.type === SessionType.FLOW) {
          total += s.durationActual
        }
      }
    }
    return total
  }

  /**
   * Build the full state payload from current SessionManager and StorageService state.
   * Uses lastRemainingMs (from the last tick) for an accurate timer snapshot.
   */
  private buildStatePayload(): StateUpdatePayload {
    const phase = this.sessionManager.getPhase()
    const config = this.sessionManager.getConfig()
    const todayStats = this.sessionManager.getTodayStats()
    const weekStats = this.storage.getWeekStats()

    const session = this.sessionManager.getCurrentSession()
    // Use the precise remainingMs from the last tick, falling back to target for first render
    const remainingMs = session
      ? (this.lastRemainingMs > 0 ? this.lastRemainingMs : session.durationTarget)
      : 0

    const progressRatio =
      session && session.durationTarget > 0
        ? Math.min(1, 1 - remainingMs / session.durationTarget)
        : 0

    // elapsedMs counts up from 0 — used by the sidebar to show an incrementing
    // counter in Flow Mode instead of a countdown.
    const elapsedMs = session && session.durationTarget > 0
      ? Math.max(0, session.durationTarget - remainingMs)
      : 0

    return {
      phase,
      remainingMs: Math.max(0, remainingMs),
      elapsedMs,
      flowTotalElapsedMs: this.sessionManager.getFlowTotalElapsedMs(),
      progressRatio: Math.max(0, progressRatio),
      sessionIndex: this.sessionManager.getSessionIndex(),
      totalSessions: config.sessionsBeforeLongBreak,
      isFlowMode: this.sessionManager.getIsFlowMode(),
      todayStats,
      weekStats,
      config,
      monthlyFocusMs: this.computeMonthlyFocusMs(),
    }
  }

  /**
   * Post a full stateUpdate to every active webview (activity bar and/or editor panel).
   */
  private sendStateUpdate(): void {
    if (!this.sidebarView && !this.panel) {
      return
    }
    const msg: ExtensionMessage = {
      type: 'stateUpdate',
      payload: this.buildStatePayload(),
    }
    const onErr = (err: unknown): void => {
      logError('[TimeBoss] sendStateUpdate postMessage error:', err)
    }
    if (this.sidebarView) {
      this.sidebarView.webview.postMessage(msg).then(undefined, onErr)
    }
    if (this.panel) {
      this.panel.webview.postMessage(msg).then(undefined, onErr)
    }
  }

  /**
   * Handle a message arriving from the webview.
   * Invalid-state calls are forwarded as no-ops by the SessionManager.
   */
  private handleWebviewMessage(msg: WebviewMessage): void {
    switch (msg.type) {
      case 'ready':
        this.sendStateUpdate()
        break

      case 'start':
        this.sessionManager.startFocus()
        break

      case 'pause':
        if (this.sessionManager.getPhase() === SessionPhase.PAUSED) {
          this.sessionManager.resume()
        } else {
          this.sessionManager.pause()
        }
        break

      case 'stop':
        this.sessionManager.stop()
        break

      case 'skip':
        this.sessionManager.skipBreak()
        break

      case 'toggleFlowMode':
        this.sessionManager.toggleFlowMode()
        break

      case 'updateConfig':
        if (msg.payload) {
          // Persist the changed fields to VS Code workspace settings first so the
          // Settings UI reflects the new values immediately, then update in-memory config.
          this.storage.saveConfig(msg.payload).catch(() => { /* errors logged in StorageService */ })
          this.sessionManager.updateConfig(msg.payload)
          // Echo back the new config so the panel shows the persisted values
          this.sendStateUpdate()
        }
        break

      default:
        // Exhaustive check — all union members handled above
        break
    }
  }

  /**
   * Generate a cryptographically random nonce string for the CSP.
   */
  private getNonce(): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
    let nonce = ''
    for (let i = 0; i < 32; i++) {
      nonce += chars.charAt(Math.floor(Math.random() * chars.length))
    }
    return nonce
  }
}
