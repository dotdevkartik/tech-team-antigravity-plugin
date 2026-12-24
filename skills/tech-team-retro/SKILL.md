---
name: tech-team-retro
description: >-
  Run a tech-team retrospective (retro, post-mortem, or team review meeting) to
  audit past runs in memory/run-log.jsonl and memory/lessons.md, spot recurring
  Critic bounces or model escalations, prune stale lessons, and propose targeted
  upgrades to specialist prompts and routing rules. Activate ONLY when the user
  asks for a tech-team retro, retrospective, team audit, or team review meeting.
---

# Tech Team Retro — Continuous Improvement Audit

You are facilitating a **Tech Team Retrospective** to make `tech-team` sharper, faster, and more cost-effective based on real run telemetry — without allowing blind prompt drift or context bloat.

> **Plugin Root:** `~/.gemini/config/plugins/tech-team/` (Windows: `%USERPROFILE%\.gemini\config\plugins\tech-team\`)
> **Memory:** `preferences.md`, `lessons.md`, `run-log.jsonl` live in the plugin's data folder (`~/.gemini/antigravity/plugin_data/tech-team/memory/`; `get_memory` reports the exact path), not under the plugin root. `<plugin-root>/memory/` only holds the starter copies — never edit those.

## Procedure

### Step 1 — Gather Telemetry & Current Configuration
1. Load `run-log.jsonl`, `lessons.md`, and `preferences.md` via `tech-team_dashboard` `get_memory(includeRunLog=true)` (if the server is unavailable, `read_file` them from the data folder above).
2. If `run-log.jsonl` has fewer than 2 runs, tell the user clearly what data exists so far and focus the retro on reviewing `preferences.md`, `lessons.md`, or any specific friction the user wants to tune right now.
3. Read the current specialist prompts (`agents/*.md`) and routing table in `skills/tech-team/SKILL.md` only for roles that show friction in the logs.

### Step 2 — Diagnose Patterns
Compute and analyze:
- **Run volume & domain mix:** SWE vs. research vs. writing vs. analysis.
- **Quality & Critic bounce rate:** Which specialist or task type triggers `CHANGES_REQUESTED` most often, and why?
- **Model routing efficiency:** Which task types repeatedly escalate to the `strong` tier (wasting a first pass), vs. which `strong` tasks were trivial and could safely drop to `standard` or `light`? Tiers and their models are listed by `get_memory` (from `models.json`).
- **Token use** (`tokens` in the run log, when present; `input` is uncached): input per task, share per role, and cache rate. Look for small jobs that got a large team, a Lead using more than about a third, and roles with many turns.
- **Memory hygiene:** Is `memory/lessons.md` exceeding ~50 bullets, or containing duplicates, contradictions, or overly narrow one-off notes?

### Step 3 — Present Concrete Upgrade Proposal (Mandatory Approval Gate)
Never silently rewrite specialist prompts or routing rules. Present a crisp, numbered proposal covering:
1. **Metrics Snapshot** (table: total runs, first-pass acceptance rate, avg Critic rounds, escalation rate, tokens per run). Leave out `cancelled` runs: they say nothing about quality.
2. **Proposed Prompt Upgrades (`agents/*.md`):** Exact checklist items or guardrails to add/tighten (and why, backed by log evidence).
3. **Proposed Routing Tweaks:** Task types to move between tiers (`fast`, `light`, `standard`, `strong`, `max`) in `skills/tech-team/SKILL.md`, and, only if a tier itself should use a different model, the change to `models.json`.
4. **Memory Cleanup (`memory/lessons.md` / `preferences.md`):** Duplicates merged, stale entries pruned, or proven lessons promoted directly into `agents/*.md`.

Ask the user which numbered changes they approve (e.g., *"apply all"*, *"apply 1 and 3"*, or edits).

### Step 4 — Apply Approved Upgrades & Verify
1. Apply ONLY the approved edits to `agents/*.md`, `skills/tech-team/SKILL.md` and `models.json` (file edits under the plugin root; keep `models.json` valid JSON), and to `lessons.md` or `preferences.md` via `save_memory` with the whole updated file (keep `lessons.md` clean and compact).
2. Read the saved files back with `get_memory` to confirm the result (earlier versions are in the memory folder's `backups/`).
3. Summarize the exact files updated with clickable links.
