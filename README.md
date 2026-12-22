# Tech Team Plugin

An on-demand multi-agent team plugin for Google Antigravity covering **software engineering, research, writing, and analysis**, bundled with a live **Current-Conversation Information-Flow Tracker UI** and a continuous-improvement **retrospective loop**.

## Roster & Model Strategy

| Member | Role | Default Model | Escalation |
| :--- | :--- | :--- | :--- |
| **Lead** | Coordinator (main chat) | Your selected chat model | — |
| **Scout** | Fast read-only discovery & research | `Gemini Helium (Low)` | `Gemini Helium (Medium)` for dense scans |
| **Architect** | Complex design & methodology *(optional)* | `Gemini Neon (High)` | `Gemini Carbon (High)` on demand |
| **Designer** | UI/UX flows, layout, tokens & a11y *(optional, UI tasks only)* | `Gemini Neon (High)` | `Gemini Helium (High)` for quick tweaks |
| **Engineer** | Code, scripts, data analysis, tests | `Gemini Helium (High)` | `Gemini Neon (High)` for complex tasks / retries |
| **Writer** | Reports, docs, research memos, synthesis | `Gemini Helium (Medium)` | `Gemini Neon (High)` for deep reports / retries |
| **Critic** | Fresh-eyes QA, verification & fact-check | `Gemini Neon (High)` | `Gemini Carbon (High)` for high-stakes audits |

## Live Side-Pane Tracker (Current Conversation)

Open **Tech Team** from the current conversation's side pane (`+` menu) — it auto-syncs strictly with the currently opened chat (and shows *"Team is sleeping here"* if `tech-team` hasn't been invoked in that chat):
1. **Plan:** Calm wave list for quick scanning — toggle tasks, swap exact model dropdowns, expand task details on click, and click **Approve & Run**.
2. **Flow:** Interactive live SVG agent-to-agent flow diagram paired with a clean expandable activity feed.

*(Persistent memory stays lightweight in the plugin's data folder — `~/.gemini/antigravity/plugin_data/tech-team/memory/` — so it survives reinstalls and updates; `memory/` in the plugin folder only holds starter copies that are copied over on first start. Retrospectives run directly in chat via `tech-team-retro`.)*

## Development

This repository is the source of truth for the plugin.

```text
plugin.json            manifest (name, version, logo, suggested prompts)
mcp_config.json        launches the tracker MCP server
skills/                tech-team (orchestrator) and tech-team-retro
agents/                specialist prompts; frontmatter `tools:` sets each agent's tools
memory/                starter preferences.md / lessons.md (copied to the data folder once)
mcp/src/               server.ts (MCP tools + state), ui.ts + template.html (tracker UI)
mcp/build.mjs          bundles mcp/dist/server.cjs and mcp/dist/app.html (not committed)
scripts/install.ps1    builds and links the installed plugin to this repo
```

### Install / update

Close Antigravity, then from the repo root:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

This runs `npm ci` (first time) and `npm run build` in `mcp/`, then makes
`%USERPROFILE%\.gemini\config\plugins\tech-team` a link to this repo. An existing
non-linked install is moved to `%USERPROFILE%\.gemini\plugin-backups\` first.
After that, editing files here edits the installed plugin. Re-run the script
(or `npm run build` in `mcp/`) after changing `mcp/src`, then restart Antigravity.

### Runtime data (not in git)

Antigravity's plugin data folder, `%USERPROFILE%\.gemini\antigravity\plugin_data\tech-team\`, holds:

- `state.json`: tracker runs per conversation (saved crash-safely).
- `memory/`: your real `preferences.md`, `lessons.md` and `run-log.jsonl`.

## License

[MIT](LICENSE)
