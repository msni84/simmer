#!/usr/bin/env python3
"""Live swarm dashboard for Claude workflow runs (read-only, stdlib only)."""
import glob
import hashlib
import ipaddress
import json
import mimetypes
import os
import re
import shlex
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, unquote, urlparse

# Content types come from this table, not the OS: on Windows mimetypes reads the registry, where .js and .css
# are sometimes mapped to text/plain, and browsers refuse module scripts and stylesheets served that way.
for _ext, _type in {".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
                    ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png", ".webp": "image/webp", ".json": "application/json",
                    ".map": "application/json", ".html": "text/html", ".wasm": "application/wasm"}.items():
    mimetypes.add_type(_type, _ext)

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECTS_ROOT = os.path.expanduser(os.environ.get("SWARM_ROOT") or "~/.claude/projects")
DIST = os.path.join(HERE, "app", "dist")
AVATAR_DIR = os.path.join(HERE, "avatars")
# A run with no activity from any agent for this long, and not every agent handed in, counts as stopped.
STALE_S = int(float(os.environ.get("SIMMER_STALE_MIN") or 30) * 60)
# Files agents wrote, by token. Only these paths are served under /files/w/.
WRITTEN = {}

# ---------------------------------------------------------------- cast (portraits and names)
# avatars/cast.json sorts portraits into task categories. An agent's category comes from its label,
# then its brief; it gets that category's next unused face, so in one run no two agents share a face
# until the category runs out (then faces repeat on a new tint, with "II", "III" after the name).
def _load_cast():
    try:
        with open(os.path.join(AVATAR_DIR, "cast.json"), encoding="utf-8") as f:
            cast = json.load(f)
        return cast["categories"], cast.get("fallback", "helper")
    except (OSError, ValueError, KeyError):
        return {}, "helper"


CAST, CAST_FALLBACK = _load_cast()
POOL_TINTS = ["#d97b54", "#3b82f6", "#a855f7", "#22c55e", "#eab308", "#06b6d4", "#ef4444"]
_ROMAN = ["", " II", " III", " IV", " V", " VI", " VII", " VIII", " IX", " X"]
_WORD = re.compile(r"[a-z0-9]+")
HATS = ["none", "cap", "beret", "bow", "antenna", "hardhat", "tophat", "tricorn"]
FACES = ["none", "glasses", "none", "monocle"]
HOLDS = ["papers", "tag", "pencil", "magnifier", "wrench", "clipboard", "scroll", "board", "pen", "hammer"]
HUES = ["brand", "link", "premium", "positive", "warning", "info", "negative"]


def _h(s):
    return int(hashlib.sha1(s.encode()).hexdigest(), 16)


def _matches(words):
    """First category whose keyword starts any of the words (two-letter keywords must match whole)."""
    for cat, c in CAST.items():
        for k in c.get("keywords", ()):
            if any(w == k or (len(k) > 2 and w.startswith(k)) for w in words):
                return cat
    return None


def category_for(label, brief=None):
    label = label.lower()
    kind = label.partition(":")[0]
    if kind in CAST:
        return kind
    return (_matches(_WORD.findall(kind)) or _matches(_WORD.findall(label))
            or (brief and _matches(_WORD.findall(brief.lower()[:400]))) or CAST_FALLBACK)


_avatar_cache = {}  # file name -> (expires, url); a poll would otherwise stat every agent's portrait
AVATAR_TTL = 5.0


def _avatar_file(fn):
    """/avatars/<fn> with its mtime as a cache-buster, or None when the file is missing."""
    now = time.monotonic()
    hit = _avatar_cache.get(fn)
    if hit and now < hit[0]:
        return hit[1]
    try:
        url = "/avatars/%s?v=%d" % (fn, int(os.path.getmtime(os.path.join(AVATAR_DIR, fn))))
    except OSError:
        url = None
    _avatar_cache[fn] = (now + AVATAR_TTL, url)
    return url


def _face_url(cat, face):
    # the plugin ships 256 px webp; a dev checkout may only have the png master
    return (_avatar_file("%s/%s.webp" % (cat, face)) or _avatar_file("%s/%s.png" % (cat, face))
            or _avatar_file("source/cast/%s/%s.png" % (cat, face)))


def _pick_face(label, cat, seen):
    """(face category, face, lap) for this label, fixed on first sight. Unused faces of the agent's own
    category come first, then its spill sibling's (explore for research, verify for review...); only when
    both are used up does a face repeat, with lap > 0."""
    picked = seen.setdefault("_picked", {})
    if label in picked:
        return picked[label]
    used = seen.setdefault("_used", set())
    own = (CAST.get(cat) or {}).get("faces") or []
    sib = (CAST.get((CAST.get(cat) or {}).get("spill")) or {})
    pool = [(cat, f) for f in own] + [((CAST.get(cat) or {}).get("spill"), f) for f in sib.get("faces") or []]
    for fc, f in pool:
        if (fc, f["face"]) not in used:
            used.add((fc, f["face"]))
            picked[label] = (fc, f, 0)
            return picked[label]
    laps = seen.setdefault("_laps", {})
    n = laps.get(cat, 0)
    laps[cat] = n + 1
    picked[label] = (cat, own[n % len(own)], 1 + n // len(own))
    return picked[label]


def cast_for(label, seen, brief=None):
    """Portrait, tint, name, role and bio for one agent. `seen` is this run's allocation state, filled in
    order of appearance, so the same label keeps the same face on every poll."""
    cat = category_for(label, brief)
    c = CAST.get(cat) or {}
    h = _h(label)
    kit = [HATS[(h >> 8) % len(HATS)], FACES[(h >> 16) % len(FACES)], HOLDS[(h >> 24) % len(HOLDS)], HUES[(h >> 32) % len(HUES)]]
    if not c.get("faces"):
        title = c.get("title", "helper")
        task = (label.partition(":")[2] or label).replace("-", " ").replace("_", " ")
        return {"category": cat, "avatar_url": None, "avatar_tint": None, "alias": "Agent %s" % label,
                "role": "The " + title, "bio": "Pitches in as the %s on %s." % (title, task),
                "avatar": kit, "unit": "SCV-%02d" % (h % 100)}
    fc, f, lap = _pick_face(label, cat, seen)
    return {
        "category": cat,
        "avatar_url": _face_url(fc, f["face"]),
        # repeats get a tint so they still read as different agents
        "avatar_tint": POOL_TINTS[(_h(cat) + lap - 1) % len(POOL_TINTS)] if lap else None,
        "alias": f["name"] + _ROMAN[min(lap, len(_ROMAN) - 1)],
        "role": f["role"],
        "bio": f["bio"],
        "avatar": kit,
        "unit": "SCV-%02d" % (len(seen["_picked"]) if lap else 1 + list(CAST).index(fc) * 8 + [x["face"] for x in CAST[fc]["faces"]].index(f["face"])),
    }


# ---------------------------------------------------------------- helpers
def parse_ts(s):
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
    except Exception:
        return None


def iso(t):
    return datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")[:-4] + "Z" if t else None


def _text(s):
    """Agent results can be structured (dict/list) when a workflow uses a schema."""
    if s is None or isinstance(s, str):
        return s or ""
    return json.dumps(s, ensure_ascii=False, indent=1)


def short(s, n):
    s = re.sub(r"\s+", " ", _text(s)).strip()
    return s if len(s) <= n else s[: n - 1].rstrip() + "…"


_PATH_RE = re.compile(
    r"(?:~|/Users|/private|/var|/tmp|/Volumes|/opt|/home|/System|/Library|/usr)(?:/[^\s'\"`)\]>,;]*)+"
    # roots that are also common URL path words: only when they do not continue a URL or a longer path
    r"|(?<![\w/.:-])(?:/root|/mnt|/srv|/workspace)(?:/[^\s'\"`)\]>,;]*)+"
    # Windows drive and UNC (\\host\share) paths; the drive letter must not end a word, or "https://" would match;
    # a UNC path needs a host and a share, so the doubled backslashes of regex source in agent text stay as they are
    # after a single backslash, n, r and t are skipped: in JSON-dumped text "A:\nnext" is an escape, not a path
    r"|(?<![A-Za-z0-9])[A-Za-z]:(?:/|\\\\|\\(?![nrt]))[^\s'\"`)\]>,;]+|(?<!\\)\\\\[\w.$-]+\\[^\s'\"`)\]>,;]+")
_SEP_RE = re.compile(r"[\\/]")


def clean(s):
    """Replace any local path with its file name so no /Users/... string reaches the UI."""
    if not s:
        return s
    def _one(m):
        b = _SEP_RE.split(m.group(0).rstrip("/\\.").rstrip("/\\"))[-1]
        return b if b and b not in (".", "..") else "the project"
    return _PATH_RE.sub(_one, s)


def short_md(s, n=6000):
    s = clean(_text(s).strip())
    return s if len(s) <= n else s[: n - 1].rstrip() + "…"


def base(p):
    """The last path component, whether the path uses / or \\ (Windows)."""
    p = p or ""
    return _SEP_RE.split(p)[-1] or p


# ---------------------------------------------------------------- shell commands, in plain words
_DOUBLE = {"run", "stop", "get", "set", "put", "cut", "let", "begin", "plan", "ship", "swap", "drop", "grep", "map", "tap", "shut",
           "wrap", "scan", "pin", "log", "tag", "zip", "diff", "rerun", "re-run", "chat", "trim", "skim", "dig", "hit", "sit", "spin", "snap", "strip", "slim", "prep", "bump", "dump", "debug", "plug", "flag", "jog"}
_KEEP_E = {"see", "free", "agree", "be", "dye", "toe", "hoe"}
_VERBS = set("""add adjust analyse analyze append apply ask assemble audit backfill benchmark build bump calculate call capture change check clean clear clone close
collect combine commit compare compile compute confirm convert copy count crawl create curl debug decode delete deploy derive describe detect diff
display download dry dump edit enable ensure estimate evaluate examine execute export extract fetch filter find finish fix flag format generate get go grab grep group
import inspect install kill launch lint list load locate look make map measure merge migrate mount move note open parse patch pick ping plot poll prepare preview
print probe profile pull push query re-run read rebuild recheck record refresh regenerate reload remove rename render replace reproduce rerun reset resize restart restore
retry return review run sample save scan scrape search seed send serve set show simulate skim sort spot-check start stash stop strip summarise summarize swap sync
tail take test tidy draft design implement port rank rewrite score split tweak use wire time trace transform trim try type-check typecheck undo unpack unzip update upload validate verify view wait warm watch write zip""".split())


def _ing(w):
    lw = w.lower()
    if lw.endswith("ing"):
        return w
    if lw in _DOUBLE and not lw.endswith(("x", "w", "y")):
        g = w + w[-1] + "ing"
    elif lw.endswith("ie"):
        g = w[:-2] + "ying"
    elif lw.endswith("e") and lw not in _KEEP_E and not lw.endswith("ee"):
        g = w[:-1] + "ing"
    else:
        g = w + "ing"
    return g


def _gerund(desc):
    """'Fix plural and rerun tests' -> 'Fixing plural and rerunning tests'."""
    words = desc.split(" ")
    out, prev = [], None
    for i, w in enumerate(words):
        core = w.rstrip(",;:")
        if core and (i == 0 or prev in ("and", "then", "&", "or") or (out and out[-1].endswith((",", ";")))) and core.lower() in _VERBS:
            w = _ing(core) + w[len(core):]
            if i == 0:
                w = w[0].upper() + w[1:]
        out.append(w)
        prev = core.lower()
    return " ".join(out)


_SKIP = {"cd", "export", "set", "source", ".", "echo", "printf", "sleep", "true", ":", "unset", "pushd", "popd", "wait", "trap", "local", "then", "do", "done", "fi", "else", "time", "env", "nohup", "sudo", "command", "exec", "until", "while", "for", "if"}
_SEG_RE = re.compile(r"\s*(?:&&|\|\||;|\||\n|\$\(|`|\(|\))\s*")
_ASSIGN_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=")


def _words(seg):
    """Shell words with redirections folded away; an output target is kept as '>target'."""
    try:
        w = shlex.split(seg, comments=True)
    except ValueError:
        w = seg.split()
    out, i = [], 0
    while i < len(w):
        x = w[i]
        if x.startswith("<<") or x in ("2>&1", ">&2", "1>&2", "&", "<"):
            i += 2 if x == "<" else 1
            continue
        m = re.match(r"^(?:1|2|&)?>>?(.*)$", x)
        if m:
            tgt = m.group(1) or (w[i + 1] if i + 1 < len(w) else "")
            if tgt and tgt != "/dev/null":
                out.append(">" + tgt)
            i += 1 if m.group(1) else 2
            continue
        out.append(x)
        i += 1
    return out


def _segments(cmd):
    for seg in _SEG_RE.split(cmd or ""):
        w = _words(seg)
        while w and (_ASSIGN_RE.match(w[0]) or w[0] in _SKIP or w[0].startswith("-")):
            if w[0] in ("for", "while", "until", "if", "cd", "pushd", "source", ".", "export", "unset", "local", "trap", "sleep", "echo", "printf", "set", ":", "true"):
                w = []  # the rest of the clause is the keyword's own arguments
                break
            w = w[1:]
        if w:
            yield w


def _arg(w, skip_flags=True):
    for x in w[1:]:
        if skip_flags and x.startswith("-"):
            continue
        return x
    return ""


def _what(w):
    outs = [x[1:] for x in w if x.startswith(">")]
    w = [x for x in w if not x.startswith(">")]
    if not w:
        return None
    h = base(w[0]).lower()
    a1 = _arg(w)
    rest = [x for x in w[1:] if not x.startswith("-")]
    if h in ("python", "python3", "node", "deno", "bun", "ruby", "perl") or re.match(r"python3\.\d+$", h):
        if "-c" in w or "-e" in w or "-" in w or not rest:
            return "Running a %s snippet" % ("Python" if h.startswith("python") else h.capitalize())
        if "-m" in w:
            mod = w[w.index("-m") + 1] if w.index("-m") + 1 < len(w) else ""
            return "Running the tests" if mod in ("pytest", "unittest") else "Running " + mod
        if rest and rest[0] != "-":
            return "Running " + base(rest[0])
        return "Running a %s snippet" % ("Python" if h.startswith("python") else h.capitalize())
    if h == "git":
        g = [x for k, x in enumerate(w[1:]) if not (x.startswith("-") or (k and w[k] in ("-C", "-c", "--git-dir", "--work-tree")))]
        sub = g[0] if g else ""
        return {"status": "Checking git status", "diff": "Looking at the changes", "log": "Reading the git history", "show": "Looking at a commit",
                "add": "Staging changes", "commit": "Committing changes", "push": "Pushing to the remote", "pull": "Pulling the latest changes",
                "fetch": "Fetching from the remote", "checkout": "Switching branches", "switch": "Switching branches", "branch": "Looking at branches",
                "merge": "Merging branches", "rebase": "Rebasing", "stash": "Stashing changes", "clone": "Cloning a repository", "worktree": "Managing worktrees",
                "blame": "Checking who changed what", "grep": "Searching the repository", "rev-parse": "Checking the repository", "ls-files": "Listing tracked files",
                "tag": "Tagging a release", "reset": "Resetting changes", "restore": "Restoring files", "cherry-pick": "Picking a commit", "remote": "Checking remotes"}.get(sub, "Using git")
    if h in ("npm", "pnpm", "yarn", "bun", "npx", "pnpx", "bunx"):
        sub = a1 if h not in ("npx", "pnpx", "bunx") else ""
        script = rest[1] if sub == "run" and len(rest) > 1 else sub if sub not in ("run", "exec") else ""
        if h in ("npx", "pnpx", "bunx"):
            script = a1
        s = script.lower()
        if s in ("install", "i", "ci", "add"):
            return "Installing packages"
        if "test" in s or s in ("vitest", "jest", "playwright", "mocha"):
            return "Running the tests"
        if "build" in s or s == "vite" and "build" in w:
            return "Building the project"
        if "lint" in s or s in ("eslint", "biome", "prettier"):
            return "Linting the code"
        if "typecheck" in s or s in ("tsc", "vue-tsc") or "type-check" in s:
            return "Type-checking"
        if s in ("dev", "start", "serve", "preview"):
            return "Starting the dev server"
        return "Running the %s script" % script if script else "Using " + h
    if h in ("tsc", "vue-tsc", "mypy", "pyright"):
        return "Type-checking"
    if h in ("pytest", "vitest", "jest", "rspec", "phpunit") or (h in ("go", "cargo", "swift", "dotnet", "mix") and a1 == "test"):
        return "Running the tests"
    if h in ("make", "cmake", "ninja", "xcodebuild", "gradle", "gradlew", "mvn") or (h in ("go", "cargo", "swift", "dotnet") and a1 == "build"):
        return "Building the project"
    if h in ("eslint", "ruff", "flake8", "pylint", "swiftlint", "rubocop", "prettier", "black"):
        return "Linting the code"
    if h in ("grep", "rg", "ag", "ack", "egrep", "fgrep"):
        pat = next((x for x in w[1:] if not x.startswith("-")), "")
        pat = re.sub(r"\\[|bswdW]|[\\^$()\[\]{}*+?]", " ", pat).split("|")[0].strip()
        pat = re.sub(r"\s+", " ", pat)
        return 'Searching for “%s”' % short(pat, 32) if 2 < len(pat) and not _PATH_RE.search(pat) else "Searching the files"
    if h in ("find", "fd", "locate", "mdfind"):
        return "Finding files"
    if h in ("ls", "tree", "exa", "eza", "du", "stat"):
        return "Listing files"
    if outs and h in ("cat", "echo", "printf", "tee"):
        return "Writing " + base(outs[-1])
    if h in ("cat", "head", "tail", "less", "more", "bat", "nl") or (h == "sed" and "-n" in w) or h == "awk":
        f = next((x for x in reversed(w[1:]) if not x.startswith("-") and ("." in base(x) or "/" in x)), "")
        return "Reading " + base(f) if f else "Reading a file"
    if h == "sed" and any(x.startswith("-i") for x in w):
        f = next((x for x in reversed(w[1:]) if not x.startswith("-") and "." in base(x) and "/" in x or x.endswith((".py", ".ts", ".tsx", ".css", ".json", ".md", ".js", ".swift", ".html"))), "")
        return "Editing " + base(f) if f else "Editing a file"
    if h in ("wc",):
        return "Counting lines"
    if h in ("jq", "yq"):
        return "Reading JSON"
    if h in ("mkdir",):
        return "Creating a folder"
    if h in ("rm", "rmdir", "trash"):
        return "Deleting files"
    if h in ("mv",):
        return "Moving files"
    if h in ("cp", "rsync", "ditto"):
        return "Copying files"
    if h in ("touch",):
        return "Creating a file"
    if h in ("chmod", "chown"):
        return "Changing file permissions"
    if h in ("curl", "wget", "http", "xh"):
        u = next((x for x in w[1:] if x.startswith(("http://", "https://"))), "")
        host = urlparse(u).netloc
        if host.split(":")[0] in ("127.0.0.1", "localhost", "0.0.0.0"):
            return "Calling the local server"
        return "Calling " + host if host else "Making a web request"
    if h in ("lsof", "ps", "pgrep", "top", "netstat"):
        return "Checking running processes"
    if h in ("kill", "pkill", "killall"):
        return "Stopping a process"
    if h in ("docker", "podman", "docker-compose"):
        return "Running Docker"
    if h in ("kubectl", "helm"):
        return "Working with Kubernetes"
    if h in ("gh",):
        return "Using GitHub"
    if h in ("glab",):
        return "Using GitLab"
    if h in ("brew", "pip", "pip3", "uv", "poetry", "gem", "apt", "apt-get", "pod"):
        return "Installing packages" if a1 in ("install", "add", "sync") else "Using " + h
    if h in ("sqlite3", "psql", "mysql", "clickhouse", "clickhouse-client", "duckdb"):
        return "Querying the database"
    if h in ("ssh", "scp", "sftp"):
        return "Connecting to another machine"
    if h in ("ffmpeg", "ffprobe", "sips", "magick", "convert", "pngquant", "cwebp"):
        return "Processing media"
    if h in ("open",):
        return "Opening " + base(a1) if a1 else "Opening a file"
    if h in ("tar", "zip", "unzip", "gzip", "gunzip"):
        return "Packing files" if h in ("tar", "zip", "gzip") and not ("-x" in w or "x" in a1) else "Unpacking files"
    if h in ("diff", "cmp", "comm"):
        return "Comparing files"
    if h in ("date", "whoami", "uname", "which", "pwd", "hostname", "sw_vers", "defaults", "scutil", "ipconfig", "id"):
        return "Checking the system"
    if h in ("xcrun", "simctl"):
        return "Using the iOS Simulator"
    if h in ("claude",):
        return "Using the Claude CLI"
    if h.endswith(".sh") or h.startswith("./"):
        return "Running " + base(w[0])
    return None


def describe_bash(inp):
    desc = (inp.get("description") or "").strip().rstrip(".")
    if desc:
        return short(_gerund(desc[0].upper() + desc[1:]), 80)
    for w in _segments(inp.get("command") or ""):
        t = _what(w)
        if t:
            return t
    return "Running a shell command"


def friendly(name, inp):
    return clean(_friendly(name, inp))


def _friendly(name, inp):
    inp = inp or {}
    if name == "Bash":
        return describe_bash(inp)
    if name == "Read":
        return "Reading " + base(inp.get("file_path"))
    if name == "Write":
        return "Writing " + base(inp.get("file_path"))
    if name in ("Edit", "MultiEdit"):
        return "Editing " + base(inp.get("file_path"))
    if name == "WebSearch":
        return "Searching the web: " + short(inp.get("query"), 70)
    if name == "WebFetch":
        u = urlparse(inp.get("url") or "")
        return "Reading a web page: " + short((u.netloc + u.path), 60)
    if name == "Grep" or name == "Glob":
        return "Searching the files"
    if name == "Skill":
        return "Loading the %s skill" % inp.get("skill", "")
    if name == "ToolSearch":
        return "Looking up tools"
    if name == "TaskStop":
        return "Stopping a background task"
    if name == "SubagentHandback":
        return "Handing in the report"
    if name.startswith("mcp__"):
        tail = name.split("__", 2)[-1] if name.count("__") >= 2 else name
        low = name.lower()
        if "clickhouse" in low or "run_query" in low or "aa0287bb" in low:
            return "Querying ClickHouse"
        if "claude_browser" in low or "claude-in-chrome" in low:
            if tail.endswith("navigate"):
                return "Opening " + short(inp.get("url"), 60) + " in the browser"
            if tail.endswith("computer"):
                a = inp.get("action", "")
                return "Looking at the page in the browser" if a in ("screenshot", "zoom") else "Clicking around in the browser"
            if tail.endswith("resize_window"):
                return "Resizing the browser window"
            if tail.endswith("javascript_tool"):
                return "Inspecting the page in the browser"
            if tail.startswith("preview_start"):
                return "Starting a preview server"
            if "console" in tail:
                return "Checking the browser console"
            if tail.endswith(("read_page", "get_page_text", "find")):
                return "Reading the page in the browser"
            return "Using the browser"
        if "slack" in low:
            return "Reading Slack" if ("read" in tail) else "Searching Slack"
        if "confluence" in low:
            return "Searching Confluence" if "search" in tail else "Reading a Confluence page"
        if "jira" in low:
            return "Looking at Jira"
        if "read_doc" in low:
            return "Reading a Google Doc"
        if "savvy-progress" in low:
            return "Updating its progress bar"
        if "ebd2029d" in low or "figma" in low:
            return "Looking at Figma"
        return "Using " + tail.replace("_", " ")
    if name == "StructuredOutput":
        return "Handing in its result"
    return "Using " + name


# ---------------------------------------------------------------- transcript parsing (incremental)
TS_RE = re.compile(rb'"timestamp":"([^"]+)"')
TOOL_ID_RE = re.compile(rb'"tool_use_id":"([^"]+)"')
_cache = {}  # transcript path -> parse state (see new_state); evicted by sweep() when idle
_lock = threading.Lock()  # guards everything above except the agent-detail cache, which has its own lock


# tool calls grouped into a few kinds people recognise, for the Bridge's tool-mix bar
_KINDS = {"Read": "Read", "NotebookRead": "Read", "Grep": "Search", "Glob": "Search", "LS": "Search", "ToolSearch": "Search",
          "Bash": "Shell", "Edit": "Edit", "MultiEdit": "Edit", "Write": "Edit", "NotebookEdit": "Edit",
          "WebFetch": "Web", "WebSearch": "Web", "Agent": "Agents", "Task": "Agents"}


def _tool_kind(nm):
    return _KINDS.get(nm or "", "Other")


def new_state():
    return {"offset": 0, "tools": 0, "last_tool": None, "last_tool_ts": None, "last_text": None, "last_text_ts": None, "since_text": 0,
            "first_ts": None, "last_ts": None, "files": {}, "events": [], "tstamps": [], "calls": [],
            "ids": {}, "errors": [], "brief": None, "usage": {},
            # tool calls per minute (minute number -> count) and the earliest call, for the run's heat strip
            "minutes": {}, "tmin": None, "final": False,
            "used": time.time(), "dv": None}


HARNESS_TASK = "[Workflow harness — computed task]"


def brief_from(text):
    """The task an agent was given, without the harness preamble around it."""
    if not isinstance(text, str):
        return None
    if text.startswith(HARNESS_TASK):
        i = text.find("follows:\n")
        body = text[i + len("follows:\n"):] if i >= 0 else text
        return "\n".join(l[2:] if l.startswith("  ") else l for l in body.split("\n")).strip() or None
    if text.startswith(("[Workflow harness", "<system-reminder>")):
        return None
    return text.strip() or None


def _result_text(c):
    if isinstance(c, list):
        c = " ".join(x.get("text", "") for x in c if isinstance(x, dict))
    return short(clean(c if isinstance(c, str) else ""), 220)


def read_transcript(path):
    try:
        st = os.stat(path)
    except OSError:
        return None
    s = _cache.get(path)
    if s is None or st.st_size < s["offset"]:
        s = new_state()
        _cache[path] = s
    s["used"] = time.time()
    if st.st_size == s["offset"]:
        return s
    with open(path, "rb") as f:
        f.seek(s["offset"])
        chunk = f.read()
    end = chunk.rfind(b"\n")
    if end < 0:
        return s  # partial line only; wait for the rest
    s["offset"] += end + 1
    for line in chunk[: end + 1].split(b"\n"):
        if not line.strip():
            continue
        m = TS_RE.search(line)
        ts = parse_ts(m.group(1).decode()) if m else None
        if ts:
            if s["first_ts"] is None:
                s["first_ts"] = ts
            s["last_ts"] = ts
        if b'"type":"user"' in line:
            s["final"] = False
            if s["brief"] is None or b'"is_error":true' in line:
                try:
                    d = json.loads(line)
                except Exception:
                    continue
                content = (d.get("message") or {}).get("content")
                if s["brief"] is None and isinstance(content, str):
                    s["brief"] = brief_from(content)
                if isinstance(content, list):
                    for it in content:
                        if isinstance(it, dict) and it.get("type") == "tool_result":
                            what = s["ids"].pop(it.get("tool_use_id"), None)  # a finished call is only kept for errors
                            if it.get("is_error"):
                                what = what or "A tool call"
                                msg = _result_text(it.get("content"))
                                s["errors"].append((ts, what, msg))
                                s["events"].append({"ts": ts, "kind": "error", "text": "Error while %s: %s" % (what[:1].lower() + what[1:], short(msg, 90))})
            else:
                for m in TOOL_ID_RE.finditer(line):
                    s["ids"].pop(m.group(1).decode("utf-8", "replace"), None)
            continue
        if b'"type":"assistant"' not in line:
            continue
        try:
            d = json.loads(line)
        except Exception:
            continue
        if d.get("type") != "assistant":
            continue
        msg = d.get("message") or {}
        # one API response is split over several transcript lines that repeat its usage: keep one per message id
        if msg.get("id") and isinstance(msg.get("usage"), dict):
            s["usage"][msg["id"]] = _compact_usage(msg.get("model"), msg["usage"])
        content = msg.get("content")
        if not isinstance(content, list):
            continue
        kinds = {it.get("type") for it in content if isinstance(it, dict)}
        if "tool_use" in kinds:
            s["final"] = False
        elif "text" in kinds:
            s["final"] = True
        for it in content:
            if not isinstance(it, dict):
                continue
            if it.get("type") == "tool_use":
                nm, inp = it.get("name", ""), it.get("input") or {}
                s["tools"] += 1
                txt = friendly(nm, inp)
                if it.get("id"):
                    s["ids"][it["id"]] = txt
                if ts:
                    s["tstamps"].append(ts)
                    s["calls"].append((ts, txt))
                    mi = int(ts // 60)
                    s["minutes"][mi] = s["minutes"].get(mi, 0) + 1
                    if s["tmin"] is None or ts < s["tmin"]:
                        s["tmin"] = ts
                if nm != "SubagentHandback":
                    s["last_tool"], s["last_tool_ts"] = txt, ts
                s["events"].append({"ts": ts, "kind": "tool", "text": txt})
                s["since_text"] = s.get("since_text", 0) + 1
                k = _tool_kind(nm)
                m = s.setdefault("mix", {})
                m[k] = m.get(k, 0) + 1
                if nm in ("Write", "Edit", "MultiEdit") and inp.get("file_path"):
                    s["files"][inp["file_path"]] = ts
            elif it.get("type") == "text":
                t = short(clean(it.get("text")), 140)
                if t:
                    s["last_text"], s["last_text_ts"], s["since_text"] = t, ts, 0
                    s["events"].append({"ts": ts, "kind": "said", "text": t})
        del s["events"][:-25]
    return s


def _tok(u):
    cc = u.get("cache_creation") or {}
    cw = u.get("cache_creation_input_tokens") or 0
    cw1 = cc.get("ephemeral_1h_input_tokens") or 0
    return [u.get("input_tokens") or 0, u.get("output_tokens") or 0, u.get("cache_read_input_tokens") or 0, max(0, cw - cw1), cw1]


def _compact_usage(model, u):
    """What usage_groups needs from one message's usage, as small tuples: (model, fast, tokens, extra iterations)."""
    its = tuple((it.get("model") or model, str(it["type"]).replace("_message", ""), tuple(_tok(it)))
                for it in (u.get("iterations") or []) if isinstance(it, dict) and it.get("type") not in (None, "message"))
    return (model, u.get("speed") == "fast", tuple(_tok(u)), its)


def usage_groups(tr):
    """Token counts by model and kind. kind "main" is the agent's own calls (top-level usage);
    other kinds, such as advisor calls, appear only in usage.iterations and are billed on their own model."""
    g = {}
    def add(model, kind, fast, v):
        k = (model or "unknown", kind, fast)
        row = g.setdefault(k, [0, 0, 0, 0, 0, 0])
        for i, x in enumerate(v):
            row[i] += x
        row[5] += 1
    for model, fast, tok, its in tr["usage"].values():
        add(model, "main", fast, tok)
        for m2, kind, t2 in its:
            add(m2, kind, fast, t2)
    return [{"model": m, "kind": k, "fast": f, "input": v[0], "output": v[1], "cache_read": v[2],
             "cache_write_5m": v[3], "cache_write_1h": v[4], "calls": v[5]} for (m, k, f), v in sorted(g.items())]


def main_model(tr):
    c = {}
    for v in tr["usage"].values():
        if v[0]:
            c[v[0]] = c.get(v[0], 0) + 1
    return max(c, key=c.get) if c else None


def pack_calls(calls, cap=500):
    acts, idx, out = [], {}, []
    for t, x in calls[-cap:]:
        if x not in idx:
            idx[x] = len(acts)
            acts.append(x)
        out.append([round(t, 1), idx[x]])
    return out, acts


def spans_from(tstamps, gap=150.0, pad=12.0):
    """Merge tool-call timestamps into active spans (epoch seconds)."""
    out = []
    for t in sorted(tstamps):
        if out and t - out[-1][1] <= gap:
            out[-1][1] = t
        else:
            out.append([t, t])
    return [[round(a, 1), round(b + pad, 1)] for a, b in out]


def derived(tr):
    """Per-agent values that only change when new transcript lines were read, so a poll recomputes them
    only for agents that moved (recomputing them for every agent, every poll, is what made big runs slow)."""
    dv = tr.get("dv")
    if dv is None or dv["offset"] != tr["offset"]:
        pk = pack_calls(tr["calls"])
        dv = {"offset": tr["offset"], "usage": usage_groups(tr), "model": main_model(tr),
              "spans": spans_from(tr["tstamps"]), "calls": pk[0], "acts": pk[1],
              "brief": short_md(tr["brief"], 8000) if tr["brief"] else None}
        tr["dv"] = dv
    return dv


# ---------------------------------------------------------------- runs
_script_cache = {}
_script_neg = {}  # run dir -> (expires, empty info): a run whose script is not found yet is looked for again after a while
SCRIPT_NEG_TTL = 10.0
_runs_cache = {"t": None, "dirs": []}  # the folder walk behind run_dirs
RUNS_TTL = 5.0
RUNS_MISS_GAP = 1.0  # a requested run id that is not listed triggers a rescan, at most this often
_born_cache = {}


def run_dirs(force=False):
    """Run folders. The walk lstats every session folder in ~/.claude/projects, so it is cached for a few
    seconds; `force` (a run id that is not listed) rescans sooner."""
    now = time.monotonic()
    t = _runs_cache["t"]
    if t is None or now - t >= RUNS_TTL or (force and now - t >= RUNS_MISS_GAP):
        _runs_cache["dirs"] = [p for p in glob.glob(os.path.join(PROJECTS_ROOT, "*", "*", "subagents", "workflows", "wf_*")) if os.path.isdir(p)]
        _runs_cache["t"] = now
    return _runs_cache["dirs"]


def shallow_mtime(d):
    m = os.path.getmtime(d)
    try:
        m = max(m, os.path.getmtime(os.path.join(d, "journal.jsonl")))
    except OSError:
        pass
    return m


def deep_mtime(d):
    m = shallow_mtime(d)
    for f in glob.glob(os.path.join(d, "agent-*.jsonl")):
        try:
            m = max(m, os.path.getmtime(f))
        except OSError:
            pass
    return m


_journal_cache = {}  # run dir -> (size, mtime_ns, rows, last used)


def read_journal(d):
    path = os.path.join(d, "journal.jsonl")
    try:
        st = os.stat(path)
    except OSError:
        return []
    hit = _journal_cache.get(d)
    if hit and hit[0] == st.st_size and hit[1] == st.st_mtime_ns:
        _journal_cache[d] = hit[:3] + (time.time(),)
        return hit[2]
    rows = []
    try:
        with open(path, "rb") as f:
            for line in f.read().split(b"\n"):
                try:
                    rows.append(json.loads(line))
                except Exception:
                    pass  # blank or partially written line
    except OSError:
        return []
    _journal_cache[d] = (st.st_size, st.st_mtime_ns, rows, time.time())
    return rows


def read_script(d):
    """Parse the run's script, found in its own session folder (<session>/workflows/scripts)."""
    run_id = os.path.basename(d)
    if d in _script_cache:
        return _script_cache[d]
    now = time.monotonic()
    neg = _script_neg.get(d)
    if neg and now < neg[0]:
        return neg[1]
    info = {"name": None, "phases": [], "labels": []}
    session = os.path.dirname(os.path.dirname(os.path.dirname(d)))
    files = glob.glob(os.path.join(session, "workflows", "scripts", "*" + run_id + ".js"))
    if not files:
        _script_neg[d] = (now + SCRIPT_NEG_TTL, info)  # the script may appear shortly after the run starts
        return info
    try:
        txt = open(files[0], encoding="utf-8", errors="replace").read()
    except OSError:
        _script_neg[d] = (now + SCRIPT_NEG_TTL, info)
        return info
    info["name"] = (re.search(r"name:\s*'([^']+)'", txt) or [None, None])[1]
    for m in re.finditer(r"\{\s*title:\s*'([^']+)'(?:,\s*detail:\s*'([^']*)')?", txt):
        info["phases"].append({"title": m.group(1), "detail": m.group(2) or ""})
    for m in re.finditer(r"label:\s*'([^'$`]+)',\s*phase:\s*'([^']+)'", txt):
        info["labels"].append((m.group(1), m.group(2)))
    for m in re.finditer(r"\{\s*key:\s*'([\w-]+)',\s*out:", txt):
        info["labels"].append(("research:" + m.group(1), "Research"))
    _script_cache[d] = info
    _script_neg.pop(d, None)
    return info


def _first_agent_ts(d):
    """When the run's first agent started, from the first timestamp in its transcript."""
    try:
        with open(os.path.join(d, "journal.jsonl"), "rb") as f:
            for _, line in zip(range(60), f):
                m = re.search(rb'"agentId":"([A-Za-z0-9_-]+)"', line)
                if m:
                    with open(os.path.join(d, "agent-%s.jsonl" % m.group(1).decode()), "rb") as t:
                        ts = TS_RE.search(t.read(65536))
                    return parse_ts(ts.group(1).decode()) if ts else None
    except OSError:
        pass
    return None


def _born(d, st):
    """When the run began. Fixed once known: a file's ctime or mtime moves with every write, so without a
    birth time (Linux before Python 3.12) the first agent's first timestamp is used."""
    b = _born_cache.get(d)
    if b is None:
        b = getattr(st, "st_birthtime", None)
        if b is None and os.name != "nt":  # on Windows ctime is the creation time
            b = _first_agent_ts(d)
        if b is None:
            b = min(st.st_mtime, st.st_ctime)
        _born_cache[d] = b
    return b


def list_runs(force=False):
    """Cheap: stats folders only. Only the three newest candidates get a deeper look at transcript mtimes."""
    out = []
    for d in run_dirs(force):
        try:
            try:
                born = _born(d, os.stat(os.path.join(d, "journal.jsonl")))
            except OSError:
                born = os.path.getmtime(d)
            out.append({"id": os.path.basename(d), "dir": d, "mtime": shallow_mtime(d), "born": born})
        except OSError:
            continue  # the folder was deleted since the last scan
    out.sort(key=lambda r: r["mtime"], reverse=True)
    for r in out[:3]:
        r["mtime"] = deep_mtime(r["dir"])
    out.sort(key=lambda r: r["mtime"], reverse=True)
    for r in out:
        r["name"] = read_script(r["dir"])["name"] or r["id"]
        # the Claude project folder the run belongs to, e.g. "-Users-me-Code-shop" -> "shop"
        slug = os.path.basename(os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(r["dir"])))))
        r["project"] = slug.strip("-").split("-")[-1] if slug else ""
    return out


def build_status(run_id=None):
    now = time.time()
    runs = list_runs()
    if run_id and not any(r["id"] == run_id for r in runs):
        runs = list_runs(force=True)  # a run that started since the last folder scan
    if not runs:
        return {"error": "no runs found", "runs": [], "now": iso(now)}
    ids = [r["id"] for r in runs]
    if run_id not in ids:
        run_id = ids[0]
    d = next(r["dir"] for r in runs if r["id"] == run_id)
    script = read_script(d)
    journal = read_journal(d)

    agents, by_key, seen_labels = [], {}, set()
    for row in journal:
        if row.get("type") == "started":
            aid = row.get("agentId") or row.get("key")
            a = {"id": aid, "key": row.get("key"), "label": row.get("label") or "",
                 "phase": row.get("phase") or "", "status": "running", "result": None}
            agents.append(a)
            by_key[row.get("key")] = a
            seen_labels.add(a["label"])
        elif row.get("type") == "result":
            a = by_key.get(row.get("key"))
            if a:
                a["status"] = "done"
                if "_res" not in row:  # cached with the journal rows, which are re-parsed only when the file changes
                    row["_res"] = short_md(row.get("result"))
                a["result"] = row["_res"]

    newest = {}
    for a in agents:
        newest[a["label"]] = a
    for a in agents:
        if a["label"] and newest.get(a["label"]) is not a:
            a["status"] = "retried"

    # stopped: nothing has happened for a long time and the run is not finished
    last_any = 0
    trs = {}
    for a in agents:
        tr0 = trs[a["id"]] = read_transcript(os.path.join(d, "agent-%s.jsonl" % a["id"]))
        if tr0 and tr0["last_ts"]:
            last_any = max(last_any, tr0["last_ts"])
    open_work = any(a["status"] == "running" for a in agents) or any(l not in seen_labels for l, _ in script["labels"])
    stopped = bool(agents) and open_work and last_any and now - last_any > STALE_S
    if stopped:
        for a in agents:
            if a["status"] == "running":
                a["status"] = "stopped"

    out_agents, events = [], []
    labels_count = {}
    pool_seen = {}
    for a in agents:
        meta = {}
        try:
            with open(os.path.join(d, "agent-%s.meta.json" % a["id"]), encoding="utf-8", errors="replace") as f:
                meta = json.load(f)
        except Exception:
            pass
        label = a["label"] or meta.get("description") or a["id"]
        phase = a["phase"] or meta.get("workflowPhase") or "Other"
        tr = trs.get(a["id"]) or new_state()
        dv = derived(tr)
        labels_count[label] = labels_count.get(label, 0) + 1
        al = cast_for(label, pool_seen, dv["brief"])
        start, last = tr["first_ts"], tr["last_ts"]
        end = now if a["status"] == "running" else (last or now)
        files = [{"path": p, "name": base(p), "url": file_url(p), "ts": iso(t)} for p, t in tr["files"].items()]
        out_agents.append({
            "id": a["id"], "label": label, "phase": phase, "status": a["status"],
            "attempt": labels_count[label],
            "model": dv["model"] or meta.get("model"),
            "usage": dv["usage"],
            "start": iso(start), "last_activity": iso(last), "end": None if a["status"] == "running" else iso(last),
            "elapsed_s": int(end - start) if start else 0,
            "idle_s": int(now - last) if (last and a["status"] == "running") else 0,
            "spans": dv["spans"],
            "calls": dv["calls"],
            "acts": dv["acts"],
            "tool_calls": tr["tools"], "now": tr["last_tool"], "now_ts": iso(tr["last_tool_ts"]),
            "said": tr["last_text"], "said_ts": iso(tr["last_text_ts"]), "said_calls": tr.get("since_text", 0), "mix": dict(tr.get("mix") or {}), "files": files, "result": a["result"],
            "brief": dv["brief"],
            "errors": len(tr["errors"]),
            "err_list": [{"ts": iso(t), "tool": w, "text": m} for t, w, m in tr["errors"][-30:]][::-1],
            "err_ts": [round(t, 1) for t, _, _ in tr["errors"] if t],
            "events": [{"ts": iso(e["ts"]), "kind": e["kind"], "text": e["text"]} for e in reversed(tr["events"][-10:])], **al,
        })
        for e in tr["events"][-25:]:
            events.append({"ts": e["ts"], "kind": e["kind"], "text": e["text"], "alias": al["alias"], "label": label, "agent": a["id"], "avatar": al["avatar"]})
        if start:
            events.append({"ts": start, "kind": "started", "text": "Clocked in", "alias": al["alias"], "label": label, "agent": a["id"], "avatar": al["avatar"]})
        if a["status"] == "done" and last:
            events.append({"ts": last, "kind": "done", "text": "Handed in the work", "alias": al["alias"], "label": label, "agent": a["id"], "avatar": al["avatar"]})

    # queued: in the script but never started
    for label, phase in script["labels"]:
        if label in seen_labels:
            continue
        seen_labels.add(label)
        al = cast_for(label, pool_seen)
        out_agents.append({"id": "q:" + label, "label": label, "phase": phase, "status": "queued", "attempt": 1,
                           "model": None, "usage": [], "start": None, "last_activity": None, "end": None, "elapsed_s": 0, "idle_s": 0,
                           "tool_calls": 0, "now": None, "now_ts": None, "said": None, "said_ts": None, "said_calls": 0, "mix": {}, "files": [], "result": None, "brief": None, "errors": 0, "err_list": [], "err_ts": [], "events": [], "spans": [], "calls": [], "acts": [], **al})

    events.sort(key=lambda e: e["ts"] or 0, reverse=True)
    events = [dict(e, ts=iso(e["ts"])) for e in events[:160]]

    counted = [a for a in out_agents if a["status"] != "retried"]
    order = [p["title"] for p in script["phases"]]
    details = {p["title"]: p["detail"] for p in script["phases"]}
    for a in out_agents:
        if a["phase"] not in order:
            order.append(a["phase"])
    phases = []
    for t in order:
        mem = [a for a in counted if a["phase"] == t]
        phases.append({"title": t, "detail": details.get(t, ""), "total": len(mem),
                       "done": sum(a["status"] == "done" for a in mem),
                       "running": sum(a["status"] == "running" for a in mem),
                       "queued": sum(a["status"] == "queued" for a in mem),
                       "stopped": sum(a["status"] == "stopped" for a in mem)})
    out_agents.sort(key=lambda a: (order.index(a["phase"]), a["start"] or "9999", a["label"]))
    started = min((a["start"] for a in out_agents if a["start"]), default=None)
    total = len(counted)
    done = sum(a["status"] == "done" for a in counted)
    running = sum(a["status"] == "running" for a in counted)
    per_agent = [tr0 for tr0 in trs.values() if tr0 and tr0["tmin"] is not None]
    ends = [parse_ts(a["last_activity"]) for a in out_agents if a["status"] == "done" and a["last_activity"]]
    complete = bool(counted) and all(a["status"] == "done" for a in counted)
    ended = max(ends) if (complete and ends) else None
    if stopped:
        ended = last_any
    heat = {"start": None, "step": 60, "counts": []}
    if per_agent:
        t0 = int(min(tr0["tmin"] for tr0 in per_agent) // 60 * 60)
        t1 = int((ended or now) // 60 * 60)
        counts = [0] * (max(0, (t1 - t0) // 60) + 1)
        for tr0 in per_agent:
            for mi, c in tr0["minutes"].items():
                i = mi - t0 // 60
                if 0 <= i < len(counts):
                    counts[i] += c
        heat = {"start": t0, "step": 60, "counts": counts}
    return {
        "heat": heat,
        "run": {"id": run_id, "ended": iso(ended), "name": script["name"] or run_id, "started": started,
                "total": total, "done": done, "running": running,
                "last_activity": iso(last_any or None), "idle_s": int(now - last_any) if last_any else 0,
                "state": "complete" if total and done == total else ("stopped" if stopped else ("working" if running else "idle"))},
        "runs": [{"id": r["id"], "name": r["name"], "mtime": iso(r["mtime"]), "born": iso(r["born"]), "project": r.get("project", ""), "current": r["id"] == run_id} for r in runs],
        "phases": phases, "agents": out_agents, "events": events, "now": iso(now),
    }


# ---------------------------------------------------------------- response cache and eviction
_status_cache = {}  # requested run id (or None) -> (time, serialised body)
STATUS_TTL = 1.0
IDLE_S = 600  # a transcript, journal or detail nobody has read for this long is dropped
MAX_STATES = 2000  # transcript states kept at most; far above the agents of any one run
_last_sweep = 0.0


FLEET_TTL = 3.0
_fleet_cache = {"t": 0.0, "hours": None, "body": None}
SESSIONS_DIR = os.path.expanduser(os.environ.get("SIMMER_SESSIONS") or "~/.claude/sessions")
_head_cache, _tail_cache, _title_cache = {}, {}, {}
_TITLE_RE = re.compile(rb'"customTitle":"((?:[^"\\]|\\.)*)"')
_CWD_RE = re.compile(rb'"cwd":"((?:[^"\\]|\\.)*)"')
_TS_TAIL_RE = re.compile(rb'"timestamp":"([^"]+)"')
# why a session waits: the plugin's Notification, Stop and UserPromptSubmit hooks append one line per event here
ATTENTION_FILE = os.path.expanduser(os.environ.get("SIMMER_ATTENTION") or "~/.claude/simmer/attention.jsonl")
_attn_cache = {"key": None, "by": {}}


def live_sessions():
    """Claude Code's own register of running sessions: one <pid>.json per session with its id, folder, name and
    busy/idle status. Only those .json files are read (never the .key files beside them), and an entry counts only
    while its process is alive."""
    out = {}
    for f in glob.glob(os.path.join(SESSIONS_DIR, "*.json")):
        try:
            with open(f) as fh:
                d = json.load(fh)
            os.kill(int(d["pid"]), 0)
        except Exception:
            continue
        sid = d.get("sessionId")
        if sid:
            out[sid] = {"status": d.get("status") or "idle", "cwd": d.get("cwd") or "", "name": d.get("name") or "",
                        "updated": (d.get("statusUpdatedAt") or d.get("updatedAt") or 0) / 1000}
    return out


def read_attention():
    """session id -> its latest attention record {kind, message, ts}. kind is permission (a permission prompt is
    open), reply (Claude Code says it waits for input) or finished (the turn ended); a clear record, written when
    the user sends a prompt, removes the session. Only the end of the file is read, and only when it changed."""
    try:
        st = os.stat(ATTENTION_FILE)
    except OSError:
        return {}
    key = (st.st_mtime, st.st_size)
    if _attn_cache["key"] == key:
        return _attn_cache["by"]
    by = {}
    try:
        with open(ATTENTION_FILE, "rb") as f:
            f.seek(max(0, st.st_size - 300000))
            lines = f.read().split(b"\n")
        if st.st_size > 300000:
            lines = lines[1:]  # the first line may be cut
        for ln in lines:
            if not ln.strip():
                continue
            try:
                r = json.loads(ln)
                sid, kind = r["session_id"], r["kind"]
            except Exception:
                continue
            if kind == "clear":
                by.pop(sid, None)
            elif kind in ("permission", "reply", "finished"):
                # a reply notice that follows a finished turn keeps the turn's closing words
                prev = by.get(sid)
                msg = short(clean(str(r.get("message") or "")), 300)
                if kind == "reply" and prev and prev["kind"] == "finished" and prev["message"]:
                    msg = prev["message"]
                by[sid] = {"kind": kind, "message": msg, "ts": float(r.get("ts") or 0)}
    except Exception:
        pass
    _attn_cache.update(key=key, by=by)
    return by


def _session_paths():
    """session id -> its main transcript, for every project."""
    return {os.path.basename(p)[:-6]: p for p in glob.glob(os.path.join(PROJECTS_ROOT, "*", "*.jsonl"))}


def session_cwd(path):
    """The folder the session runs in, from the first entries of its transcript (it never changes)."""
    if path in _head_cache:
        return _head_cache[path]
    cwd = ""
    try:
        with open(path, "rb") as f:
            m = _CWD_RE.search(f.read(200000))
        if m:
            cwd = json.loads(b'"' + m.group(1) + b'"')
    except Exception:
        pass
    _head_cache[path] = cwd
    return cwd


def session_tail(path, st):
    """(title, last timestamp) from the end of the transcript, then its start for the title; cached until it changes.
    Titles are the last custom-title entry, as Claude Code shows them."""
    hit = _tail_cache.get(path)
    if hit and hit[0] == st.st_mtime:
        return hit[1], hit[2]
    title, last = None, None
    try:
        with open(path, "rb") as f:
            f.seek(max(0, st.st_size - 400000))
            tail = f.read(400000)
            found = _TITLE_RE.findall(tail)
            ts = _TS_TAIL_RE.findall(tail[-120000:])
            last = parse_ts(ts[-1].decode()) if ts else None
            if not found:
                f.seek(0)
                found = _TITLE_RE.findall(f.read(400000))
        if found:
            title = json.loads(b'"' + found[-1] + b'"')
    except Exception:
        pass
    _tail_cache[path] = (st.st_mtime, title, last)
    return title, last


def build_fleet(hours=24):
    """Every agent on this device that acted in the last `hours`: the lead of each Claude Code session, the
    subagents it started (Agent tool) and its workflow swarm agents. The window is the agent's last action, not the
    file's modified time; old files are skipped on a stat, and transcripts are read incrementally."""
    now = time.time()
    since = now - hours * 3600
    live = live_sessions()
    paths = _session_paths()
    attn = read_attention()
    sessions = {}

    def session(sid):
        if sid in sessions:
            return sessions[sid]
        p = paths.get(sid)
        title, last = (None, None)
        if p:
            try:
                title, last = session_tail(p, os.stat(p))
            except OSError:
                pass
        lv = live.get(sid)
        cwd = (lv or {}).get("cwd") or (session_cwd(p) if p else "")
        sessions[sid] = {"title": title or (lv or {}).get("name") or None, "cwd": cwd,
                         "project": os.path.basename(cwd.rstrip("/")) if cwd else "",
                         "live": bool(lv), "known": bool(p), "state": (lv or {}).get("status") if lv else "ended", "last": last}
        return sessions[sid]

    out, seen, older = [], {}, 0
    for path in glob.glob(os.path.join(PROJECTS_ROOT, "*", "*", "subagents", "agent-*.jsonl")):
        try:
            mt = os.path.getmtime(path)
        except OSError:
            continue
        if mt < since:
            older += 1
            continue
        tr = read_transcript(path)
        if not tr:
            continue
        last = tr["last_ts"] or mt
        if last < since:
            older += 1
            continue
        aid = os.path.basename(path)[len("agent-"):-len(".jsonl")]
        meta = {}
        try:
            with open(path[:-len(".jsonl")] + ".meta.json") as f:
                meta = json.load(f)
        except Exception:
            pass
        sid = os.path.basename(os.path.dirname(os.path.dirname(path)))
        ses = session(sid)
        idle = max(0, now - last)
        # finished per its metadata or its transcript ending on a final answer; a subagent can only still be
        # running while its session's process is alive; otherwise it ended without saying how
        if meta.get("finished") or tr["final"]:
            status = "done"
        elif meta.get("stoppedByUser"):
            status = "stopped"
        elif ses["live"] or not ses["known"] or idle < 120:
            status = "running"  # a session the register doesn't list (headless, older clients) still counts while active
        else:
            status = "ended"
        recent_err = sum(1 for e in tr["errors"] if e[0] and now - e[0] < 600)
        label = meta.get("description") or tr.get("brief") or "Subagent"
        al = cast_for(label, seen, tr.get("brief"))
        out.append({"id": aid, "kind": "subagent", "label": label, "type": meta.get("agentType") or "",
                    "model": meta.get("model") or "", "session": sid, "parent": meta.get("parentAgentId"),
                    "run": None, "run_name": None, "phase": None,
                    "status": status, "start": iso(tr["first_ts"]), "last": iso(last), "idle_s": int(idle),
                    "tool_calls": tr["tools"], "now": tr["last_tool"], "errors": len(tr["errors"]),
                    "err_1h": sum(1 for e in tr["errors"] if e[0] and now - e[0] < 3600),
                    "attn": ("%d %s in the last 10 min" % (recent_err, "error" if recent_err == 1 else "errors")) if status == "running" and recent_err else None,
                    "result": tr["last_text"] if status == "done" else None,
                    "said": tr["last_text"] if status == "running" and tr.get("since_text", 0) <= 4 else None,
                    "alias": al["alias"], "role": al["role"], "avatar_url": al["avatar_url"], "avatar_tint": al["avatar_tint"]})
    runs = 0
    for r in list_runs():
        if r["mtime"] < since:
            continue
        st = json.loads(status_bytes(r["id"]))
        run_state = (st.get("run") or {}).get("state")
        sid = os.path.basename(os.path.dirname(os.path.dirname(os.path.dirname(r["dir"]))))
        ses = session(sid)
        run_live = run_state not in ("complete", "stopped") and (ses["live"] or not ses["known"] or now - r["mtime"] < 120)
        counted = False
        for a in st.get("agents", []):
            last = a.get("now_ts") or a.get("start")
            if a.get("status") == "retried":
                continue  # a later attempt carries the work
            if a.get("status") == "queued" and not run_live:
                continue  # waiting for a run that is no longer going
            lt = parse_ts(last) if last else None
            if a.get("status") != "queued" and (not lt or lt < since):
                continue
            status = a.get("status")
            if status == "running" and ses["known"] and not ses["live"] and (a.get("idle_s") or 0) > 120:
                status = "ended"
            counted = True
            out.append({"id": a["id"], "kind": "swarm", "label": a.get("label") or "", "type": "workflow",
                        "model": a.get("model") or "", "session": sid, "parent": None,
                        "run": r["id"], "run_name": r["name"], "phase": a.get("phase"),
                        "status": status, "start": a.get("start"), "last": last,
                        "idle_s": max(0, int(a.get("idle_s") or 0)), "tool_calls": a.get("tool_calls", 0), "now": a.get("now"),
                        "errors": a.get("errors", 0),
                        "err_1h": sum(1 for t in a.get("err_ts") or [] if now - t < 3600),
                        "attn": "stopped before handing in" if status == "stopped" and lt and now - lt < 3600 else None,
                        "result": (a.get("result") or "")[:900] or None,
                        "said": a.get("said") if status == "running" and (a.get("said_calls") or 0) <= 4 else None,
                        "alias": a.get("alias"), "role": a.get("role"),
                        "avatar_url": a.get("avatar_url"), "avatar_tint": a.get("avatar_tint")})
        runs += counted
    # the lead of every session: live ones from Claude Code's register, ended ones that acted in the window
    for sid, p in paths.items():
        lv = live.get(sid)
        if not lv:
            try:
                if os.path.getmtime(p) < since:
                    continue
            except OSError:
                continue
        ses = session(sid)
        last = ses["last"] or (lv or {}).get("updated")
        if not lv and (not last or last < since):
            continue
        status = ("running" if lv["status"] == "busy" else "waiting") if lv else "ended"
        # why it waits, from the hooks' attention records. A permission prompt holds the session whatever the
        # register says, until the transcript moves on (answering a prompt writes the tool's result); the other
        # kinds only explain a session the register already shows as waiting
        ask_kind = ask = None
        rec = attn.get(sid) if lv else None
        if rec and rec["kind"] == "permission":
            if not ses["last"] or ses["last"] <= rec["ts"] + 3:
                status, ask_kind, ask = "waiting", "permission", rec["message"] or "Asking for permission."
                last = max(last or 0, rec["ts"])
        elif rec and status == "waiting":
            ask_kind = "reply"
            ask = rec["message"] or ("Finished its turn." if rec["kind"] == "finished" else "Waiting for your reply.")
        out.append({"id": "lead-" + sid, "kind": "lead", "label": ses["title"] or "Session", "type": "session",
                    "model": "", "session": sid, "parent": None, "run": None, "run_name": None, "phase": None,
                    "status": status, "start": None, "last": iso(last) if last else None,
                    "idle_s": 0 if status == "running" else int(max(0, now - (last or now))),
                    "ask_kind": ask_kind, "ask": ask, "err_1h": 0,
                    "tool_calls": None, "now": "Working" if status == "running" else None, "errors": 0, "attn": None,
                    "result": None, "alias": "Lead", "role": "The session itself", "avatar_url": None, "avatar_tint": None})
    out.sort(key=lambda a: a["last"] or "", reverse=True)
    for a in out:
        session(a["session"])
    return {"agents": out, "sessions": sessions, "hours": hours, "older": older, "runs": runs, "now": iso(now),
            "attention": os.path.exists(ATTENTION_FILE)}


def fleet_bytes(hours):
    """Callers hold _lock."""
    c = _fleet_cache
    if c["body"] is not None and c["hours"] == hours and time.monotonic() - c["t"] < FLEET_TTL:
        return c["body"]
    body = json.dumps(build_fleet(hours)).encode()
    c.update(t=time.monotonic(), hours=hours, body=body)
    return body


def status_bytes(run_id):
    """The serialised /api/status body. Tabs polling within a second of each other share one build.
    Callers hold _lock."""
    sweep()
    now = time.monotonic()
    hit = _status_cache.get(run_id)
    if hit and now - hit[0] < STATUS_TTL:
        return hit[1]
    body = json.dumps(build_status(run_id)).encode()
    if len(_status_cache) > 32:
        _status_cache.clear()
    _status_cache[run_id] = (time.monotonic(), body)
    return body


def sweep():
    """Drops cache entries nobody has used for a while, so a server left running for days stays small.
    Runs at most every 30 s, before a build starts (a build reads _cache directly). Callers hold _lock."""
    global _last_sweep
    now = time.time()
    if now - _last_sweep < 30:
        return
    _last_sweep = now
    old = [k for k, v in _cache.items() if v["used"] < now - IDLE_S]
    if len(_cache) - len(old) > MAX_STATES:
        gone = set(old)
        keep = sorted((k for k in _cache if k not in gone), key=lambda k: _cache[k]["used"])
        old += keep[: len(_cache) - len(old) - MAX_STATES]
    for k in old:
        del _cache[k]
    if old:
        with _detail_lock:
            for k in old:
                _detail_cache.pop(k, None)
    for k in [k for k, v in _journal_cache.items() if v[3] < now - IDLE_S]:
        del _journal_cache[k]
    mono = time.monotonic()
    for cache in (_avatar_cache, _file_cache, _script_neg):
        for k in [k for k, v in cache.items() if v[0] < mono]:
            del cache[k]
    for k in [k for k, v in _status_cache.items() if mono - v[0] >= STATUS_TTL]:
        del _status_cache[k]


# ---------------------------------------------------------------- one agent's calls, on demand
def _long(v, n=6000):
    t = clean(_text(v))
    return t if len(t) <= n else t[:n].rstrip() + "\n… (%d more characters)" % (len(t) - n)


def _content_text(c):
    if isinstance(c, list):
        return "\n".join(x.get("text", "") for x in c if isinstance(x, dict) and x.get("type") == "text")
    return c if isinstance(c, str) else _text(c)


def _call_input(name, inp):
    """What the inspector shows for a call's input, and a diff when the call edits a file."""
    inp = inp or {}
    if name in ("Edit", "MultiEdit"):
        edits = inp.get("edits") if name == "MultiEdit" else [inp]
        diff = [{"old": _long(e.get("old_string"), 3000), "new": _long(e.get("new_string"), 3000)} for e in (edits or [])[:12] if isinstance(e, dict)]
        return {"file": base(inp.get("file_path")), "diff": diff}
    if name == "Write":
        return {"file": base(inp.get("file_path")), "diff": [{"old": "", "new": _long(inp.get("content"), 4000)}]}
    if name == "Bash":
        return {"text": _long(inp.get("command"), 4000)}
    return {"text": _long(json.dumps(inp, ensure_ascii=False, indent=1), 4000)}


_detail_lock = threading.Lock()  # guards _detail_cache only, so a slow detail request never holds up /api/status
_detail_cache = {}  # transcript path -> parse state; read from the end of what was parsed last time
DETAIL_RESULT_CHARS = 6000
DETAIL_MAX = 200
EMPTY_DETAIL = b'{"calls": [], "turns": []}'


def agent_path(run_id, agent_id):
    """The transcript of one agent in one run, or None. Callers hold _lock."""
    if not re.match(r"^[A-Za-z0-9_-]+$", agent_id or ""):
        return None
    r = next((x for x in list_runs() if x["id"] == run_id), None)
    if r is None and run_id:
        r = next((x for x in list_runs(force=True) if x["id"] == run_id), None)
    return os.path.join(r["dir"], "agent-%s.jsonl" % agent_id) if r else None


def _detail_line(s, line):
    try:
        d = json.loads(line)
    except Exception:
        return
    ts = parse_ts(d.get("timestamp")) if d.get("timestamp") else None
    msg = d.get("message") or {}
    content = msg.get("content")
    if d.get("type") == "assistant":
        u = msg.get("usage")
        if msg.get("id") and isinstance(u, dict) and msg["id"] not in s["seen"]:
            s["seen"].add(msg["id"])
            t = _tok(u)
            s["turns"].append({"ts": ts, "model": msg.get("model"), "input": t[0], "output": t[1], "cache_read": t[2], "cache_write": t[3] + t[4]})
        for it in content if isinstance(content, list) else []:
            if isinstance(it, dict) and it.get("type") == "tool_use" and it.get("name") != "SubagentHandback":
                c = {"id": it.get("id"), "name": it.get("name", ""), "label": friendly(it.get("name", ""), it.get("input")),
                     "ts": ts, "end": None, "error": False, "result": None, **_call_input(it.get("name"), it.get("input"))}
                s["calls"].append(c)
                if it.get("id"):
                    s["by_id"][it["id"]] = c
    elif d.get("type") == "user" and isinstance(content, list):
        for it in content:
            if isinstance(it, dict) and it.get("type") == "tool_result" and it.get("tool_use_id") in s["by_id"]:
                c = s["by_id"].pop(it["tool_use_id"])
                c["end"], c["error"] = ts, bool(it.get("is_error"))
                c["result"] = _long(_content_text(it.get("content")), DETAIL_RESULT_CHARS)


def agent_detail(path):
    """The serialised calls and turns of one agent. Only the lines added since the last request are parsed,
    and the body is rebuilt only when there were any. Does not need _lock."""
    if not path:
        return EMPTY_DETAIL
    try:
        size = os.stat(path).st_size
    except OSError:
        return EMPTY_DETAIL
    now = time.time()
    with _detail_lock:
        s = _detail_cache.get(path)
        if s is None or size < s["offset"]:
            s = _detail_cache[path] = {"offset": 0, "calls": [], "turns": [], "by_id": {}, "seen": set(),
                                       "body": None, "body_offset": -1, "used": now}
        s["used"] = now
        if size != s["offset"]:
            try:
                with open(path, "rb") as f:
                    f.seek(s["offset"])
                    for line in f:
                        if not line.endswith(b"\n"):
                            break  # a line still being written
                        s["offset"] += len(line)
                        if line.strip():
                            _detail_line(s, line)
            except OSError:
                pass
        if s["body_offset"] != s["offset"]:
            # times are converted on copies: the cached calls keep their epoch values for the next request
            s["body"] = json.dumps({
                "calls": [dict(c, ts=iso(c["ts"]), end=iso(c["end"])) for c in s["calls"]],
                "turns": [dict(t, ts=iso(t["ts"])) for t in s["turns"]]}).encode()
            s["body_offset"] = s["offset"]
        body = s["body"]
        for k in [k for k, v in _detail_cache.items() if v["used"] < now - IDLE_S]:
            del _detail_cache[k]
        if len(_detail_cache) > DETAIL_MAX:
            for k in sorted(_detail_cache, key=lambda k: _detail_cache[k]["used"])[: len(_detail_cache) - DETAIL_MAX]:
                del _detail_cache[k]
    return body


# ---------------------------------------------------------------- files
_file_cache = {}  # path -> (expires, url): whether a written file still exists is re-checked every few seconds
FILE_TTL = 5.0


def file_url(path):
    """A link for a file an agent wrote, or None when it is gone."""
    now = time.monotonic()
    hit = _file_cache.get(path)
    if hit and now < hit[0]:
        return hit[1]
    url = None
    if os.path.isabs(path) and os.path.isfile(path):
        tok = hashlib.sha1(path.encode()).hexdigest()[:16]
        WRITTEN[tok] = path
        url = "/files/w/%s/%s" % (tok, quote(base(path)))
    _file_cache[path] = (now + FILE_TTL, url)
    return url


def safe_join(root, rel):
    p = os.path.realpath(os.path.join(root, rel))
    r = os.path.realpath(root)
    return p if (p == r or p.startswith(r + os.sep)) else None


def host_ok(host):
    """Whether a request's Host header names this machine or the local network. Anything else is refused, so a web
    page that points its own domain at 127.0.0.1 (DNS rebinding) cannot read transcripts through the visitor's browser.
    Bare IP addresses pass: rebinding needs a domain name."""
    h = (host or "").strip().lower()
    if not h:
        return False
    if h.startswith("["):
        h = h[1:h.find("]")] if "]" in h else ""
    elif h.count(":") == 1:
        h = h.split(":")[0]
    h = h.rstrip(".")
    if h == "localhost" or h.endswith((".localhost", ".local")):
        return True
    try:
        ipaddress.ip_address(h)
        return True
    except ValueError:
        return False


class Handler(BaseHTTPRequestHandler):
    server_version = "swarm/1.0"

    def _send(self, code, body, ctype, extra=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        if not extra or "Cache-Control" not in extra:
            self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _file(self, path, as_text=False, immutable=False, sandbox=False):
        if not path or not os.path.isfile(path):
            return self._send(404, b"not found", "text/plain")
        extra = {"Cache-Control": "public, max-age=31536000, immutable"} if immutable else {}
        if sandbox:  # agent output runs in its own origin, away from the dashboard
            extra["Content-Security-Policy"] = "sandbox allow-scripts allow-popups"
        ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
        if as_text or ctype in ("text/markdown",) or path.endswith(".md"):
            ctype = "text/plain; charset=utf-8"
        elif ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        with open(path, "rb") as f:
            self._send(200, f.read(), ctype, extra or None)

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if not host_ok(self.headers.get("Host")):
            return self._send(403, b"Simmer only answers on localhost, 127.0.0.1 or a .local name.", "text/plain")
        u = urlparse(self.path)
        p = unquote(u.path)
        if p in ("/", "/index.html"):
            built = os.path.join(DIST, "index.html")
            if not os.path.isfile(built):
                return self._send(503, b"Simmer has no built page yet. Run npm run build in app/.", "text/plain")
            return self._file(built)
        if p.startswith("/avatars/"):
            return self._file(safe_join(AVATAR_DIR, p[len("/avatars/"):]))
        if p in ("/logo.svg", "/logo-light.svg", "/favicon.svg"):
            return self._file(os.path.join(HERE, p.lstrip("/")))
        if p == "/logo.svg":
            return self._file(os.path.join(HERE, "logo.svg"))
        if p == "/api/fleet":
            q = parse_qs(u.query)
            try:
                hours = max(1, min(24 * 14, int((q.get("hours") or ["24"])[0])))
                with _lock:
                    body = fleet_bytes(hours)
                return self._send(200, body, "application/json; charset=utf-8")
            except Exception as e:
                return self._send(500, json.dumps({"error": str(e)}).encode(), "application/json")
        if p == "/api/status":
            q = parse_qs(u.query)
            try:
                with _lock:
                    body = status_bytes((q.get("run") or [None])[0])
                return self._send(200, body, "application/json; charset=utf-8")
            except Exception as e:  # keep the dashboard alive on odd data
                return self._send(500, json.dumps({"error": str(e)}).encode(), "application/json")
        if p == "/api/agent":
            q = parse_qs(u.query)
            try:
                with _lock:  # only to find the transcript; parsing it happens outside the lock
                    path = agent_path((q.get("run") or [""])[0], (q.get("id") or [""])[0])
                return self._send(200, agent_detail(path), "application/json; charset=utf-8")
            except Exception as e:
                return self._send(500, json.dumps({"error": str(e)}).encode(), "application/json")
        if os.path.isdir(DIST) and p != "/" and not p.startswith(("/files/", "/api/")):
            cand = safe_join(DIST, p.lstrip("/"))
            if cand and os.path.isfile(cand):
                return self._file(cand, immutable=p.startswith("/assets/"))
        m = re.match(r"^/files/w/([0-9a-f]{16})/", p)
        if m:
            return self._file(WRITTEN.get(m.group(1)), sandbox=True)
        self._send(404, b"not found", "text/plain")

    def log_message(self, *a):
        pass


def main():
    port = int(os.environ.get("PORT", "8771"))
    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print("Swarm dashboard on http://127.0.0.1:%d" % port, flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
