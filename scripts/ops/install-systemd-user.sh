#!/usr/bin/env bash
set -euo pipefail

# Disable bash 5.2+ '&' expansion in ${var//pat/rep} if present.
shopt -u patsub_replacement 2>/dev/null || true

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_APP_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"

APP_DIR="${TW_APP_DIR:-$DEFAULT_APP_DIR}"
DATA_DIR="${TW_DATA_DIR:-}"
NODE_BIN="${TW_NODE_BIN:-$(command -v node || echo /usr/bin/node)}"
SSH_HOST="${TW_SSH_HOST:-127.0.0.1}"
SSH_PORT="${TW_SSH_PORT:-2222}"
BRIDGE_HOST="${TW_BRIDGE_HOST:-127.0.0.1}"
BRIDGE_PORT="${TW_BRIDGE_PORT:-4310}"
UNIT_DIR="${TW_UNIT_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user}"
WITH_TUNNEL="${TW_WITH_TUNNEL:-0}"
OCI_HOST="${TW_OCI_HOST:-}"
OCI_USER="${TW_OCI_USER:-ubuntu}"
OCI_KEY="${TW_OCI_KEY:-$HOME/.ssh/id_ed25519}"
REMOTE_BIND_HOST="${TW_REMOTE_BIND_HOST:-0.0.0.0}"
REMOTE_PORT="${TW_REMOTE_PORT:-2222}"
MEMORY_MAX="${TW_MEMORY_MAX:-512M}"
ENABLE_LINGER="${TW_ENABLE_LINGER:-0}"
DRY_RUN="${TW_DRY_RUN:-0}"

source "$SCRIPT_DIR/mcp-options.sh"

usage() {
  cat <<'EOF'
Usage: install-systemd-user.sh [OPTIONS]

Render and install Terminal-World systemd --user service units.

Options:
  --app-dir <path>           Application directory (default: repo root)
  --data-dir <path>          SQLite & host-key data directory (default: <app-dir>/.terminal-world-data)
  --node-bin <path>          Node.js binary path (default: $(command -v node))
  --ssh-host <host>          SSH bind host (default: 127.0.0.1)
  --ssh-port <port>          SSH bind port (default: 2222)
  --bridge-host <host>       Local HTTP bridge bind host (default: 127.0.0.1)
  --bridge-port <port>       Local HTTP bridge bind port (default: 4310)
  --mcp-http                 Enable the optional MCP HTTP endpoint
  --mcp-host <host>          MCP HTTP host (default: 127.0.0.1)
  --mcp-port <port>          MCP HTTP port (default: 4311)
  --memory-max <size>        Server memory cap in bytes or K/M/G/T (default: 512M)
  --enable-linger            Keep the user manager running after logout and at boot
  --unit-dir <path>          systemd --user unit output directory
  --with-tunnel              Also render/install terminal-world-oci-tunnel.service
  --oci-host <host>          OCI bastion/relay host (required with --with-tunnel)
  --oci-user <user>          OCI SSH user (default: ubuntu)
  --oci-key <path>           SSH private key for OCI tunnel (default: ~/.ssh/id_ed25519)
  --remote-bind-host <host>  Remote tunnel bind address on OCI host (default: 0.0.0.0)
  --remote-port <port>       Remote tunnel port on OCI host (default: 2222)
  --dry-run                  Write units only, skipping loginctl and systemctl
  -h, --help                 Show this help message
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
    --app-dir)
      require_value "$@"
      APP_DIR="$2"
      shift 2
      ;;
    --app-dir=*)
      APP_DIR="${1#*=}"
      shift
      ;;
    --data-dir)
      require_value "$@"
      DATA_DIR="$2"
      shift 2
      ;;
    --data-dir=*)
      DATA_DIR="${1#*=}"
      shift
      ;;
    --node-bin)
      require_value "$@"
      NODE_BIN="$2"
      shift 2
      ;;
    --node-bin=*)
      NODE_BIN="${1#*=}"
      shift
      ;;
    --ssh-host)
      require_value "$@"
      SSH_HOST="$2"
      shift 2
      ;;
    --ssh-host=*)
      SSH_HOST="${1#*=}"
      shift
      ;;
    --ssh-port)
      require_value "$@"
      SSH_PORT="$2"
      shift 2
      ;;
    --ssh-port=*)
      SSH_PORT="${1#*=}"
      shift
      ;;
    --bridge-host)
      require_value "$@"
      BRIDGE_HOST="$2"
      shift 2
      ;;
    --bridge-host=*)
      BRIDGE_HOST="${1#*=}"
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
    --memory-max)
      require_value "$@"
      MEMORY_MAX="$2"
      shift 2
      ;;
    --memory-max=*)
      MEMORY_MAX="${1#*=}"
      shift
      ;;
    --enable-linger)
      ENABLE_LINGER=1
      shift
      ;;
    --unit-dir)
      require_value "$@"
      UNIT_DIR="$2"
      shift 2
      ;;
    --unit-dir=*)
      UNIT_DIR="${1#*=}"
      shift
      ;;
    --with-tunnel)
      WITH_TUNNEL=1
      shift
      ;;
    --oci-host)
      require_value "$@"
      OCI_HOST="$2"
      shift 2
      ;;
    --oci-host=*)
      OCI_HOST="${1#*=}"
      shift
      ;;
    --oci-user)
      require_value "$@"
      OCI_USER="$2"
      shift 2
      ;;
    --oci-user=*)
      OCI_USER="${1#*=}"
      shift
      ;;
    --oci-key)
      require_value "$@"
      OCI_KEY="$2"
      shift 2
      ;;
    --oci-key=*)
      OCI_KEY="${1#*=}"
      shift
      ;;
    --remote-bind-host)
      require_value "$@"
      REMOTE_BIND_HOST="$2"
      shift 2
      ;;
    --remote-bind-host=*)
      REMOTE_BIND_HOST="${1#*=}"
      shift
      ;;
    --remote-port)
      require_value "$@"
      REMOTE_PORT="$2"
      shift 2
      ;;
    --remote-port=*)
      REMOTE_PORT="${1#*=}"
      shift
      ;;
    --dry-run)
      DRY_RUN=1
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

if [[ -z "$DATA_DIR" ]]; then
  DATA_DIR="$APP_DIR/.terminal-world-data"
fi

if [[ "$WITH_TUNNEL" == "1" && -z "$OCI_HOST" ]]; then
  echo "Error: --oci-host (or TW_OCI_HOST) is required when --with-tunnel is enabled" >&2
  exit 1
fi

if [[ ! "$MEMORY_MAX" =~ ^[1-9][0-9]*[KMGT]?$ ]]; then
  echo "Error: --memory-max must be a positive integer with optional K/M/G/T suffix" >&2
  exit 1
fi

MCP_ARGS=""
if [[ "$MCP_HTTP" == "1" ]]; then
  MCP_ARGS=" --mcp-http --mcp-host $MCP_HOST --mcp-port $MCP_PORT"
fi

SERVER_TEMPLATE="$SCRIPT_DIR/terminal-world-server.service"
TUNNEL_TEMPLATE="$SCRIPT_DIR/terminal-world-oci-tunnel.service"

if [[ ! -f "$SERVER_TEMPLATE" ]]; then
  echo "Error: missing template $SERVER_TEMPLATE" >&2
  exit 1
fi

if [[ "$WITH_TUNNEL" == "1" && ! -f "$TUNNEL_TEMPLATE" ]]; then
  echo "Error: missing template $TUNNEL_TEMPLATE" >&2
  exit 1
fi

render_template() {
  local template_path="$1"
  local output_path="$2"
  local content
  content="$(<"$template_path")"

  content="${content//__TW_APP_DIR__/$APP_DIR}"
  content="${content//__TW_DATA_DIR__/$DATA_DIR}"
  content="${content//__TW_MEMORY_MAX__/$MEMORY_MAX}"
  content="${content//__TW_NODE_BIN__/$NODE_BIN}"
  content="${content//__TW_SSH_HOST__/$SSH_HOST}"
  content="${content//__TW_SSH_PORT__/$SSH_PORT}"
  content="${content//__TW_BRIDGE_HOST__/$BRIDGE_HOST}"
  content="${content//__TW_BRIDGE_PORT__/$BRIDGE_PORT}"
  content="${content//__TW_MCP_ARGS__/$MCP_ARGS}"
  content="${content//__TW_OCI_HOST__/$OCI_HOST}"
  content="${content//__TW_OCI_USER__/$OCI_USER}"
  content="${content//__TW_OCI_KEY__/$OCI_KEY}"
  content="${content//__TW_REMOTE_BIND_HOST__/$REMOTE_BIND_HOST}"
  content="${content//__TW_REMOTE_PORT__/$REMOTE_PORT}"

  if [[ "$content" == *"__TW_"* ]]; then
    echo "Error: unreplaced __TW_*__ placeholder found in $output_path" >&2
    exit 1
  fi

  printf '%s\n' "$content" > "$output_path"
}

mkdir -p "$UNIT_DIR"

SERVER_UNIT_OUT="$UNIT_DIR/terminal-world-server.service"
render_template "$SERVER_TEMPLATE" "$SERVER_UNIT_OUT"
echo "Rendered: $SERVER_UNIT_OUT"

UNITS_TO_ENABLE=("terminal-world-server.service")

if [[ "$WITH_TUNNEL" == "1" ]]; then
  TUNNEL_UNIT_OUT="$UNIT_DIR/terminal-world-oci-tunnel.service"
  render_template "$TUNNEL_TEMPLATE" "$TUNNEL_UNIT_OUT"
  echo "Rendered: $TUNNEL_UNIT_OUT"
  UNITS_TO_ENABLE+=("terminal-world-oci-tunnel.service")
fi

if [[ "$DRY_RUN" == "1" ]]; then
  echo "[dry-run] Skipping systemctl --user daemon-reload, enable and restart (${UNITS_TO_ENABLE[*]})"
  exit 0
fi

if ! command -v systemctl >/dev/null 2>&1; then
  echo "Error: systemctl not found. Use --dry-run on non-systemd systems (e.g. macOS)." >&2
  exit 1
fi

if [[ "$ENABLE_LINGER" == "1" ]]; then
  loginctl enable-linger "$(id -un)"
fi

mkdir -p "$DATA_DIR"
systemctl --user daemon-reload
systemctl --user enable "${UNITS_TO_ENABLE[@]}"
systemctl --user restart "${UNITS_TO_ENABLE[@]}"

echo "Enabled and started: ${UNITS_TO_ENABLE[*]}"
if [[ "$ENABLE_LINGER" != "1" ]]; then
  echo "To keep user services running after logout, run: sudo loginctl enable-linger $(id -un)"
fi
