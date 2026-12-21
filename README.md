<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.webp">
    <img alt="simmer: watch your Claude Code agents at work. Eleven cartoon agents sit in a large terracotta pot. Tags show that Dex has been quiet for 12 minutes, Penny is reading brief.md and Glim is done." src="docs/images/hero-light.webp">
  </picture>
</p>

<p align="center">
  Simmer is a live dashboard for Claude Code workflows.<br>
  Every agent gets a face and a name, so you can see who is working, who has finished and who has gone quiet.
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#views">Views</a> ·
  <a href="#crew">Crew</a> ·
  <a href="#demo">Demo</a> ·
  <a href="#privacy">Privacy</a> ·
  <a href="#reference">Reference</a>
</p>

## Install

Run this in Claude Code:

```
/plugin install simmer --marketplace msni84/simmer
```

Simmer starts on its own the next time a workflow begins, and Claude gives you the link. You can also type `/simmer` at any time, or open <http://127.0.0.1:8771> once it is running.

You need Python 3.8 or newer and bash. Your workflows need no changes.

<details>
<summary>Claude Code older than 2.1.275</summary>

Add the marketplace first, then install the plugin:

```
/plugin marketplace add msni84/simmer
```

```
/plugin install simmer@simmer
```

</details>

## Views

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/bridge-dark.webp">
  <img align="right" width="400" alt="Bridge: a run clock and phase bar above a crew list showing who is done, working or quiet" src="docs/images/bridge-light.webp">
</picture>

### Bridge

**Follow one workflow from start to finish.**

Bridge shows the current phase, the run's clock and what each agent is doing. A live log, calls per minute and the latest files sit alongside.

Agents with no activity for 10 minutes are marked as quiet, so a stuck one stands out.

<br clear="all">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/fleet-dark.webp">
  <img align="right" width="400" alt="Fleet inbox with a permission request, a question about imported recipes and an agent that has gone quiet" src="docs/images/fleet-light.webp">
</picture>

### Fleet

**See what needs you across every project.**

Fleet covers all the recent Claude Code sessions on your machine, with or without a workflow. Permission requests, unanswered questions and agents in trouble come first.

Copy a session's resume command to pick it up in your terminal. Desktop alerts can tell you when a session needs you, once you turn them on.

<br clear="all">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/topology-dark.webp">
  <img align="right" width="400" alt="Topology: lines link the Research and Concepts phases to their agents, with the line to a quiet agent in amber" src="docs/images/topology-light.webp">
</picture>

### Fleet topology

**Trace who started whom.**

Open **Topology** in Fleet to follow each project down to its sessions, workflow phases and agents.

Lines move while an agent works and turn amber where something needs you.

<br clear="all">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/report-dark.webp">
  <img align="right" width="400" alt="Report: agents orbit a glowing sphere above the headline Dex has gone quiet for 11 min" src="docs/images/report-light.webp">
</picture>

### Report

**Get the run in one sentence.**

Report puts the most important news in a headline, with the crew in orbit around it. It suits a second screen while you do something else.

Scroll down for the run's activity, timeline and crew.

<br clear="all">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/agent-dark.webp">
  <img align="right" width="400" alt="Details for Wren, a user researcher: latest remark, time, tool calls, start time and model" src="docs/images/agent-light.webp">
</picture>

### Agent details

**Look closer at any agent.**

Pick an agent in Bridge or Report to read what it said, what it handed in and every call it made. Failed calls are marked in red.

<br clear="all">

## Crew

There are 38 characters. Simmer casts each agent from its label, so `research:pricing` gets a researcher and `build:checkout` gets a builder.

<table>
  <tr>
    <td align="center" width="16%"><img src="avatars/explore/dex.webp" width="96" alt=""><br><b>Dex</b><br><sub>Data digger</sub></td>
    <td align="center" width="16%"><img src="avatars/plan/glim.webp" width="96" alt=""><br><b>Glim</b><br><sub>Idea maker</sub></td>
    <td align="center" width="16%"><img src="avatars/design/pixel.webp" width="96" alt=""><br><b>Pixel</b><br><sub>Screen designer</sub></td>
    <td align="center" width="16%"><img src="avatars/build/bricks.webp" width="96" alt=""><br><b>Bricks</b><br><sub>Builder</sub></td>
    <td align="center" width="16%"><img src="avatars/review/grumbles.webp" width="96" alt=""><br><b>Grumbles</b><br><sub>Tough reviewer</sub></td>
    <td align="center" width="16%"><img src="avatars/reconcile/ledger.webp" width="96" alt=""><br><b>Ledger</b><br><sub>Number checker</sub></td>
  </tr>
</table>

The categories are research, explore, plan, design, build, fix, review, verify, reconcile, write, media and helper. Names, roles and matching words are in [`avatars/cast.json`](avatars/cast.json).

## Demo

The demo plays a made-up run of about four minutes, with a quiet agent, a failed attempt and a retry.

```bash
git clone https://github.com/msni84/simmer.git
cd simmer
python3 demo.py
```

Then open <http://127.0.0.1:8773>. Fleet still shows your real sessions in the demo, so keep to Report and Bridge when you share your screen.

## Privacy

Simmer reads the logs Claude Code already writes to `~/.claude` and sends nothing anywhere. The server listens on `127.0.0.1` only. It has no login, so anyone using your computer can open it.

## Reference

<details>
<summary><b>Keyboard shortcuts</b></summary>

| Key | Action |
|---|---|
| `j` / `k` | Move down or up the crew |
| `Enter` | Open the selected agent |
| `e` / `Shift+E` | Next or previous failed call |
| `v` | Switch between Bridge and Fleet |
| `r` | Open or leave Report |
| `/` or `⌘K` / `Ctrl+K` | Search |
| `,` | Settings |
| `Esc` | Close |

</details>

<details>
<summary><b>Settings</b></summary>

Press `,` to change the colour, density, motion, visible panels, quiet threshold and token costs. These environment variables change how the server runs:

| Variable | Default | Purpose |
|---|---|---|
| `SIMMER_PORT` | `8771` | Port the plugin starts Simmer on |
| `SIMMER_STALE_MIN` | `30` | Minutes without activity before an unfinished run counts as stopped |
| `SWARM_ROOT` | `~/.claude/projects` | Folder with Claude Code's transcripts |

</details>

<details>
<summary><b>Development</b></summary>

The server is one Python file with no dependencies. The page is React and TypeScript, and needs Node.js 20.19 or newer in the 20 line, or 22.12 or newer.

Start the server:

```bash
python3 server.py
```

In a second terminal, start the page with live reload:

```bash
cd app && npm ci && npm run dev
```

Run `npm run build` in `app/` before you commit. It checks types and updates `app/dist`, which the plugin serves.

| Path | Contents |
|---|---|
| `server.py` | Reads the logs, serves the API and the page |
| `app/` | The page's source, and the built copy in `app/dist` |
| `avatars/` | Portraits and `cast.json` |
| `hooks/`, `scripts/`, `commands/`, `skills/` | The Claude Code plugin |
| `demo.py` | The demo run |

</details>
