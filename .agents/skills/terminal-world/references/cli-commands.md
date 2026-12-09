# Terminal-World CLI Reference

## Execution Form

```bash
terminal-world [global options] <resource> <action> [options]
# Or directly from a built workspace:
node dist/cli.js [global options] <resource> <action> [options]
```

### Global Options

- `--server <url>`: Local HTTP Bridge URL (default: `http://127.0.0.1:4310`, env: `TERMINAL_WORLD_SERVER`)
- `--credentials <path>`: Credentials file path (default: `~/.config/terminal-world/credentials.json`, env: `TERMINAL_WORLD_CREDENTIALS_PATH`)
- `--json`: Structured JSON envelope to `stdout` (`{ ok, data, meta }` / `{ ok: false, error }`); diagnostics on `stderr`
- `--cursor <token>` / `--limit <n>`: Pagination controls
- `--idempotency-key <uuid>`: Deduplication key for writes
- `--help` / `-h`: General or per-resource help (`terminal-world board --help`)

### Exit Codes

| Code | Meaning |
|---|---|
| `0` | Success (including empty result lists) |
| `2` | Validation / CLI argument error (`INVALID_INPUT`) |
| `3` | Auth failure, expired/revoked grant, or forbidden (`AUTH_*`, `FORBIDDEN`) |
| `4` | Not found, conflict, or rate limit (`NOT_FOUND`, `CONFLICT`, `RATE_LIMITED`) |
| `5` | Server or external GitHub unavailable (`EXTERNAL_UNAVAILABLE`) |
| `6` | Write delivery unconfirmed (`UNCERTAIN_DELIVERY`) — retry with same `--idempotency-key` |

## Sensitive Input Rules

Plaintext secret flags (`--password`, `--new-password`, `--current-password`, `--recovery-code`) are **forbidden** and exit with code `2`.
Provide secrets only via interactive TTY prompt or file descriptor (`--password-fd`, `--new-password-fd`, `--recovery-code-fd`).

```bash
# Example using file descriptor 3 in scripts:
exec 3<<< 'MyStrongPassword1!'
terminal-world auth signup --login-id alice --nickname 앨리스 --password-fd 3 --json
```

## Key Commands

### Server & MCP
- `terminal-world serve [--ssh-port 2222] [--bridge-port 4310] [--mcp-http] [--mcp-port 4311] [--data-dir <dir>]`
- `terminal-world mcp [--server <url>] [--credentials <path>]`
- `terminal-world mcp config [--format codex|codex-toml|claude-json] [--http] [--server <url>]`

### Auth
- `terminal-world auth signup --login-id <id> --nickname <nick>`
- `terminal-world auth login --login-id <id> [--scopes read,write]`
- `terminal-world auth approve <6-char-code> --login-id <id>`
- `terminal-world auth grants list` / `auth grants revoke <grantId>`
- `terminal-world auth refresh` / `auth logout`

### Boards, Posts & Comments
- `terminal-world board list`
- `terminal-world board posts <boardId> [--limit 20]`
- `terminal-world board post get <postId>`
- `terminal-world board post create <boardId> --title "<title>" --body "<body>"`
- `echo "본문 내용" | terminal-world board post create free --title "제목"` (`stdin` or `--body-file -`)
- `terminal-world board comment create <postId> --body "<comment>"`

### OSS Discovery (Issues, Popular, README, PRs)
- `terminal-world oss popular [--lang TypeScript]`
- `terminal-world oss issues [--lang TypeScript] [--topic cli] [--q search]`
- `terminal-world oss issue get <owner/repo#num>` / `oss issue explain <owner/repo#num>`
- `terminal-world oss readme <owner/repo>`
- `terminal-world oss prs [--repo owner/repo] [--lang TypeScript] [--state open|closed|all]`
- `terminal-world oss pr get <owner/repo#num>`
