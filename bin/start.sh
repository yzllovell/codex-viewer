#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
SERVER_ENTRY="${PLUGIN_ROOT}/dist/server.mjs"

if [[ ! -f "${SERVER_ENTRY}" ]]; then
  SERVER_ENTRY="${PLUGIN_ROOT}/src/server.mjs"
fi

is_node_compatible() {
  local bin="$1"
  [[ -x "$bin" ]] || return 1
  local ver
  ver="$("$bin" -p "process.versions.node" 2>/dev/null || true)"
  [[ -n "$ver" ]] || return 1
  local major minor
  IFS='.' read -r major minor _ <<< "$ver"
  if (( major > 22 )) || { (( major == 22 )) && (( minor >= 5 )); }; then
    return 0
  fi
  return 1
}

find_node() {
  # 1. Explicit override
  if [[ -n "${CODEX_VIEWER_NODE:-}" ]] && is_node_compatible "${CODEX_VIEWER_NODE}"; then
    echo "${CODEX_VIEWER_NODE}"
    return 0
  fi

  # 2. Current PATH
  local path_node
  path_node="$(command -v node 2>/dev/null || true)"
  if [[ -n "$path_node" ]] && is_node_compatible "$path_node"; then
    echo "$path_node"
    return 0
  fi

  # 3. Common macOS / Linux version managers & Homebrew locations
  local candidates=(
    "/opt/homebrew/bin/node"
    "/usr/local/bin/node"
    "${HOME}/.volta/bin/node"
    "${HOME}/.local/share/mise/shims/node"
    "${HOME}/.asdf/shims/node"
    "${HOME}/.fnm/current/bin/node"
  )

  # Add nvm versions sorted newest first
  if [[ -d "${HOME}/.nvm/versions/node" ]]; then
    while IFS= read -r nvm_node; do
      candidates+=("$nvm_node")
    done < <(ls -1d "${HOME}/.nvm/versions/node"/v*/bin/node 2>/dev/null | sort -rV)
  fi

  for cand in "${candidates[@]}"; do
    if is_node_compatible "$cand"; then
      echo "$cand"
      return 0
    fi
  done

  return 1
}

NODE_BIN="$(find_node || true)"
if [[ -z "${NODE_BIN}" ]]; then
  echo "[codex-viewer] Error: Node.js >= 22.5 (with built-in node:sqlite) is required." >&2
  echo "[codex-viewer] Install Node.js 22.5+ or set CODEX_VIEWER_NODE=/path/to/node." >&2
  exit 1
fi

exec "${NODE_BIN}" --no-warnings=ExperimentalWarning "${SERVER_ENTRY}" "$@"
