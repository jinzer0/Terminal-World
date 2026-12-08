// Ensure chalk / supports-color inside Ink AND resolveDesignTokens enable 24-bit Truecolor
// when running the SSH TUI server (`serve`) in the background (where the server process's
// own stdout may be redirected to a log file and TERM may be unset or 'dumb', even though
// every connected SSH client has a full-color interactive PTY).
if (process.argv.includes('serve') && !process.env.NO_COLOR) {
  process.env.FORCE_COLOR ??= '3';
  process.env.COLORTERM ??= 'truecolor';
  if (!process.env.TERM || process.env.TERM === 'dumb') {
    process.env.TERM = 'xterm-256color';
  }
}
