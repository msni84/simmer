#!/usr/bin/env python3
"""Records why a Claude Code session is waiting, for Simmer's Fleet inbox.

Run by the plugin's hooks with the hook's JSON on stdin:
  attention.py notification   a permission prompt is open, or Claude Code says it waits for input
  attention.py stop           the turn ended
  attention.py prompt         the user sent a prompt, so nothing is waiting any more

Each call appends one line to ~/.claude/simmer/attention.jsonl: {session_id, kind, message, ts}.
It prints nothing and always exits 0: UserPromptSubmit adds a hook's stdout to Claude's context, and a failure
here must never hold up a session.
"""
import json
import os
import sys
import time

PATH = os.path.expanduser(os.environ.get("SIMMER_ATTENTION") or "~/.claude/simmer/attention.jsonl")
MAX_BYTES = 1000000   # past this the file is cut back to its last KEEP_BYTES
KEEP_BYTES = 200000
KINDS = {"permission_prompt": "permission", "idle_prompt": "reply", "elicitation_dialog": "reply",
         "elicitation_url_dialog": "reply", "agent_needs_input": "reply"}


def record(event, d):
    # Simmer names a session by its transcript file, so that is the id to store when the hook gives the path
    tp = d.get("transcript_path") or ""
    sid = os.path.basename(tp)[:-6] if tp.endswith(".jsonl") else d.get("session_id")
    if not sid:
        return None
    if event == "prompt":
        kind, msg = "clear", ""
    elif event == "stop":
        kind, msg = "finished", d.get("last_assistant_message") or ""
    else:
        kind, msg = KINDS.get(d.get("notification_type") or ""), d.get("message") or ""
        if not kind:
            return None
    if not isinstance(msg, str):
        msg = ""
    # the closing words of a turn are its last paragraph: that is where a question to the user sits
    if kind == "finished":
        paras = [p.strip() for p in msg.split("\n\n") if p.strip()]
        msg = paras[-1] if paras else ""
    return {"session_id": sid, "kind": kind, "message": " ".join(msg.split())[:400], "ts": round(time.time(), 3)}


def trim():
    try:
        if os.path.getsize(PATH) <= MAX_BYTES:
            return
        with open(PATH, "rb") as f:
            f.seek(-KEEP_BYTES, os.SEEK_END)
            tail = f.read().split(b"\n", 1)[-1]  # drop the line the cut landed in
        tmp = PATH + ".tmp"
        with open(tmp, "wb") as f:
            f.write(tail)
        os.replace(tmp, PATH)
    except OSError:
        pass


def main():
    try:
        rec = record(sys.argv[1] if len(sys.argv) > 1 else "", json.load(sys.stdin))
        if not rec:
            return
        os.makedirs(os.path.dirname(PATH), exist_ok=True)
        with open(PATH, "a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
        trim()
    except Exception:
        pass


if __name__ == "__main__":
    main()
