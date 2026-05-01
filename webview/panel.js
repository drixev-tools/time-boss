// TimeBoss Sidebar Panel — Frontend Logic
// Plain ES2020 only. No import/require. No framework.

/* global acquireVsCodeApi */
const vscode = acquireVsCodeApi()

// ─── SVG ring constants ──────────────────────────────────────────────────────
const RING_RADIUS = 70
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS // ≈ 439.82

// ─── DOM refs ────────────────────────────────────────────────────────────────
const ringProgressEl = document.getElementById('ringProgress')
const timerTextEl    = document.getElementById('timerText')
const phaseTextEl    = document.getElementById('phaseText')
const sessionDotsEl  = document.getElementById('sessionDots')
const modeChipsEl    = document.getElementById('modeChips')
const chipFocusEl    = document.getElementById('chipFocus')
const chipRestEl     = document.getElementById('chipRest')
const chipFlowEl     = document.getElementById('chipFlow')
const btnPlayPause   = document.getElementById('btnPlayPause')
const playPauseIcon  = document.getElementById('playPauseIcon')
const btnSkip        = document.getElementById('btnSkip')
const btnStop        = document.getElementById('btnStop')

// Stats
const statFocusTimeEl      = document.getElementById('statFocusTime')
const statSessionsEl       = document.getElementById('statSessions')
const statBreaksSkippedEl  = document.getElementById('statBreaksSkipped')
const statFocusPctEl       = document.getElementById('statFocusPct')

// Chart
const weekChartEl = document.getElementById('weekChart')

// Settings
const focusMinusEl  = document.getElementById('focusMinus')
const focusPlusEl   = document.getElementById('focusPlus')
const focusValueEl  = document.getElementById('focusValue')

const shortBreakMinusEl = document.getElementById('shortBreakMinus')
const shortBreakPlusEl  = document.getElementById('shortBreakPlus')
const shortBreakValueEl = document.getElementById('shortBreakValue')

const longBreakMinusEl = document.getElementById('longBreakMinus')
const longBreakPlusEl  = document.getElementById('longBreakPlus')
const longBreakValueEl = document.getElementById('longBreakValue')

const sessionsMinusEl = document.getElementById('sessionsMinus')
const sessionsPlusEl  = document.getElementById('sessionsPlus')
const sessionsValueEl = document.getElementById('sessionsValue')

const toggleAutoBreaksEl         = document.getElementById('toggleAutoBreaks')
const toggleAutoFocusEl          = document.getElementById('toggleAutoFocus')
const toggleActivityDetectionEl  = document.getElementById('toggleActivityDetection')
const toggleBlockEditorEl        = document.getElementById('toggleBlockEditor')
const toggleSalaryCalculatorEl   = document.getElementById('toggleSalaryCalculator')

// Earnings
const earningsSectionEl  = document.getElementById('earningsSection')
const earningsTodayEl    = document.getElementById('earningsToday')
const earningsMonthEl    = document.getElementById('earningsMonth')

// Salary settings
const salarySettingsEl      = document.getElementById('salarySettings')
const inputHourlyRateEl     = document.getElementById('inputHourlyRate')
const inputCurrencySymbolEl = document.getElementById('inputCurrencySymbol')

// ─── Local state ─────────────────────────────────────────────────────────────
/** @type {string} Current session phase — matches SessionPhase enum values */
let currentPhase = 'IDLE'
/** @type {boolean} Whether a session is running or paused (not IDLE/BREAK_PROMPT) */
let isRunning = false

// ─── Message listener ────────────────────────────────────────────────────────

window.addEventListener('message', function (event) {
  const message = event.data
  if (message.type === 'stateUpdate') {
    renderState(message.payload)
  } else if (message.type === 'configUpdate') {
    renderConfig(message.payload)
  }
})

// ─── Core render ─────────────────────────────────────────────────────────────

/**
 * Full render from a stateUpdate payload.
 * @param {object} state
 */
function renderState(state) {
  currentPhase = state.phase
  isRunning = state.phase !== 'IDLE' && state.phase !== 'BREAK_PROMPT'

  updateRing(state.progressRatio)
  updateRingColor(state.phase)
  updateTimerText(state.remainingMs, state.elapsedMs, state.flowTotalElapsedMs || 0, state.isFlowMode)
  updatePhaseText(state.phase)
  updateSessionDots(state.sessionIndex, state.totalSessions)
  updateModeChips(state.phase, state.isFlowMode)
  updateControls(state.phase)
  updateStats(state.todayStats)
  if (state.config) {
    renderConfig(state.config, state.isFlowMode)
  }
  if (state.weekStats) {
    renderWeekChart(state.weekStats)
  }
  renderEarnings(state)
}

/**
 * Update only config-related settings controls.
 * @param {object} config
 * @param {boolean} [isFlowMode]
 */
function renderConfig(config, isFlowMode) {
  if (!config) return
  if (focusValueEl)     focusValueEl.textContent     = String(config.focusDuration)
  if (shortBreakValueEl) shortBreakValueEl.textContent = String(config.shortBreakDuration)
  if (longBreakValueEl)  longBreakValueEl.textContent  = String(config.longBreakDuration)
  if (sessionsValueEl)   sessionsValueEl.textContent   = String(config.sessionsBeforeLongBreak)
  setToggle(toggleAutoBreaksEl,        config.autoStartBreaks)
  setToggle(toggleAutoFocusEl,         config.autoStartFocus)
  setToggle(toggleActivityDetectionEl, config.activityDetectionEnabled)
  // blockEditor is forced false (and its toggle disabled) while Flow Mode is ON (FR-14 §3).
  // When flow mode is ON the setting has no effect, so we show it as off and read-only.
  const flowActive = isFlowMode || false
  setToggle(toggleBlockEditorEl, flowActive ? false : config.blockEditor)
  setToggleDisabled(toggleBlockEditorEl, flowActive)

  setToggle(toggleSalaryCalculatorEl, config.salaryCalculatorEnabled || false)
  if (salarySettingsEl) {
    salarySettingsEl.hidden = !config.salaryCalculatorEnabled
  }
  if (inputHourlyRateEl && config.hourlyRate !== undefined) {
    inputHourlyRateEl.value = String(config.hourlyRate)
  }
  if (inputCurrencySymbolEl && config.currencySymbol !== undefined) {
    inputCurrencySymbolEl.value = String(config.currencySymbol)
  }
}

// ─── Ring ────────────────────────────────────────────────────────────────────

/**
 * @param {number} progressRatio — 0.0 (start) to 1.0 (complete)
 */
function updateRing(progressRatio) {
  if (!ringProgressEl) return
  const ratio = Math.max(0, Math.min(1, progressRatio))
  const offset = RING_CIRCUMFERENCE * (1 - ratio)
  ringProgressEl.style.strokeDasharray  = String(RING_CIRCUMFERENCE)
  ringProgressEl.style.strokeDashoffset = String(offset)
}

// ─── Ring color ───────────────────────────────────────────────────────────────

/**
 * Apply a secondary (break) accent color to the ring progress arc during break
 * sessions, and restore the default focus color otherwise.
 * @param {string} phase
 */
function updateRingColor(phase) {
  if (!ringProgressEl) return
  const isBreakPhase = phase === 'SHORT_BREAK' || phase === 'LONG_BREAK' || phase === 'BREAK_PROMPT'
  if (isBreakPhase) {
    ringProgressEl.classList.add('ring-break')
  } else {
    ringProgressEl.classList.remove('ring-break')
  }
}

// ─── Timer text ──────────────────────────────────────────────────────────────

/**
 * Update the timer display.
 * In Flow Mode the counter increments, showing the total accumulated time across all cycles
 * (flowTotalElapsedMs from past cycles + elapsedMs from the current live session).
 * Otherwise it counts down (remaining).
 * @param {number} remainingMs
 * @param {number} elapsedMs — elapsed time in the current session only
 * @param {number} flowTotalElapsedMs — total from all previously completed flow cycles (0 when not in flow mode)
 * @param {boolean} isFlowMode
 */
function updateTimerText(remainingMs, elapsedMs, flowTotalElapsedMs, isFlowMode) {
  if (!timerTextEl) return
  if (isFlowMode) {
    timerTextEl.textContent = formatElapsedMs(flowTotalElapsedMs + elapsedMs)
  } else {
    timerTextEl.textContent = formatMs(remainingMs)
  }
}

/**
 * Format milliseconds as MM:SS countdown (rounds up to avoid showing 00:00 prematurely).
 * @param {number} ms
 * @returns {string}
 */
function formatMs(ms) {
  const total = Math.ceil(ms / 1000)
  const m = Math.floor(total / 60).toString().padStart(2, '0')
  const s = (total % 60).toString().padStart(2, '0')
  return `${m}:${s}`
}

/**
 * Format milliseconds as an elapsed counter, flooring to avoid jumping ahead.
 * Outputs H:MM:SS when the total is >= 1 hour (e.g. "1:15:00"), MM:SS otherwise (e.g. "25:00").
 * @param {number} ms
 * @returns {string}
 */
function formatElapsedMs(ms) {
  const total = Math.floor(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60).toString().padStart(2, '0')
  const s = (total % 60).toString().padStart(2, '0')
  return h > 0 ? `${h}:${m}:${s}` : `${m}:${s}`
}

// ─── Phase text ──────────────────────────────────────────────────────────────

/** @param {string} phase */
function updatePhaseText(phase) {
  if (!phaseTextEl) return
  const labels = {
    IDLE: 'Ready',
    FOCUS: 'Focus',
    SHORT_BREAK: 'Short Break',
    LONG_BREAK: 'Long Break',
    FLOW: 'Flow',
    PAUSED: 'Paused',
    BREAK_PROMPT: 'Break?'
  }
  phaseTextEl.textContent = labels[phase] || phase
}

// ─── Session dots ─────────────────────────────────────────────────────────────

/**
 * @param {number} sessionIndex — 0-based index of the current session
 * @param {number} totalSessions — total sessions in the cycle
 */
function updateSessionDots(sessionIndex, totalSessions) {
  if (!sessionDotsEl) return
  sessionDotsEl.innerHTML = ''
  const total = Math.max(0, totalSessions)
  for (let i = 0; i < total; i++) {
    const dot = document.createElement('div')
    dot.className = 'dot'
    if (i < sessionIndex) {
      dot.classList.add('done')
    } else if (i === sessionIndex && currentPhase === 'FOCUS') {
      dot.classList.add('current')
    }
    sessionDotsEl.appendChild(dot)
  }
}

// ─── Mode chips ──────────────────────────────────────────────────────────────

/**
 * @param {string} phase
 * @param {boolean} isFlowMode
 */
function updateModeChips(phase, isFlowMode) {
  if (!chipFocusEl || !chipRestEl || !chipFlowEl) return

  chipFocusEl.classList.remove('active')
  chipRestEl.classList.remove('active')
  chipFlowEl.classList.remove('active')

  if (isFlowMode || phase === 'FLOW') {
    chipFlowEl.classList.add('active')
  } else if (phase === 'FOCUS' || phase === 'PAUSED') {
    chipFocusEl.classList.add('active')
  } else if (phase === 'SHORT_BREAK' || phase === 'LONG_BREAK' || phase === 'BREAK_PROMPT') {
    chipRestEl.classList.add('active')
  }
}

// ─── Controls ────────────────────────────────────────────────────────────────

/** @param {string} phase */
function updateControls(phase) {
  if (!btnPlayPause || !btnSkip || !btnStop || !playPauseIcon) return

  const isActive = phase !== 'IDLE' && phase !== 'BREAK_PROMPT'
  const isPaused = phase === 'PAUSED'
  const isBreak  = phase === 'SHORT_BREAK' || phase === 'LONG_BREAK'
  const isIdle   = phase === 'IDLE' || phase === 'BREAK_PROMPT'

  if (isIdle || isPaused) {
    // Show play triangle
    playPauseIcon.setAttribute('d', 'M4 2 L14 8 L4 14 Z')
  } else {
    // Show pause bars
    playPauseIcon.setAttribute('d', 'M4 2 L7 2 L7 14 L4 14 Z M9 2 L12 2 L12 14 L9 14 Z')
  }

  btnSkip.disabled = !isBreak
  btnStop.disabled = !isActive
}

// ─── Stats ────────────────────────────────────────────────────────────────────

/** @param {object} todayStats */
function updateStats(todayStats) {
  if (!todayStats) return

  if (statFocusTimeEl)     statFocusTimeEl.textContent     = formatDuration(todayStats.totalFocusMs || 0)
  if (statSessionsEl)      statSessionsEl.textContent      = String(todayStats.completedSessions || 0)
  if (statBreaksSkippedEl) statBreaksSkippedEl.textContent = String(todayStats.skippedBreaks || 0)

  if (statFocusPctEl) {
    const totalMs = (todayStats.totalFocusMs || 0) + (todayStats.totalBreakMs || 0)
    const pct = totalMs === 0 ? 0 : Math.round((todayStats.totalFocusMs / totalMs) * 100)
    statFocusPctEl.textContent = `${pct}%`
  }
}

/**
 * Format milliseconds as a human-readable duration (e.g. "2h 5m" or "45m").
 * @param {number} ms
 * @returns {string}
 */
function formatDuration(ms) {
  if (ms < 60000) return '0m'
  const hours   = Math.floor(ms / 3600000)
  const minutes = Math.floor((ms % 3600000) / 60000)
  if (hours === 0) return `${minutes}m`
  return `${hours}h ${minutes}m`
}

// ─── Earnings card ────────────────────────────────────────────────────────────

/**
 * Compute earnings from focus time and an hourly rate, rounded to 2 decimal places.
 * Returns 0 when either argument is zero or negative.
 * Mirrors the pure function in StatsAggregator.ts — no imports available in webview.
 * @param {number} focusMs
 * @param {number} hourlyRate
 * @returns {number}
 */
function computeEarningsJs(focusMs, hourlyRate) {
  if (focusMs <= 0 || hourlyRate <= 0) return 0
  return Math.round((focusMs / 3600000) * hourlyRate * 100) / 100
}

/**
 * Render (or hide) the earnings card.
 * Today earnings = (todayStats.totalFocusMs + elapsedMs if FOCUS) × rate.
 * Monthly earnings = (monthlyFocusMs + elapsedMs if FOCUS) × rate.
 * elapsedMs is only added when the current phase is FOCUS to keep the live counter accurate.
 * @param {object} state - Full stateUpdate payload.
 */
function renderEarnings(state) {
  if (!earningsSectionEl) return

  const config = state.config || {}
  const enabled = config.salaryCalculatorEnabled || false

  earningsSectionEl.hidden = !enabled
  if (!enabled) return

  const hourlyRate = config.hourlyRate || 0
  const symbol = config.currencySymbol || '$'
  // Add elapsed only during an active FOCUS phase so the figure ticks in real time
  const liveMs = state.phase === 'FOCUS' ? (state.elapsedMs || 0) : 0

  const todayFocusMs = (state.todayStats ? state.todayStats.totalFocusMs || 0 : 0) + liveMs
  const monthlyFocusMs = (state.monthlyFocusMs || 0) + liveMs

  const todayEarnings  = computeEarningsJs(todayFocusMs, hourlyRate)
  const monthEarnings  = computeEarningsJs(monthlyFocusMs, hourlyRate)

  if (earningsTodayEl)  earningsTodayEl.textContent  = `${symbol}${todayEarnings.toFixed(2)}`
  if (earningsMonthEl)  earningsMonthEl.textContent  = `${symbol}${monthEarnings.toFixed(2)}`
}

// ─── Week chart ───────────────────────────────────────────────────────────────

/**
 * @param {Array<{date: string, totalFocusMs: number}>} weekStats — newest first
 */
function renderWeekChart(weekStats) {
  if (!weekChartEl || !Array.isArray(weekStats)) return
  weekChartEl.innerHTML = ''

  const maxMs = weekStats.reduce((max, d) => Math.max(max, d.totalFocusMs || 0), 0)

  // Reverse so oldest is on the left
  const days = [...weekStats].reverse()

  days.forEach(function (day) {
    const wrap = document.createElement('div')
    wrap.className = 'chart-bar-wrap'

    const bar = document.createElement('div')
    const focusMs = day.totalFocusMs || 0
    const heightPct = maxMs === 0 ? 0 : (focusMs / maxMs) * 100
    bar.className = 'chart-bar' + (focusMs === 0 ? ' empty' : '')
    bar.style.height = `${Math.max(heightPct, 2)}%`
    bar.title = formatDuration(focusMs)

    const label = document.createElement('div')
    label.className = 'chart-label'
    const parts = day.date.split('-')
    if (parts.length === 3) {
      const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
      label.textContent = d.toLocaleDateString(undefined, { weekday: 'narrow' })
    } else {
      label.textContent = day.date.slice(-2)
    }

    wrap.appendChild(bar)
    wrap.appendChild(label)
    weekChartEl.appendChild(wrap)
  })
}

// ─── Settings interactions ────────────────────────────────────────────────────

/** Read current display values for all steppers. */
function currentConfig() {
  return {
    focusDuration:           Number(focusValueEl ? focusValueEl.textContent : 25),
    shortBreakDuration:      Number(shortBreakValueEl ? shortBreakValueEl.textContent : 5),
    longBreakDuration:       Number(longBreakValueEl ? longBreakValueEl.textContent : 15),
    sessionsBeforeLongBreak: Number(sessionsValueEl ? sessionsValueEl.textContent : 4),
    autoStartBreaks:         getToggle(toggleAutoBreaksEl),
    autoStartFocus:          getToggle(toggleAutoFocusEl),
    activityDetectionEnabled: getToggle(toggleActivityDetectionEl)
  }
}

/** @param {HTMLElement|null} el @returns {boolean} */
function getToggle(el) {
  if (!el) return false
  return el.getAttribute('aria-checked') === 'true'
}

/** @param {HTMLElement|null} el @param {boolean} value */
function setToggle(el, value) {
  if (!el) return
  el.setAttribute('aria-checked', value ? 'true' : 'false')
}

/**
 * Enable or disable a toggle button (read-only when disabled).
 * When disabled the button shows reduced opacity and ignores clicks.
 * @param {HTMLElement|null} el
 * @param {boolean} disabled
 */
function setToggleDisabled(el, disabled) {
  if (!el) return
  if (disabled) {
    el.setAttribute('disabled', 'true')
    el.setAttribute('aria-disabled', 'true')
  } else {
    el.removeAttribute('disabled')
    el.removeAttribute('aria-disabled')
  }
}

/** Send a config field update to the extension. @param {Partial<object>} partial */
function sendConfig(partial) {
  vscode.postMessage({ type: 'updateConfig', payload: partial })
}

// Stepper wiring — clamp within design bounds

function wireSteppers(minusEl, plusEl, valueEl, min, max, configKey) {
  if (minusEl) {
    minusEl.addEventListener('click', function () {
      const v = Math.max(min, Number(valueEl.textContent) - 1)
      valueEl.textContent = String(v)
      sendConfig({ [configKey]: v })
    })
  }
  if (plusEl) {
    plusEl.addEventListener('click', function () {
      const v = Math.min(max, Number(valueEl.textContent) + 1)
      valueEl.textContent = String(v)
      sendConfig({ [configKey]: v })
    })
  }
}

wireSteppers(focusMinusEl,      focusPlusEl,      focusValueEl,      5,  120, 'focusDuration')
wireSteppers(shortBreakMinusEl, shortBreakPlusEl, shortBreakValueEl, 5,  30,  'shortBreakDuration')
wireSteppers(longBreakMinusEl,  longBreakPlusEl,  longBreakValueEl,  5,  60,  'longBreakDuration')
wireSteppers(sessionsMinusEl,   sessionsPlusEl,   sessionsValueEl,   2,  8,   'sessionsBeforeLongBreak')

// Toggle wiring

function wireToggle(el, configKey) {
  if (!el) return
  el.addEventListener('click', function () {
    const newVal = !getToggle(el)
    setToggle(el, newVal)
    sendConfig({ [configKey]: newVal })
  })
}

wireToggle(toggleAutoBreaksEl,        'autoStartBreaks')
wireToggle(toggleAutoFocusEl,         'autoStartFocus')
wireToggle(toggleActivityDetectionEl, 'activityDetectionEnabled')
wireToggle(toggleBlockEditorEl,       'blockEditor')
wireToggle(toggleSalaryCalculatorEl,  'salaryCalculatorEnabled')

if (inputHourlyRateEl) {
  inputHourlyRateEl.addEventListener('change', function () {
    const v = Math.max(0, Number(inputHourlyRateEl.value) || 0)
    inputHourlyRateEl.value = String(v)
    sendConfig({ hourlyRate: v })
  })
}

if (inputCurrencySymbolEl) {
  inputCurrencySymbolEl.addEventListener('change', function () {
    sendConfig({ currencySymbol: inputCurrencySymbolEl.value })
  })
}

// ─── Control buttons ──────────────────────────────────────────────────────────

if (btnPlayPause) {
  btnPlayPause.addEventListener('click', function () {
    if (currentPhase === 'IDLE' || currentPhase === 'BREAK_PROMPT') {
      vscode.postMessage({ type: 'start' })
    } else if (currentPhase === 'PAUSED') {
      vscode.postMessage({ type: 'pause' }) // extension treats pause as toggle (pause/resume)
    } else {
      vscode.postMessage({ type: 'pause' })
    }
  })
}

if (btnSkip) {
  btnSkip.addEventListener('click', function () {
    vscode.postMessage({ type: 'skip' })
  })
}

if (btnStop) {
  btnStop.addEventListener('click', function () {
    vscode.postMessage({ type: 'stop' })
  })
}

// ─── Flow chip ───────────────────────────────────────────────────────────────

if (chipFlowEl) {
  chipFlowEl.addEventListener('click', function () {
    vscode.postMessage({ type: 'toggleFlowMode' })
  })
}

// ─── Boot ────────────────────────────────────────────────────────────────────

// Initialize ring to full circumference at offset 0 (empty = no progress)
if (ringProgressEl) {
  ringProgressEl.style.strokeDasharray  = String(RING_CIRCUMFERENCE)
  ringProgressEl.style.strokeDashoffset = String(RING_CIRCUMFERENCE)
}

// Notify extension that the webview is ready — triggers full stateUpdate
window.addEventListener('load', function () {
  vscode.postMessage({ type: 'ready' })
})

// Also send immediately (load may have already fired if script is deferred)
vscode.postMessage({ type: 'ready' })
