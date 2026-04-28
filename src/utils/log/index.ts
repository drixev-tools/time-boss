import * as vscode from 'vscode'

let channel: vscode.OutputChannel | null = null

/** Registers the output channel used by all log functions. Must be called once in activate(). */
export function setLogOutputChannel(c: vscode.OutputChannel): void {
  channel = c
}

function formatUnknown(value: unknown): string {
  if (value instanceof Error) {
    return value.stack ?? value.message
  }
  return String(value)
}

/** Appends an informational message to the TimeBoss output channel. */
export function logInfo(message: string): void {
  channel?.appendLine(message)
}

/** Appends an error message (with optional error detail) to the TimeBoss output channel. */
export function logError(message: string, err?: unknown): void {
  if (!channel) {
    return
  }
  if (err !== undefined) {
    channel.appendLine(`${message} ${formatUnknown(err)}`)
  } else {
    channel.appendLine(message)
  }
}
