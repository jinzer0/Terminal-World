#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOST="${TW_SSH_HOST:-127.0.0.1}"
SSH_PORT="${TW_SSH_PORT:-2222}"
BRIDGE_PORT="${TW_BRIDGE_PORT:-4310}"
LOCAL_PORT_ONLY=0

source "$SCRIPT_DIR/mcp-options.sh"

usage() {
  cat <<'EOF'
Usage: status.sh [OPTIONS]

Check Terminal-World systemd --user service status and/or local listening ports.

Options:
  --host <host>         Target host for local port checks (default: 127.0.0.1)
  --local-port <port>   SSH port to probe locally (default: 2222)
  --ssh-port <port>     Alias for --local-port
  --bridge-port <port>  Local bridge port to probe (default: 4310)
  --mcp-http            Probe the optional MCP HTTP endpoint
  --mcp-host <host>     MCP HTTP host (default: 127.0.0.1)
  --mcp-port <port>     MCP HTTP port (default: 4311)
  -h, --help            Show this help message
EOF
}

require_value() {
  if [[ $# -lt 2 || -z "${2}" ]]; then
    echo "Error: option $1 requires a value" >&2
    exit 1
  fi
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --host)
      require_value "$@"
      HOST="$2"
      shift 2
      ;;
    --host=*)
      HOST="${1#*=}"
      shift
      ;;
    --local-port|--ssh-port)
      require_value "$@"
      SSH_PORT="$2"
      LOCAL_PORT_ONLY=1
      shift 2
      ;;
    --local-port=*|--ssh-port=*)
      SSH_PORT="${1#*=}"
      LOCAL_PORT_ONLY=1
      shift
      ;;
    --mcp-http)
      MCP_HTTP=1
      shift
      ;;
    --mcp-host)
      require_value "$@"
      MCP_HOST="$2"
      shift 2
      ;;
    --mcp-host=*)
      MCP_HOST="${1#*=}"
      shift
      ;;
    --mcp-port)
      require_value "$@"
      MCP_PORT="$2"
      shift 2
      ;;
    --mcp-port=*)
      MCP_PORT="${1#*=}"
      shift
      ;;
    --bridge-port)
      require_value "$@"
      BRIDGE_PORT="$2"
      shift 2
      ;;
    --bridge-port=*)
      BRIDGE_PORT="${1#*=}"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Error: unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

validate_mcp_options

check_tcp_port() {
  local label="$1"
  local host="$2"
  local port="$3"

  if command -v nc >/dev/null 2>&1; then
    if nc -z "$host" "$port" >/dev/null 2>&1; then
      echo "  $label ($host:$port): LISTENING"
      return 0
    fi
  elif command -v lsof >/dev/null 2>&1; then
    if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
      echo "  $label ($host:$port): LISTENING"
      return 0
    fi
  elif command -v ss >/dev/null 2>&1; then
    if ss -ltn "sport = :$port" 2>/dev/null | grep -q ":$port"; then
      echo "  $label ($host:$port): LISTENING"
      return 0
    fi
  elif command -v node >/dev/null 2>&1; then
    if node -e "const net=require('node:net');const s=net.createConnection({host:process.argv[1],port:Number(process.argv[2])},()=>{s.destroy();process.exit(0)});s.on('error',()=>process.exit(1));setTimeout(()=>process.exit(1),500);" "$host" "$port" >/dev/null 2>&1; then
      echo "  $label ($host:$port): LISTENING"
      return 0
    fi
  else
    echo "  $label ($host:$port): UNKNOWN (no nc/lsof/ss/node available)"
    return 0
  fi

  echo "  $label ($host:$port): NOT LISTENING"
}

check_systemd_unit() {
  local unit="$1"
  local state
  state="$(systemctl --user is-active "$unit" 2>/dev/null || true)"
  if [[ -z "$state" ]]; then
    state="not-found"
  fi
  echo "  $unit: $state"
  if [[ "$state" == "active" ]]; then
    systemctl --user status --no-pager --lines=5 "$unit" 2>/dev/null || true
  fi
}

echo "=== Terminal-World Status ==="
if command -v systemctl >/dev/null 2>&1; then
  echo "[systemd --user units]"
  check_systemd_unit "terminal-world-server.service"
  check_systemd_unit "terminal-world-oci-tunnel.service"
  if command -v loginctl >/dev/null 2>&1; then
    linger_state="$(loginctl show-user "${USER:-$(id -un)}" -p Linger --value 2>/dev/null || echo unknown)"
    echo "  linger (${USER:-$(id -un)}): $linger_state"
  fi
else
  echo "[systemd --user]"
  echo "  systemctl is unavailable in this environment (e.g. macOS or container); skipping unit checks."
fi

if [[ "$LOCAL_PORT_ONLY" == "1" ]] || ! command -v systemctl >/dev/null 2>&1; then
  echo "[local ports]"
  check_tcp_port "SSH TUI" "$HOST" "$SSH_PORT"
  check_tcp_port "HTTP Bridge" "$HOST" "$BRIDGE_PORT"
fi

if [[ "$MCP_HTTP" == "1" ]]; then
  case "$MCP_HOST" in
    0.0.0.0) MCP_HOST=127.0.0.1 ;;
    ::) MCP_HOST=::1 ;;
  esac
  if [[ "$MCP_HOST" == *:* ]]; then
    MCP_HOST="[$MCP_HOST]"
  fi
  url="http://$MCP_HOST:$MCP_PORT/mcp"
  # GET without a session exercises the endpoint without allocating a new session.
  if node --input-type=module - "$url" <<'NODE'
try {
  const response = await fetch(process.argv[2], { signal: AbortSignal.timeout(3000), redirect: 'error' });
  const body = await response.json();
  if (response.status !== 400 || body.jsonrpc !== '2.0' || body.error?.code !== -32000 ||
      !body.error.message.includes('Mcp-Session-Id')) process.exitCode = 1;
} catch {
  process.exitCode = 1;
}
NODE
  then
    echo "  MCP HTTP ($url): HEALTHY"
  else
    echo "  MCP HTTP ($url): UNHEALTHY" >&2
    exit 1
  fi
fi
