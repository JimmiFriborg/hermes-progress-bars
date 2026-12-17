# progress-bars

Live progress bars for the Hermes Desktop app — downloads, installs, builds, tool runs and multi-step plans, at a glance.

## What you get

- **Status-bar chip** — `⏳` with a mini bar. Shows the active task's percentage when the tool reports one (`tool.progress`), otherwise an indeterminate shimmer while work runs, `✓` when idle. Click for a one-line summary of everything active.
- **Progress pane** (right side) — every active task as a labelled bar with percent or elapsed time, a **Plan bar** fed by the agent's todo list (`done/total`), and a **Recent** list of the last completions.

## Data feeds (gateway events)

| Event | Effect |
| --- | --- |
| `tool.started` | task appears (label from tool preview) |
| `tool.progress` | determinate fill from `percent` (0–1 or 0–100) or `progress`/`total` |
| `tool.completed` / `tool.complete` | task moves to Recent at 100% |
| `todo.updated` | Plan bar = completed/total todos |
| `background.complete` | entry in Recent |

No agent tools, hooks, middleware or env vars — pure Desktop SDK surface (`host.onEvent`, `ctx.register`). State is in-memory only; nothing is persisted or sent anywhere.

## Mobile

The chip and pane use the app's responsive layout and theme variables (`--ui-accent`, `--ui-stroke-secondary`, `--ui-text-*`); bars are fluid-width, labels truncate, no fixed pixel layouts beyond the pane hint. Works in the Desktop app and the web dashboard on phones.

## Install

```
hermes plugins install JimmiFriborg/hermes-progress-bars
```

Or drop `desktop/plugin.js` into `<hermes home>/desktop-plugins/progress-bars/plugin.js` — the app hot-reloads it.

## Version

1.0.0