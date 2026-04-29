# Time Boss

A flexible Pomodoro-style focus timer built for developers inside Visual Studio Code. Stay in the zone, track your sessions, and let Time Boss handle the rhythm — without ever leaving your editor.

---

## What It Does

Time Boss runs a configurable Pomodoro cycle directly in VS Code:

1. **Focus session** — a countdown timer keeps you on task.
2. **Short break** — a brief rest between focus sessions.
3. **Long break** — a longer rest after a configurable number of focus sessions.
4. **Flow Mode** — skip all break prompts and session boundaries; the timer keeps counting so you stay in focus without interruption.

The timer lives in the **Activity Bar** sidebar and in the **Status Bar** at the bottom of the editor. Every action is available via the Command Palette.

---

## Getting Started

1. Install **Time Boss** from the VS Code Marketplace.
2. Click the **Time Boss icon** in the Activity Bar (left sidebar) to open the panel.
3. Press **Start Session** in the panel or run `TimeBoss: Start Session` from the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`).
4. The timer counts down. When the focus session ends, you receive a notification with options to take a break, extend yout times, or skip.

---

## Features

### Focus Timer
- Configurable focus duration (default: 25 minutes).
- Configurable short break (default: 5 minutes) and long break (default: 15 minutes).
- Configurable number of focus sessions before a long break (default: 4).
- Live countdown displayed in the sidebar panel and in the VS Code status bar.

### Session Controls
All controls are available in the sidebar panel and via the Command Palette:

| Command | Description |
|---|---|
| `TimeBoss: Start Session` | Start a new focus session |
| `TimeBoss: Pause / Resume` | Pause or resume the current session |
| `TimeBoss: Stop Session` | Stop and discard the current session |
| `TimeBoss: Skip Break` | Skip the current break and return to idle |
| `TimeBoss: Open Panel` | Open the Time Boss sidebar panel |
| `TimeBoss: Toggle Flow Mode` | Enable or disable Flow Mode |
| `TimeBoss: Reset Today's Stats` | Clear today's session history |
| `TimeBoss: Reset All Stats` | Clear all stored session history |

### Flow Mode
Enable Flow Mode to remove all session boundaries. The timer runs continuously without break prompts, letting you stay in a deep work state. Toggle it from the sidebar panel or via `TimeBoss: Toggle Flow Mode`.

### Activity Detection
Time Boss detects when you stop typing or interacting with the editor. After a configurable idle period (default: 120 seconds), the timer auto-pauses. When you return to the editor, the timer resumes automatically.

Activity detection can be disabled in settings if you prefer manual control.

### Break Notifications
When a session ends, a non-blocking notification appears (unless you want in the configuration `Block Editor`) with three options:
- **Take Break** — start the next break timer.
- **Extend `N` min** — add `N` minutes to the current session.
- **Skip** — return to idle without taking a break.

Optionally, enable **Block Editor** mode to show a modal dialog that stays visible until you take action — useful if you tend to dismiss notifications without noticing them.

### Stats Tracking
Time Boss records every completed session. The sidebar panel shows:
- Today's completed focus sessions and total focus time.
- Current session index in the Pomodoro cycle.

Stats persist across VS Code restarts and are stored locally on your machine.

---

## Configuration

Open VS Code Settings (`Ctrl+,` / `Cmd+,`) and search for **TimeBoss** to configure:

| Setting | Default | Description |
|---|---|---|
| `TimeBoss.focusDuration` | `25` | Focus session duration in minutes (5–120) |
| `TimeBoss.shortBreakDuration` | `5` | Short break duration in minutes (1–30) |
| `TimeBoss.longBreakDuration` | `15` | Long break duration in minutes (5–60) |
| `TimeBoss.sessionsBeforeLongBreak` | `4` | Focus sessions before a long break (2–8) |
| `TimeBoss.idleThreshold` | `120` | Seconds of inactivity before auto-pausing (30–600) |
| `TimeBoss.activityDetectionEnabled` | `true` | Auto-pause when idle |
| `TimeBoss.autoStartBreaks` | `false` | Automatically start break timers after a focus session |
| `TimeBoss.autoStartFocus` | `false` | Automatically start the next focus session after a break |
| `TimeBoss.flowModeEnabled` | `false` | Enable Flow Mode on startup |
| `TimeBoss.showInStatusBar` | `true` | Show timer countdown in the status bar |
| `TimeBoss.blockEditor` | `false` | Show a modal dialog for break prompts instead of a toast |

---

## License

See [LICENSE.md](./LICENSE.md) for terms of use.
