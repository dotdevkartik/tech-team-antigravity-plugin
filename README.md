# Tech Team for Google Antigravity

[![Latest release](https://img.shields.io/github/v/release/dotdevkartik/tech-team-antigravity-plugin?label=release)](https://github.com/dotdevkartik/tech-team-antigravity-plugin/releases/latest)
[![License: MIT](https://img.shields.io/github/license/dotdevkartik/tech-team-antigravity-plugin)](LICENSE)

An on-demand team of AI specialists for [Google Antigravity](https://antigravity.google).
Ask for **Tech Team** and your chat becomes the **Lead**: it picks a team that fits the job,
plans the work, waits for your approval, puts the specialists to work, and has a Critic
check every result before you get it. A live side-pane tracker shows the plan and every
handoff as it happens.

Use it for software engineering, UI work, research, writing and analysis.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/flow-dark.png">
    <img src="docs/images/flow-light.png" alt="Flow tab: live diagram of handoffs between You, Lead, Scout, Designer, Engineer, Writer and Critic, with a replay bar and activity feed" width="760">
  </picture>
</p>

## Features

- **A team sized to the job:** a small job gets one builder and a Critic. Scout, Architect, Designer and parallel builders join only when the work needs them.
- **You approve the plan first:** nothing is built until you approve, in chat or with one click in the tracker. New or changed tasks added during a run need your approval too.
- **Parallel waves:** independent tasks run at the same time, each with its own files, so workers never edit the same file.
- **Critic review:** every deliverable is checked against the plan's acceptance criteria. Fixes go back to the same specialist, at most two rounds, then it asks you.
- **Model tiering:** fast models for routine work, stronger ones for design, hard problems and review. You can change any task's model before approving.
- **Live tracker:** a side pane that follows the current chat, with a plan board and a live flow diagram you can replay. Pause, resume or cancel a run from it at any time.
- **Token use you can see:** each finished run shows how many tokens it used and which specialists used them, when Antigravity's transcripts are available.
- **Learns over time:** the team keeps your preferences and lessons from past runs, and a retro skill suggests improvements for you to approve.

## How a run works

| Stage | What happens |
| :--- | :--- |
| 0. Kickoff | The Lead loads your preferences and lessons and decides how big a team the job needs. |
| 1. Discover | If there's something to explore, Scout reads the code, docs or web sources and writes a short brief. |
| 2. Plan | The Lead (or Architect, for complex tasks) drafts waves with owners, models and acceptance criteria. For larger UI work, Designer adds a UI spec. **The run stops here until you approve.** |
| 3. Build | Each wave runs in parallel: Engineer for code, tests and analysis; Writer for reports and docs. |
| 4. Verify | Critic reviews each deliverable with fresh context and runs tests and checks. |
| 5. Deliver | The Lead sums up with links to every changed file, logs the run with its token use, and may suggest a lesson to keep. |

## The team

| Member | Does | Default tier | Uses instead |
| :--- | :--- | :--- | :--- |
| **Lead** | Coordinates the run (your main chat) | Your chat model | — |
| **Scout** *(optional)* | Read-only discovery and research | fast | light for large codebases |
| **Architect** *(optional)* | System design and work breakdown | strong | max for high-stakes design |
| **Designer** *(optional)* | UI/UX flows, layout, tokens, accessibility | strong | standard for small tweaks |
| **Engineer** | Code, scripts, data analysis, tests | standard | strong for complex work, rework or a second Critic bounce |
| **Writer** | Reports, docs, research memos | light | strong for deep reports, rework or a second Critic bounce |
| **Critic** | Independent QA, tests, fact-checking | strong | max for security-critical audits |

Tiers map to models in [`models.json`](models.json), the only place model names are set. The defaults:

| Tier | Model |
| :--- | :--- |
| fast | Gemini Helium (Low) |
| light | Gemini Helium (Medium) |
| standard | Gemini Helium (High) |
| strong | Gemini Neon (High) |
| max | Gemini Carbon (High) |

To use different models, edit `models.json` and restart Antigravity; the team and the tracker's model pickers follow it.

Each specialist only gets the tools its job needs. Scout, Architect and Designer only read, plus write their own brief or spec. Critic can run tests but can't edit files.

## The tracker

Open **Tech Team** from the conversation's side pane (**+** menu). It follows the chat you have open, and shows *"Team is sleeping here"* until Tech Team runs in that chat.

**Plan** shows each wave's tasks, owners and models. You can switch tasks off, change a model, read the details, then click **Approve & Run** or **Request Changes**.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/plan-dark.png">
    <img src="docs/images/plan-light.png" alt="Plan tab: a two-wave plan waiting for approval, with a model picker per task and an Approve &amp; Run button" width="760">
  </picture>
</p>

**Flow** draws every handoff between specialists as it happens: tasks, shared context, Critic passes and fixes. Click a node or an activity row to focus on it. You can replay the run step by step, and click files to open them. If you run Tech Team more than once in a chat, a switcher lets you look back at earlier runs.

While a run is live, a bar under the header lets you **Pause** (tasks already running finish, nothing new starts), **Resume**, or **Cancel run** (asks you to confirm). The Lead gets the message right away and the tracker refuses to start new tasks until you resume.

<sub>Screenshots show a demo run, “Add dark mode to the settings page”.</sub>

## Install

You need [Google Antigravity](https://antigravity.google) and [Node.js](https://nodejs.org) 20 or newer. Antigravity uses Node to run the tracker; there's nothing to build.

Close Antigravity first, install with **one** of the options below, then start Antigravity again. **Tech Team** appears in your plugins; try it with *"Use tech-team to …"*.

### Option 1: Download the latest release (no Git needed)

Windows (PowerShell):

```powershell
Invoke-WebRequest https://github.com/dotdevkartik/tech-team-antigravity-plugin/releases/latest/download/tech-team.zip -OutFile "$env:TEMP\tech-team.zip"
Expand-Archive "$env:TEMP\tech-team.zip" "$env:USERPROFILE\.gemini\config\plugins" -Force
```

macOS / Linux:

```bash
curl -fL -o /tmp/tech-team.zip https://github.com/dotdevkartik/tech-team-antigravity-plugin/releases/latest/download/tech-team.zip
mkdir -p ~/.gemini/config/plugins && unzip -o /tmp/tech-team.zip -d ~/.gemini/config/plugins
```

Prefer clicking? Download **tech-team.zip** from the [latest release](https://github.com/dotdevkartik/tech-team-antigravity-plugin/releases/latest) and extract it into your plugins folder (`%USERPROFILE%\.gemini\config\plugins` on Windows, `~/.gemini/config/plugins` on macOS/Linux), so you end up with a `plugins/tech-team/` folder.

**To update,** run the same commands again. This replaces any changes you made to the plugin's files (see [Customizing](#customizing)).

### Option 2: Clone with Git (easy updates)

Windows (PowerShell):

```powershell
git clone https://github.com/dotdevkartik/tech-team-antigravity-plugin "$env:USERPROFILE\.gemini\config\plugins\tech-team"
```

macOS / Linux:

```bash
git clone https://github.com/dotdevkartik/tech-team-antigravity-plugin ~/.gemini/config/plugins/tech-team
```

**To update,** run `git pull` in that folder (for example `git -C "$env:USERPROFILE\.gemini\config\plugins\tech-team" pull`). To stay on a specific version, add `--branch v1.5.0` to the clone command.

### Remove

Turn it off in Antigravity's plugin settings, or delete the `tech-team` folder. Your preferences and lessons are kept separately (see [Memory and retros](#memory-and-retros)).

## Usage

Ask for the team by name in any chat:

- *"Use tech-team to plan and implement a feature or UI in this project"*
- *"Use tech-team to research, analyze, and write a comprehensive report"*
- *"Run a tech-team retro to review past runs and upgrade the team"*

Tech Team only starts when you ask for it. Simple questions and everyday chat aren't affected.

**Choose the team yourself** by saying so, for example *"include a Designer"* or *"skip the Scout"*. You can also use **Request Changes** on the plan before you approve it.

**To use fewer tokens:**

- Start each job in a new chat. Every step re-sends the conversation so far, so a long chat makes the whole run cost more.
- Leave Antigravity's own Plan mode off. You approve the plan in the tracker anyway, and Plan mode makes the Lead write it out again.

Open the project you want the files in before you start: the team builds in the folder that's open.

## Memory and retros

The team keeps three files in Antigravity's plugin data folder (`~/.gemini/antigravity/plugin_data/tech-team/memory/`). They stay there when you update or reinstall the plugin. On first start, `preferences.md` and `lessons.md` are created from the templates in this repository's `memory/` folder.

| File | Holds |
| :--- | :--- |
| `preferences.md` | How you like work done: output style, coding standards, cost limits. Edit it yourself or ask the Lead. |
| `lessons.md` | Lessons from past runs. The Lead suggests at most two after a run and saves them only if you agree. |
| `run-log.jsonl` | One line per run: tasks, models used, Critic rounds, escalations, token use and the outcome. |

When the team saves `preferences.md` or `lessons.md`, the previous version goes into a `backups/` folder next to it. The last 10 versions of each are kept.

Token use is read from Antigravity's own transcripts on your computer: only the counts are stored, and nothing is sent anywhere. That format isn't documented, so if it changes, runs are logged without it.

**Retros:** ask for a *tech-team retro* and the team reviews the run log for patterns, such as which tasks keep failing review which models are over- or under-powered, or what uses the most tokens. It then proposes numbered changes to prompts, model choices and lessons. Nothing changes until you approve.

## Customizing

| To change | Edit |
| :--- | :--- |
| Which model each tier uses, and the models offered in the tracker | `models.json` |
| Which tier each specialist uses (routing rules) | `skills/tech-team/SKILL.md` |
| A specialist's behavior or tools | `agents/<role>.md`; its `tools:` line sets what it can do |
| Your standing preferences | `preferences.md` in the memory folder |

> **Updates replace the plugin's files.** Before updating, keep a copy of any changes you made to `models.json`, `agents/` or `skills/`, then add them back. With a Git clone, `git pull` may stop until you commit or stash them. Your preferences, lessons and run log are never touched.

## Development

To work on the plugin, clone it anywhere. To try your changes, close Antigravity and, on Windows, run:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

It builds the tracker and copies the plugin into Antigravity's plugins folder; run it again after each change. Any `tech-team` folder it didn't create is moved to `%USERPROFILE%\.gemini\plugin-backups\` first. On macOS/Linux, run `npm ci && npm run build` in `mcp/`, then copy the plugin over, for example with `rsync -a --delete --exclude .git --exclude node_modules --exclude docs --exclude scripts --exclude mcp/test ./ ~/.gemini/config/plugins/tech-team/`.

Install a real folder, not a symlink or junction: the Antigravity app doesn't list linked plugin folders.

The built files in `mcp/dist/` are committed so the plugin works straight from a clone. After changing anything in `mcp/src/`, run `npm test` in `mcp/` (it builds, then runs the server tests) and commit `mcp/dist/` too. To check the plugin, run `agy plugin validate . --strict`.

### Project layout

```text
plugin.json            plugin manifest
models.json            model tiers (the only place model names are set)
mcp_config.json        starts the tracker's MCP server
skills/tech-team/      the Lead's orchestration instructions
skills/tech-team-retro/ the retrospective
agents/                specialist prompts and tool lists
memory/                templates for preferences.md and lessons.md
mcp/src/server.ts      MCP server: tracker state, plan, handoffs, memory tools
mcp/src/ui.ts          tracker UI logic
mcp/src/template.html  tracker UI markup and styles
mcp/test/              server tests (npm test)
mcp/build.mjs          builds mcp/dist/ (server.cjs and app.html)
mcp/dist/              built tracker server and UI (committed)
scripts/install.ps1    Windows build-and-install script for development
```

The MCP server gives the Lead these tools: `open_dashboard`, `record_handoff`, `set_plan`, `update_task`, `control_run` (approve, pause, resume or cancel, when you ask for it in chat), `log_run`, `get_memory` and `save_memory`. Two more, `app_update_plan_draft` and `app_refresh_state`, are used only by the tracker UI.

## License

[MIT](LICENSE)
