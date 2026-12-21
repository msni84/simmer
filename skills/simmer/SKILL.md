---
name: simmer
description: Live dashboard for multi-agent workflow runs (swarms). Use when a Workflow run starts or is running, when the user asks to watch, follow or see their agents or swarm, or asks about the Simmer dashboard.
---

# Simmer swarm dashboard

Simmer is a local web dashboard that reads Claude Code's workflow journals in `~/.claude/projects` and shows each run live: phases, every agent with a portrait and nickname, what it is doing now, its tool calls, files and result. It runs on this machine only, at `http://127.0.0.1:8771` (or `SIMMER_PORT`).

## When a workflow starts
The plugin's hook starts the dashboard just before the Workflow tool runs. Open the address it reports in the browser pane (`preview_start` with the url) so the user can watch, and give them the link.

## Starting it by hand
Run `bash "${CLAUDE_PLUGIN_ROOT}/scripts/start.sh"`. It does nothing if Simmer is already running and prints the address either way. Logs go to `~/.claude/simmer/server.log`. The user can also type `/simmer`.

## Agent faces
Each agent gets a portrait and a name from a category that matches its label: research, explore, plan, design, build, fix, review, verify, reconcile, write, media or helper. The part before the colon counts first, then the rest of the label, then the agent's brief. Labels such as `research:pricing` or `build:checkout` match best. No two agents in a run share a face until a category runs out.
