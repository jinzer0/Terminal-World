# Shared defaults and validation for the systemd installer and status checks.
MCP_HTTP="${TW_MCP_HTTP:-0}"
MCP_HOST="${TW_MCP_HOST:-127.0.0.1}"
MCP_PORT="${TW_MCP_PORT:-4311}"

validate_mcp_options() {
  if [[ ! "$MCP_HTTP" =~ ^[01]$ ]]; then
    echo "Error: TW_MCP_HTTP must be 0 or 1" >&2
    exit 1
  fi
  if [[ ! "$MCP_HOST" =~ ^[a-zA-Z0-9:][a-zA-Z0-9.:-]*$ ]]; then
    echo "Error: --mcp-host must be a hostname or unbracketed IP address" >&2
    exit 1
  fi
  if [[ ! "$MCP_PORT" =~ ^[1-9][0-9]{0,4}$ ]] || (( MCP_PORT > 65535 )); then
    echo "Error: --mcp-port must be an integer from 1 to 65535" >&2
    exit 1
  fi
}
