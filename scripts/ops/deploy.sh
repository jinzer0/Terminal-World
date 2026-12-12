#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${TW_APP_DIR:-$SCRIPT_DIR/../..}"

git pull --ff-only
npm run build
systemctl --user restart terminal-world-server.service
systemctl --user is-active terminal-world-server.service
