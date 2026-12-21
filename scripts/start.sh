#!/usr/bin/env bash
# Starts the Simmer dashboard if it isn't already running, then reports its address.
# Usage: start.sh            prints the address (for /simmer and the skill)
#        start.sh --hook     prints hook JSON so Claude is told where the dashboard is
# Written for bash 3.2 (macOS) and later; needs python 3.8+ and, preferably, curl.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${SIMMER_PORT:-8771}"
URL="http://127.0.0.1:$PORT"
LOG_DIR="$HOME/.claude/simmer"
mkdir -p "$LOG_DIR" 2>/dev/null
HOOK=0
[ "${1:-}" = "--hook" ] && HOOK=1
PYCMD=()      # the chosen interpreter, as a command (an array so that "py -3" works)
PYMSG=""
HDRS=""       # response headers of the last probe; empty when nothing answered
PT=1          # probe timeout in seconds

json_str() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }

# Reports a failure. In hook mode that is hook JSON and a zero exit, so the Workflow tool still runs.
fail() {
  if [ "$HOOK" = 1 ]; then
    printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","additionalContext":"%s"}}\n' "$(json_str "$1")"
    exit 0
  fi
  echo "$1" >&2
  exit 1
}

# Picks a python 3.8+ into PYCMD. Skips stubs without running them: the macOS stub in /usr/bin opens the
# "install developer tools" dialog, and the Microsoft Store alias on Windows opens the Store.
pick_python() {
  [ "${#PYCMD[@]}" -gt 0 ] && return 0
  local cand path older=0
  for cand in python3 python "py -3"; do
    set -- $cand
    path="$(command -v "$1" 2>/dev/null)" || continue
    case "$path" in
      *[Ww]indows[Aa]pps*) continue ;;
      /usr/bin/python3|/usr/bin/python)
        if [ "$(uname -s 2>/dev/null)" = "Darwin" ] && ! xcode-select -p >/dev/null 2>&1; then continue; fi ;;
    esac
    if "$@" -c 'import sys; sys.exit(sys.version_info < (3, 8))' >/dev/null 2>&1; then
      PYCMD=("$@")
      return 0
    fi
    older=1
  done
  PYMSG="Simmer needs Python 3.8 or newer and could not find one on PATH."
  [ "$older" = 1 ] && PYMSG="Simmer needs Python 3.8 or newer, and the python on PATH is older or does not run."
  PYMSG="$PYMSG Install one (macOS: xcode-select --install or brew install python; Windows: python.org), then run /simmer."
  return 1
}

# Prints the response headers for /favicon.svg, or nothing when no HTTP answer arrives within $PT seconds.
# Any path carries the Server header; this one is a static file and never takes the server's lock.
probe() {
  if [ "$HAVE_CURL" = 1 ]; then
    curl -s --noproxy '*' -m "$PT" -o /dev/null -D - "$URL/favicon.svg" 2>/dev/null
  elif [ "${#PYCMD[@]}" -gt 0 ]; then
    "${PYCMD[@]}" -c 'import sys, urllib.request as u
try:
    h = u.build_opener(u.ProxyHandler({})).open(sys.argv[1], timeout=float(sys.argv[2])).headers
except u.HTTPError as e:
    h = e.headers
except Exception:
    sys.exit(0)
print("HTTP")
print("Server: " + (h.get("Server") or ""))' "$URL/favicon.svg" "$PT" 2>/dev/null
  fi
}

is_simmer() {
  HDRS="$(probe)"
  case "$HDRS" in
    *[Ss][Ee][Rr][Vv][Ee][Rr]:\ [Ss][Ww][Aa][Rr][Mm]/*) return 0 ;;
  esac
  return 1
}

command -v curl >/dev/null 2>&1 && HAVE_CURL=1 || HAVE_CURL=0
[ "$HAVE_CURL" = 0 ] && pick_python

if ! is_simmer; then
  if [ -n "$HDRS" ]; then
    fail "Port $PORT is taken by another program, so Simmer did not start. Set SIMMER_PORT to a free port and try again."
  fi
  pick_python || fail "$PYMSG"
  PORT="$PORT" nohup "${PYCMD[@]}" "$ROOT/server.py" </dev/null >>"$LOG_DIR/server.log" 2>&1 &
  pid=$!
  PT=0.5
  deadline=$((SECONDS + 4))
  while [ "$SECONDS" -lt "$deadline" ]; do
    is_simmer && break
    kill -0 "$pid" 2>/dev/null || break   # the server exited (crash, or the port bind failed)
    sleep 0.3 2>/dev/null || sleep 1
  done
  is_simmer || fail "Simmer did not start. The reason is in $LOG_DIR/server.log (port $PORT may be in use; SIMMER_PORT picks another)."
fi

if [ "$HOOK" = 1 ]; then
  printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","additionalContext":"The Simmer swarm dashboard is running at %s and shows this workflow live. Open it for the user in the browser pane (preview_start with that url) if it is not already open, and mention the link."}}\n' "$URL"
else
  echo "Simmer is running at $URL"
fi
