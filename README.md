# Codex Viewer for Antigravity

English · [简体中文](README.zh-CN.md)

Browse your local Codex sessions from Google Antigravity (AGY). The viewer reads Codex Desktop, CLI, and headless session records without starting Codex or taking a thread writer lock. You can keep a transcript open while another process runs `codex exec resume`.

The Chinese-language panel groups sessions by project, identifies worktrees, renders messages and tool calls, and refreshes active transcripts. It supports search, older turns, image attachments, custom groups and saved scroll positions. A running indicator is inferred from recent events. Lock indicators reflect files observed on disk.

## Install

Use macOS or Linux with Bash, Node.js **22.13.0 or later** with `node:sqlite`, and an Antigravity installation that supports MCP App plugins. The viewer expects local Codex data in `~/.codex` or the directory named by `CODEX_HOME`.

1. Download the repository ZIP from GitHub's **Code → Download ZIP**, or clone it using the URL in the same menu. Extract it if necessary.
2. From the repository root, run the following commands to install the release files. These commands also update an existing copy of this plugin.

   ```sh
   plugin_dir="$HOME/.gemini/config/plugins/codex-viewer"
   mkdir -p "$plugin_dir"
   cp -R assets bin dist plugin.json mcp_config.json LICENSE README.md README.zh-CN.md "$plugin_dir/"
   ```

3. Restart Antigravity and open **Codex Viewer** from the left sidebar or the right pane's **+** menu. Select a session to see its transcript. The committed bundles contain the runtime dependencies.

## Data and permissions

- The server communicates with Antigravity over local stdio. It opens `state_5.sqlite`, and when available `thread_history_1.sqlite` and `.codex-global-state.sqlite`, in SQLite read-only mode. It also reads rollout JSONL files and checks the writer-lock directory.
- The default view lists sessions across local projects. When the opening tool receives a `cwd`, the session list and project counts use that exact directory. The opening tool returns counts in its text response. Panel data, including titles, paths and saved preferences, travels through the host in MCP result metadata. App-only tools supply transcripts, local previews and images. The host therefore has access to the data it renders.
- The **问 AGY** button sends the selected session ID, title and working directory to the current Antigravity conversation when clicked. External Markdown links open on click. Remote Markdown images appear as links.
- Local file links, disk image previews and the system-open action are limited to the selected session's working directory. Symlinks are resolved before checking the boundary. System-open launches the OS default application on request. Embedded rollout images remain available even when the original image has moved.
- The viewer writes preferences to `${PLUGIN_DATA}/ui-state.json` (or `.data/ui-state.json` in a standalone checkout). These can contain paths, session IDs, group names and scroll positions. Keep that file and real transcripts out of issue reports.

## Compatibility and troubleshooting

The reader currently targets the Codex `state_5.sqlite` thread schema. It prefers native rollout items, supports older response items, and falls back to the history database when a rollout is missing. Changed rollouts are read and parsed again, so very large active logs may refresh more slowly. The first transcript page contains the most recent 12 turns.

- **Panel missing.** Sign in to Antigravity. Version 2.38.0 skips plugin MCP server loading in a signed-out profile. Check that `plugin.json`, `mcp_config.json`, `bin/start.sh` and `dist/` are directly inside the plugin directory, then restart the host.
- **Node startup error.** Run `node --input-type=module -e "import { DatabaseSync } from 'node:sqlite'; console.log(process.version)"`. If Antigravity uses a different PATH, set `CODEX_VIEWER_NODE` in the host environment to the absolute path of a compatible Node executable.
- **Empty list or database error.** Check that the host's `CODEX_HOME` points to the directory containing `state_5.sqlite`, and check the archive and subagent filters. A different schema may require a reader update.
- **Uninstall.** Quit Antigravity and remove its `codex-viewer` plugin directory. Remove the plugin's own data directory as well if you want to discard saved preferences.

## Development and verification

```sh
npm ci
npm run build
npm test
```

The build bundles the panel and stdio server into `dist/` and collects license text for dependencies included in those bundles. Commit updated distribution files alongside source changes. The integration test launches the distribution in a temporary directory without runtime dependencies and uses a synthetic Codex database. CI rebuilds the bundles, checks for drift and runs the test on macOS and Linux.

To report a compatibility issue, include your OS, Antigravity and Node versions, how you installed the plugin, and a redacted error or synthetic example.

## License

Codex Viewer is distributed under the [MIT license](LICENSE). Bundled dependencies retain their respective [third-party licenses and notices](dist/THIRD-PARTY-NOTICES.txt).
