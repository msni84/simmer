#!/usr/bin/env python3
"""Simmer demo mode: a scripted fake swarm run that exercises every part of the dashboard.

    python3 demo.py            # http://127.0.0.1:8773
    python3 demo.py --once     # play once, then hold on the finished run

The server sits idle until a page opens it. A visit starts a fresh pass; passes loop while a
page keeps polling, and playback pauses after IDLE_S seconds with nobody watching. The next
visit starts from the top again.

It writes fake workflow journals and agent transcripts into .demo-data/ and serves the normal
dashboard (server.py) pointed at that folder, so real runs are never mixed in.

What a demo pass shows, in about 4 minutes:
- a run that began ~25 minutes ago (filled heat strip, Research phase mostly done on load)
- queued agents waiting in later phases, picked up one by one
- an agent stalled for 11+ minutes that wakes up and finishes
- a failed attempt and its retry (#2)
- toasts as agents finish, files written, results in the detail sheet
- the run completing (celebration), plus an earlier finished run in the run switcher
"""
import hashlib
import json
import os
import shutil
import sys
import threading
import time
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, ".demo-data")
SESSION = os.path.join(ROOT, "demo-project", "demo-session")
WF = os.path.join(SESSION, "subagents", "workflows")
SCRIPTS = os.path.join(SESSION, "workflows", "scripts")
PORT = int(os.environ.get("PORT", "8773"))
HOLD_S = 45  # how long a finished run stays on screen before the loop restarts

PHASES = [
    ("Research", "Pull the signals: past docs, other apps, hiker behaviour, the app today"),
    ("Concepts", "Shape the options and pressure-test them"),
    ("Build", "Mock-ups and the pitch page"),
    ("Review", "Fact-check, exec read and consistency pass"),
    ("Polish", "Mend the notes and reconcile the numbers"),
]

# Tool calls an agent can make, chosen so every activity line the dashboard knows turns up.
TOOLS = {
    "read": ("Read", {"file_path": "/demo/notes/brief.md"}),
    "read2": ("Read", {"file_path": "/demo/notes/last-quarter-review.md"}),
    "grep": ("Grep", {"pattern": "offline"}),
    "bash": ("Bash", {"command": "sqlite3 usage.db 'select terrain, avg(lost_signal) from hikes group by 1'", "description": "Pull signal loss per terrain from the usage database"}),
    "bash2": ("Bash", {"command": "python3 scripts/rank_regions.py --top 10"}),
    "bash3": ("Bash", {"command": "git log --oneline -15 -- notes/"}),
    "bash4": ("Bash", {"command": "grep -rn \"offline\" notes | wc -l", "description": "Count mentions of offline maps in the notes"}),
    "web": ("WebSearch", {"query": "how hikers navigate without phone signal"}),
    "web2": ("WebSearch", {"query": "hiking apps offline map features 2026"}),
    "fetch": ("WebFetch", {"url": "https://example.com/blog/offline-maps"}),
    "slack": ("mcp__slack__slack_search_public", {}),
    "slackr": ("mcp__slack__slack_read_thread", {}),
    "conf": ("mcp__atlassian__searchConfluence", {}),
    "confr": ("mcp__atlassian__getConfluencePage", {}),
    "jira": ("mcp__atlassian__getJiraIssue", {}),
    "figma": ("mcp__figma__get_screenshot", {}),
    "nav": ("mcp__Claude_Browser__navigate", {"url": "https://example.com/trails"}),
    "shot": ("mcp__Claude_Browser__computer", {"action": "screenshot"}),
    "click": ("mcp__Claude_Browser__computer", {"action": "left_click"}),
    "page": ("mcp__Claude_Browser__get_page_text", {}),
    "resize": ("mcp__Claude_Browser__resize_window", {}),
    "skill": ("Skill", {"skill": "design-principles"}),
    "doc": ("mcp__gdocs__read_doc", {}),
}


OUT = os.path.join(ROOT, "out")


def _real(path):
    return os.path.join(OUT, path.replace("/demo/", "", 1))


def W(path):
    name = os.path.basename(path)
    return ("Write", {"file_path": _real(path), "content": "# %s\n\n## Summary\nRegion downloads win on coverage; trail downloads win on size.\n\n## Next\n- Test the download prompt\n- Size the map packs\n" % name})


def E(path):
    return ("Edit", {"file_path": _real(path), "old_string": "Maps download for every saved trail.", "new_string": "Maps download for saved trails on Wi-Fi,\nup to 2 GB in total."})


FAILS = {
    "bash": "Exit code 5: Error: in prepare, database is locked (5)",
    "fetch": "Fetch failed: 403 Forbidden (the site blocks automated requests)",
    "jira": "Jira returned 400: field 'Sprint' is not valid for this project",
}


def brief_for(a):
    """A believable task text for the agent's detail panel."""
    topic = a["label"].split(":", 1)[-1].replace("-", " ")
    outs = [st[1]["file_path"] for st in a["tools"] if isinstance(st, tuple) and st[0] in ("Write", "Edit")]
    out = os.path.basename(outs[0]) if outs else "your notes"
    return ("You are part of a team building a pitch for offline maps in a hiking app.\n\n"
            "Your part: **%s** (%s phase). Read brief.md and last-quarter-review.md first, and build on them "
            "rather than redoing them. Cite a source for every number.\n\n"
            "Write your work to %s, then return a short summary of what you found and anything the next phase "
            "should know." % (topic, a["phase"], out))


def write_output(path, label):
    """Give the dashboard a real file to open for every Write or Edit the demo plays."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    title = os.path.splitext(os.path.basename(path))[0].replace("-", " ").capitalize()
    if path.endswith(".html"):
        body = ("<!doctype html><meta charset=utf-8><title>Offline maps pitch</title>"
                "<body style='font:16px system-ui;max-width:640px;margin:48px auto;padding:0 20px'>"
                "<h1>Maps that work without signal</h1><p>Demo page written by the %s agent.</p></body>" % label)
    else:
        body = "# %s\n\nDemo output from the offline-maps-pitch run, written by the %s agent.\n" % (title, label)
    with open(path, "w") as f:
        f.write(body)


# label, phase, start (s from launch; negative = before launch), duration, tools, lines said, result
# A "gap" entry (start, end) leaves the agent silent in that window, so it shows as stalled.
AGENTS = [
    dict(label="research:proposals", phase="Research", start=-1500, dur=880,
         tools=["read", "conf", "confr", "confr", "doc", "grep", "read2", W("/demo/research/proposals.md")],
         said=["Found three proposals from last year that cover offline maps.", "Two of them were never shipped; noting why."],
         result="## Past proposals\n\n- **Region downloads (2025)**: dropped, the files were too big.\n- **Saved trails**: shipped, but needs a signal.\n- **Printable maps**: prototype, no follow-up.\n\nAll three point the same way: hikers want the map to work when the signal goes."),
    dict(label="research:competitors", phase="Research", start=-1460, dur=1100,
         tools=["web2", "fetch!", "nav", "shot", "click", "page", "shot", "web", "fetch", W("/demo/research/competitors.md")],
         said=["Comparing offline maps in three hiking apps.", "One app only offers whole-country downloads."],
         result="## Other apps\n\n| App | Offline maps | Download |\n|---|---|---|\n| A | yes | by region |\n| B | yes | whole country |\n| C | none | — |\n\nNone of them downloads the map for a single saved trail."),
    dict(label="research:ux", phase="Research", start=-1420, dur=1300,
         tools=["web", "fetch", "slack", "slackr", "read", "figma", "skill", W("/demo/research/hiker-behaviour.md")],
         said=["Most hikers plan the night before, at home on Wi-Fi.", "They only notice the map is missing once they are on the trail."],
         result="## Hiker behaviour\n\nHikers save a trail the evening before and expect the map to be there the next day. Download it when they save, without asking twice."),
    dict(label="research:usage-data", phase="Research", start=-1380, dur=1420,
         tools=["bash", "read", "bash!", "grep", "bash2", "read2", "bash3", "bash4", W("/demo/research/usage-numbers.md")],
         said=["Pulling signal loss per type of terrain.", "Mountain trails lose signal the most."],
         result="## Usage numbers\n\nHikes that lose signal for 10 minutes or more:\n\n- Mountain: **36%**\n- Forest: 21%\n- Coast: 9%\n\nOffline maps should start with mountain trails."),
    dict(label="research:live-audit", phase="Research", start=-1300, dur=1370,
         tools=["nav", "page", "shot", "click", "shot", "resize", "shot", "page", "nav", "shot", W("/demo/research/live-audit.md")],
         said=["Checking what the app still shows with the signal off.", "The route line stays; the map behind it goes blank."],
         result="## App audit\n\nWithout signal the app keeps the route line and distance. The map tiles, water points and shelters disappear."),
    dict(label="research:platform", phase="Research", start=-1350, dur=1445, gap=(-700, 55),
         tools=["read", "jira!", "conf", "read2", "grep", "jira", "read", W("/demo/research/platform-needs.md")],
         said=["Listing what the download service needs to do.", "Back after a long think: one queue is enough."],
         result="## Platform needs\n\nOne download queue that can resume, Wi-Fi only by default, and a storage cap so phones don't fill up."),
    dict(label="concepts:strategist", phase="Concepts", start=20, dur=60,
         tools=["read", "read", "read", "skill", W("/demo/concepts/options.md")],
         said=["Three options on the table: regions, single trails, or trail packs.", "Going with trail packs."],
         result="## Options\n\n1. Whole regions\n2. Single trails\n3. **Trail packs** (the saved trail plus 5 km around it), recommended"),
    dict(label="concepts:stress-test", phase="Concepts", start=48, dur=55,
         tools=["read", "web", "read", E("/demo/concepts/options.md")],
         said=["What happens when someone saves forty trails before a holiday?", "Added a cap. Now I can live with it."],
         result="## Stress test\n\nTrail packs survive, with a 2 GB cap that clears the oldest pack first. Without the cap they fill a small phone in one evening."),
    dict(label="build:mockups", phase="Build", start=100, dur=50,
         tools=["figma", "skill", W("/demo/build/mockups/download-sheet.png"), W("/demo/build/mockups/offline-map.png"), "figma"],
         said=["Sketching the download sheet and the offline map."],
         result="## Mock-ups\n\nTwo screens: the download sheet (shown when you save a trail) and the map with no signal."),
    dict(label="build:page", phase="Build", start=112, dur=55,
         tools=["read", W("/demo/build/page/index.html"), "nav", "shot", "resize", "shot", E("/demo/build/page/index.html")],
         said=["Laying out the pitch page.", "Squeezed it onto a phone; the table scrolls now."],
         result="## Pitch page\n\nOne page: the problem, the trail-pack proposal, mock-ups, and the numbers. Works on mobile."),
    dict(label="review:factcheck", phase="Review", start=170, dur=18,
         tools=["read", "read"],
         said=["The page says 38%, the source table says 36%. Sending it back."],
         result="**Failed:** the mountain figure on the page (38%) disagrees with the usage notes (36%). Retrying after the fix."),
    dict(label="review:factcheck", phase="Review", start=192, dur=28,
         tools=["read", "read2", "grep", "read"],
         said=["Every other number traces back to a source."],
         result="## Fact check\n\n11 of 12 figures match their source. The mountain figure is with the fixer."),
    dict(label="review:exec-design", phase="Review", start=176, dur=38,
         tools=["nav", "shot", "page", "skill", "shot"],
         said=["The headline buries the ask. Moving it up."],
         result="## Exec read\n\nClear in under a minute once the ask moves above the fold. Mock-ups do the selling."),
    dict(label="review:consistency", phase="Review", start=180, dur=32,
         tools=["read", "read", "grep", "read"],
         said=["Page says '2 GB cap', notes say 'up to 2 GB'. Same thing; fine."],
         result="## Consistency\n\nPage, mock-ups and notes agree on everything except the mountain figure."),
    dict(label="review:fixer", phase="Polish", start=224, dur=24,
         tools=["read", E("/demo/build/page/index.html"), E("/demo/build/page/index.html"), "shot"],
         said=["Moved the ask to the top and fixed the mountain figure."],
         result="## Fixes\n\n- Ask moved above the fold\n- Mountain figure corrected to 36%"),
    dict(label="reconcile:facts", phase="Polish", start=228, dur=22,
         tools=["read", "read2", "grep", W("/demo/build/numbers.md")],
         said=["Every number agrees with every other number."],
         result="## Reconciled\n\nOne source of truth for all figures, linked from the page."),
]

PRIOR_RUN = [  # an earlier, finished run for the run switcher
    dict(label="research:proposals", phase="Research", start=-9000, dur=600, tools=["read", "conf", W("/demo/old/notes.md")], said=["Done."], result="Earlier research notes."),
    dict(label="build:hub", phase="Build", start=-8300, dur=700, tools=["read", W("/demo/old/hub.html")], said=["Hub built."], result="Hub page built."),
    dict(label="review:exec", phase="Review", start=-7500, dur=400, tools=["nav", "shot"], said=["Approved."], result="Exec review passed."),
]


def iso(t):
    return datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")[:-4] + "Z"


def script_js(name, agents):
    phases = ",\n".join("    { title: '%s', detail: '%s' }" % p for p in PHASES)
    labels = sorted({(a["label"], a["phase"]) for a in agents}, key=lambda x: [p[0] for p in PHASES].index(x[1]))
    calls = "\n".join("agent(prompt, { label: '%s', phase: '%s' })" % l for l in labels)
    return "export const meta = {\n  name: '%s',\n  phases: [\n%s\n  ],\n}\n%s\n" % (name, phases, calls)


def plan_events(agents, t0):
    """Turn the agent table into timed writes: (time, run-relative action)."""
    ev = []
    for i, a in enumerate(agents):
        aid = "demo%02d%s" % (i, hex(int(t0))[-4:])
        key = "k%02d" % i
        s, e = t0 + a["start"], t0 + a["start"] + a["dur"]
        ev.append((s, "start", dict(key=key, agentId=aid, label=a["label"], phase=a["phase"], brief=brief_for(a))))
        steps = a["tools"]
        gap = a.get("gap")
        # spread tool calls over the active time, skipping the gap
        slots = []
        n = len(steps) + len(a["said"])
        for j in range(n):
            t = s + 2 + (e - s - 4) * j / max(1, n - 1)
            if gap and t0 + gap[0] < t < t0 + gap[1]:
                t = t0 + gap[1] + (t - (t0 + gap[0])) * 0.02
            slots.append(t)
        said_at = {int(round((k + 1) * n / (len(a["said"]) + 1))) - 1: line for k, line in enumerate(a["said"])}
        ti = 0
        for j, t in enumerate(slots):
            if j in said_at:
                ev.append((t, "said", dict(agentId=aid, text=said_at[j])))
            elif ti < len(steps):
                st = steps[ti]
                fail = FAILS.get(st[:-1]) if isinstance(st, str) and st.endswith("!") else None
                nm, inp = TOOLS[st.rstrip("!")] if isinstance(st, str) else st
                ev.append((t, "tool", dict(agentId=aid, name=nm, input=inp, label=a["label"], fail=fail, id="tu%s%02d" % (aid, ti))))
                ti += 1
        ev.append((e, "result", dict(key=key, agentId=aid, result=a["result"])))
    ev.sort(key=lambda x: x[0])
    return ev


_CTX, _MODEL, _NMSG = {}, {}, {}


def _demo_result(name, inp):
    """A plausible result for a demo call, so the inspector has something to show."""
    inp = inp or {}
    if name == "Bash":
        return "$ %s\nok" % inp.get("command", "")
    if name in ("Read",):
        return "1\t# notes\n2\tOffline maps: 3 past proposals found.\n3\tKeep the download prompt short."
    if name in ("Write", "Edit"):
        return "The file %s has been updated." % os.path.basename(inp.get("file_path", "file"))
    if name in ("WebSearch", "WebFetch"):
        return "Results for %s:\n1. Offline maps help page\n2. Forum thread on hiking without signal\n3. App store reviews mentioning downloads" % (inp.get("query") or inp.get("url") or "the query")
    return "ok"


def _msg(aid, content):
    """An assistant message with the usage block a real transcript carries: the context is read from
    cache, each turn writes a little more, and reviewers make one advisor call."""
    n = _NMSG.get(aid, 0) + 1
    _NMSG[aid] = n
    h = int(hashlib.md5(("%s:%d" % (aid, n)).encode()).hexdigest(), 16)
    ctx = _CTX.get(aid, 18000)
    write = 1200 + h % 3800
    _CTX[aid] = ctx + write
    model = _MODEL.get(aid, "claude-opus-5-5")
    usage = {"input_tokens": 3, "output_tokens": 180 + h % 1400, "cache_read_input_tokens": ctx,
             "cache_creation_input_tokens": write, "cache_creation": {"ephemeral_5m_input_tokens": write, "ephemeral_1h_input_tokens": 0},
             "iterations": [{"type": "message"}]}
    if n == 3 and model == "claude-opus-5-5" and h % 2:
        usage["iterations"].append({"type": "advisor_message", "model": "claude-fable-5-2", "input_tokens": ctx + 4000,
                                    "output_tokens": 900 + h % 1500, "cache_read_input_tokens": 0, "cache_creation_input_tokens": 0})
    return {"id": "msg_demo_%s_%d" % (aid, n), "model": model, "usage": usage, "content": content}


def apply(run_dir, t, kind, d):
    if kind == "start":
        with open(os.path.join(run_dir, "agent-%s.meta.json" % d["agentId"]), "w") as f:
            json.dump({"description": d["label"], "workflowPhase": d["phase"], "model": "claude-sonnet-5-5"}, f)
        _MODEL[d["agentId"]] = "claude-sonnet-5-5" if d["phase"] == "Research" else "claude-opus-5-5"
        _CTX.pop(d["agentId"], None); _NMSG.pop(d["agentId"], None)
        _append(os.path.join(run_dir, "journal.jsonl"), {"type": "started", **{k: v for k, v in d.items() if k != "brief"}})
        _append(os.path.join(run_dir, "agent-%s.jsonl" % d["agentId"]), {"type": "user", "timestamp": iso(t), "message": {"content": d["brief"]}})
    elif kind == "tool":
        if d["name"] in ("Write", "Edit"):
            write_output(d["input"]["file_path"], d.get("label") or "demo")
        _append(os.path.join(run_dir, "agent-%s.jsonl" % d["agentId"]),
                {"type": "assistant", "timestamp": iso(t), "message": _msg(d["agentId"], [{"type": "tool_use", "id": d["id"], "name": d["name"], "input": d["input"]}])})
        if d.get("fail"):
            _append(os.path.join(run_dir, "agent-%s.jsonl" % d["agentId"]),
                    {"type": "user", "timestamp": iso(t + 1), "message": {"content": [{"type": "tool_result", "tool_use_id": d["id"], "is_error": True, "content": d["fail"]}]}})
        else:
            # every call gets a result, a few seconds later, so the timeline has real durations
            secs = 10 + int(hashlib.md5(d["id"].encode()).hexdigest(), 16) % 50
            _append(os.path.join(run_dir, "agent-%s.jsonl" % d["agentId"]),
                    {"type": "user", "timestamp": iso(t + secs), "message": {"content": [{"type": "tool_result", "tool_use_id": d["id"], "content": _demo_result(d["name"], d["input"])}]}})
    elif kind == "said":
        _append(os.path.join(run_dir, "agent-%s.jsonl" % d["agentId"]),
                {"type": "assistant", "timestamp": iso(t), "message": _msg(d["agentId"], [{"type": "text", "text": d["text"]}])})
    elif kind == "result":
        _append(os.path.join(run_dir, "agent-%s.jsonl" % d["agentId"]),
                {"type": "assistant", "timestamp": iso(t), "message": _msg(d["agentId"], [{"type": "tool_use", "name": "SubagentHandback", "input": {}}])})
        _append(os.path.join(run_dir, "journal.jsonl"), {"type": "result", "key": d["key"], "result": d["result"]})


def _append(path, row):
    with open(path, "a") as f:
        f.write(json.dumps(row, separators=(",", ":")) + "\n")


def new_run(run_id, name, agents, t0):
    d = os.path.join(WF, run_id)
    os.makedirs(d, exist_ok=True)
    open(os.path.join(d, "journal.jsonl"), "a").close()
    with open(os.path.join(SCRIPTS, "demo-%s.js" % run_id), "w") as f:
        f.write(script_js(name, agents))
    return d, plan_events(agents, t0)


IDLE_S = 120  # stop playing when no page has polled for this long

_state = {"running": False, "seen": 0.0, "n": 0}
_slock = threading.Lock()


def touch():
    """A page asked for something: note it, and start a pass if none is playing."""
    with _slock:
        _state["seen"] = time.time()
        if _state["running"]:
            return
        _state["running"] = True
    rest = prepare_pass()
    threading.Thread(target=play, args=(rest,), daemon=True).start()


def prepare_pass():
    """Fresh data, with everything up to now written before the first response goes out."""
    _state["n"] += 1
    shutil.rmtree(ROOT, ignore_errors=True)
    os.makedirs(SCRIPTS, exist_ok=True)
    now = time.time()
    old_dir, old_ev = new_run("wf_demo-earlier", "trail-search-discovery", PRIOR_RUN, now)
    for t, k, d in old_ev:
        apply(old_dir, t, k, d)
    os.utime(os.path.join(old_dir, "journal.jsonl"), (now - 7000, now - 7000))
    run_dir, ev = new_run("wf_demo-%d" % _state["n"], "offline-maps-pitch", AGENTS, now)
    past = [e for e in ev if e[0] <= now]
    for t, k, d in past:
        apply(run_dir, t, k, d)
    print("demo pass %d started: %d events over %ds" % (_state["n"], len(ev), int(ev[-1][0] - now)), flush=True)
    return run_dir, ev[len(past):]


def watched():
    return time.time() - _state["seen"] < IDLE_S


def play(rest):
    run_dir, ev = rest
    try:
        while True:
            for t, k, d in ev:
                while time.time() < t:
                    if not watched():
                        print("nobody watching: demo paused", flush=True)
                        return
                    time.sleep(min(1.0, t - time.time()))
                apply(run_dir, t, k, d)
            if ONCE:
                return
            end = time.time() + HOLD_S
            while time.time() < end:
                if not watched():
                    print("nobody watching: demo paused", flush=True)
                    return
                time.sleep(1)
            run_dir, ev = prepare_pass()
    finally:
        if not ONCE:
            with _slock:
                _state["running"] = False


ONCE = "--once" in sys.argv


def main():
    os.environ["SWARM_ROOT"] = ROOT
    # serve the build in SIMMER_SERVER_DIR when it is set, else this folder
    sys.path.insert(0, os.path.expanduser(os.environ.get("SIMMER_SERVER_DIR") or HERE))
    os.makedirs(SCRIPTS, exist_ok=True)
    import server
    print("serving the build in %s" % os.path.dirname(os.path.abspath(server.__file__)), flush=True)
    from http.server import ThreadingHTTPServer

    class Handler(server.Handler):
        def do_GET(self):
            if self.path.startswith("/api/") or self.path in ("/", "/index.html"):
                touch()
            super().do_GET()

    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print("Simmer demo on http://127.0.0.1:%d (plays when someone opens it)" % PORT, flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
