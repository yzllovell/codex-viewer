# Codex Viewer (Antigravity Plugin)

A **100% read-only** Codex session viewer plugin (MCP App) for **Google Antigravity (AGY)**.

Browse local Codex Desktop / CLI / headless (`exec`) sessions, monitor live running tasks, and inspect full transcripts without ever touching Codex Desktop's writer locks (`thread-writer-locks`).

## Why?

Opening a thread in Codex Desktop acquires a writer lock (`already has an active writer`), which blocks external `codex exec resume` orchestration from Antigravity.

**Codex Viewer** reads `~/.codex/state_5.sqlite`, `~/.codex/thread_history_1.sqlite`, and `~/.codex/sessions/**/rollout-*.jsonl` strictly in read-only mode (`DatabaseSync(..., { readOnly: true })` + `fs.readFile`), so you can monitor and review any Codex session in real time with **zero lock contention**.

## Features

- **Zero Writer Locks**: Never starts a Codex process or acquires thread locks; displays a lock indicator if Codex Desktop currently holds a lock file.
- **Project-Level Organization**:
  - Groups sessions by project (resolving Codex's native project names from `projects` / `project_roots`).
  - Merges git worktrees (`~/.codex/worktrees/<id>/<repo>`) back into their parent project with `wt:<id>` tags.
  - Collects projectless threads into a dedicated bottom group, and tags headless CLI sessions with `exec`.
  - Create custom **project categories** and drag-and-drop to organize categories, projects, and sessions (persisted in `${PLUGIN_DATA}/ui-state.json`).
- **Codex-Native Transcript Rendering**:
  - Parses native `event_msg:item_completed` events (`UserMessage`, `AgentMessage`, `CommandExecution`, `McpToolCall:update_running_summary`, `question_reply`), with fallback to `thread_history_1.sqlite` for older migrated sessions.
  - Collapses completed turns into `用时 ... ⌄`, groups consecutive commands cleanly, renders GFM Markdown + copyable code blocks, and previews embedded image attachments with click-to-zoom lightbox.
  - Clickable links: opens `http(s)` links externally, and opens local `file://` / path links in Antigravity's side pane or the built-in read-only file preview drawer (with line-number highlighting and OS open).
- **Lightweight Auto-Sync & Scroll Memory**:
  - Uses `statSync` (`mtimeMs` + `size`) short-circuiting so idle polling costs virtually zero CPU/IO.
  - Remembers per-session scroll positions and shows a subtle grayscale spinner for live running tasks.

## Installation

### Prerequisites

- **Google Antigravity**
- **Node.js >= 22.5** (uses built-in `node:sqlite`)
- Local Codex data directory (`~/.codex`, or custom `CODEX_HOME`)

### Quick Install (No `npm install` Required)

Pre-built single-file bundles (`dist/server.mjs` and `dist/app.html`) are committed to the repository, so you only need to clone it into Antigravity's global plugins directory:

```bash
git clone <YOUR_REPO_URL> ~/.gemini/config/plugins/codex-viewer
```

Antigravity automatically discovers plugins under `~/.gemini/config/plugins/`. Once loaded:
- Open **Codex Viewer** from the **left sidebar** (full-page two-column view), or
- Open **Codex Viewer** from the **right side pane `+` menu**.

> If your Node.js 22.5+ binary is installed in a non-standard location not detected by `bin/start.sh`, set `CODEX_VIEWER_NODE=/path/to/node` in your environment.

## Development

```bash
npm install
npm run build
```

`npm run build` bundles both:
- `dist/app.html` — self-contained single-file MCP App UI
- `dist/server.mjs` — self-contained single-file MCP server (only depends on Node.js built-ins)

## License

MIT
