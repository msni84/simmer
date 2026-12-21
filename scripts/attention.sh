#!/usr/bin/env bash
# Runs attention.py for the Notification, Stop and UserPromptSubmit hooks: attention.sh notification|stop|prompt.
# It never prints and always exits 0: these hooks run in every session, UserPromptSubmit adds a hook's output to
# Claude's context, and a missing python must not hold up a prompt. Stubs are skipped without running them, as in
# start.sh: the macOS one in /usr/bin opens the "install developer tools" dialog and the Windows Store alias opens
# the Store.
EVENT="${1:-}"
HERE="$(cd "$(dirname "$0")" && pwd)"
for cand in python3 python "py -3"; do
  set -- $cand
  path="$(command -v "$1" 2>/dev/null)" || continue
  case "$path" in
    *[Ww]indows[Aa]pps*) continue ;;
    /usr/bin/python3|/usr/bin/python)
      if [ "$(uname -s 2>/dev/null)" = "Darwin" ] && ! xcode-select -p >/dev/null 2>&1; then continue; fi ;;
  esac
  "$@" "$HERE/attention.py" "${EVENT:-}" >/dev/null 2>&1
  exit 0
done
exit 0
