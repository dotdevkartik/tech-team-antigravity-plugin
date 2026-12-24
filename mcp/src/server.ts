import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  registerAppTool,
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';

const APP_URI = 'ui://tech-team/app.html';

function parseArg(prefix: string): string | undefined {
  const found = process.argv.find((a) => a.startsWith(prefix));
  if (!found) return undefined;
  const val = found.slice(prefix.length).trim();
  if (!val || val.includes('${PLUGIN_')) return undefined;
  return val;
}

const pluginRoot = path.resolve(__dirname, '..', '..');
const dataDir = parseArg('--data-dir=') ?? path.join(pluginRoot, '.data');
// Memory lives in the plugin's data folder so reinstalling or updating the plugin
// doesn't wipe it. <plugin-root>/memory only ships the starter files.
const memoryDir = parseArg('--memory-dir=') ?? path.join(dataDir, 'memory');
const seedMemoryDir = path.join(pluginRoot, 'memory');
const htmlPath = process.env.TECH_TEAM_APP_HTML || path.join(__dirname, 'app.html');

fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(memoryDir, { recursive: true });
seedMemory();

// Copy any memory file the data folder doesn't have yet from <plugin-root>/memory.
// On first start after the move this migrates existing preferences, lessons and
// run log; it never overwrites a file that already exists in the data folder.
function seedMemory(): void {
  if (path.resolve(seedMemoryDir) === path.resolve(memoryDir)) return;
  let names: string[];
  try {
    names = fs.readdirSync(seedMemoryDir);
  } catch {
    return; // No starter files shipped
  }
  for (const name of names) {
    const from = path.join(seedMemoryDir, name);
    const to = path.join(memoryDir, name);
    try {
      if (!fs.statSync(from).isFile() || fs.existsSync(to)) continue;
      fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
    } catch {
      // Best effort: a missing file just means the defaults are empty
    }
  }
}

const stateFile = path.join(dataDir, 'state.json');
const preferencesFile = path.join(memoryDir, 'preferences.md');
const lessonsFile = path.join(memoryDir, 'lessons.md');
const runLogFile = path.join(memoryDir, 'run-log.jsonl');
const modelsFile = path.join(pluginRoot, 'models.json');

// ---------------------------------------------------------------------------
// Model tiers: models.json is the only place model names live. Tools accept a
// tier name ("fast", "strong", …) anywhere they take a model and resolve it here.
// ---------------------------------------------------------------------------
interface ModelTier {
  model: string;
  for?: string;
}
interface ModelConfig {
  tiers: Record<string, ModelTier>;
  selectable: string[];
}

function loadModels(): ModelConfig {
  try {
    const raw = JSON.parse(fs.readFileSync(modelsFile, 'utf8')) as Partial<ModelConfig>;
    const tiers: Record<string, ModelTier> = {};
    for (const [name, tier] of Object.entries(raw.tiers ?? {})) {
      if (tier && typeof tier.model === 'string' && tier.model.trim()) {
        tiers[name.toLowerCase()] = { model: tier.model.trim(), for: tier.for };
      }
    }
    const selectable = (Array.isArray(raw.selectable) ? raw.selectable : []).filter(
      (m): m is string => typeof m === 'string' && m.trim() !== '',
    );
    // Every tier's model is always selectable, even if the list forgot it.
    for (const t of Object.values(tiers)) if (!selectable.includes(t.model)) selectable.push(t.model);
    return { tiers, selectable };
  } catch {
    return { tiers: {}, selectable: [] }; // missing or invalid file: models pass through unchanged
  }
}

/** Turns a tier name into its model name; any other value is returned as given. */
function resolveModel(model: string): string;
function resolveModel(model: string | undefined): string | undefined;
function resolveModel(model: string | undefined): string | undefined {
  if (!model) return model;
  return loadModels().tiers[model.trim().toLowerCase()]?.model ?? model;
}

function describeTiers(config: ModelConfig): string {
  const lines = Object.entries(config.tiers).map(
    ([name, t]) => `- ${name}: ${t.model}${t.for ? ` (${t.for})` : ''}`,
  );
  return lines.length > 0 ? lines.join('\n') : '(models.json missing or empty)';
}

export type AgentActor = 'user' | 'lead' | 'scout' | 'architect' | 'designer' | 'engineer' | 'writer' | 'critic';
export type SpecialistRole = 'scout' | 'architect' | 'designer' | 'engineer' | 'writer' | 'critic';
export type FlowEventKind =
  | 'dispatch'
  | 'artifact'
  | 'plan_gate'
  | 'handoff'
  | 'review_pass'
  | 'review_bounce'
  | 'escalation'
  | 'synthesis'
  | 'control';

export interface FlowEvent {
  id: string;
  seq: number;
  timestamp: string;
  from: AgentActor;
  to: AgentActor;
  kind: FlowEventKind;
  label: string;
  summary: string;
  artifacts: string[];
  model?: string;
  taskId?: string;
  wave?: number;
  active?: boolean;
}

export interface TaskItem {
  id: string;
  title: string;
  owner: SpecialistRole;
  model: string;
  ownership: string;
  acceptance: string;
  status: 'pending' | 'running' | 'in_review' | 'done' | 'blocked' | 'skipped';
  enabled: boolean;
  inputsPassed?: string[];
  handoffSummary?: string;
  filesTouched?: string[];
  reviewRounds?: number;
  escalated?: boolean;
  note?: string;
}

export interface WaveItem {
  wave: number;
  name: string;
  tasks: TaskItem[];
}

export type RunStatus =
  | 'idle'
  | 'planning'
  | 'awaiting_approval'
  | 'executing'
  | 'reviewing'
  | 'completed'
  | 'blocked'
  | 'paused'
  | 'cancelled';

/** Statuses set only by the user's Pause/Cancel (control_run); the Lead's runStatus can't override them. */
function isUserControlled(status: RunStatus): boolean {
  return status === 'paused' || status === 'cancelled';
}

/** A finished run: the next invocation in the chat starts a new one. */
function isFinished(status: RunStatus): boolean {
  return status === 'completed' || status === 'cancelled';
}

/** Text prepended to every tool reply while the user has paused or cancelled the run. */
function controlNotice(run: RunState | null | undefined): string {
  if (!run) return '';
  if (run.status === 'paused') {
    return '⏸ RUN PAUSED BY THE USER. Start nothing new (new running tasks are refused). Let specialists already working finish, record their results, tell the user what is waiting, then wait until they resume.\n\n';
  }
  if (run.status === 'cancelled') {
    return '⛔ RUN CANCELLED BY THE USER. Stop all work: launch nothing, stop running specialists if you can, record what finished, give the user a short summary, then call log_run.\n\n';
  }
  return '';
}

/**
 * Applies a runStatus reported by the Lead. While paused it becomes the status to
 * resume to; while cancelled it is ignored; otherwise it takes effect.
 */
function applyLeadStatus(run: RunState, status: RunStatus): void {
  if (needsApproval(run) && isWorkStatus(status)) return; // only the user's approval opens the gate
  if (run.status === 'paused') run.pausedFrom = status;
  else if (run.status !== 'cancelled') run.status = status;
}

/** Statuses that mean work is under way or finished, so they need an approved plan. */
function isWorkStatus(status: RunStatus): boolean {
  return status === 'executing' || status === 'reviewing' || status === 'completed';
}

/** True while the run has a plan the user hasn't approved. */
function needsApproval(run: RunState): boolean {
  return run.waves.length > 0 && !run.approvedAt;
}

/** Marks the plan approved by the user. Returns an error message if that isn't possible now. */
function approveRun(run: RunState, note?: string): string | null {
  if (run.approvedAt && (run.status === 'executing' || run.status === 'reviewing')) return null; // already approved
  if (run.waves.length === 0) return "There's no plan to approve yet.";
  if (run.status !== 'awaiting_approval' && run.status !== 'planning') {
    return `Can't approve a run that is ${run.status}.`;
  }
  run.approvedAt = new Date().toISOString();
  run.status = 'executing';
  writePlanFile(run); // the user may have switched tasks off or changed models
  appendFlow(run, {
    from: 'user',
    to: 'lead',
    kind: 'plan_gate',
    label: 'Plan Approved',
    summary: note ? `Approved with note: ${note}` : 'User approved wave plan and model selections.',
    artifacts: ['plan.md'],
    active: true,
  });
  return null;
}

/** The same piece of work in an old and a new version of the plan. */
function isSameTask(a: TaskItem, b: TaskItem): boolean {
  const norm = (t: string) => t.trim().toLowerCase().replace(/\s+/g, ' ');
  return a.id === b.id && a.owner === b.owner && norm(a.title) === norm(b.title);
}

/** Carries progress and the user's on/off choice from the old version of a task to the new one. */
function carryProgress(previous: TaskItem | undefined, next: TaskItem): TaskItem {
  if (!previous) return next;
  if (previous.enabled === false) return { ...next, enabled: false, status: 'skipped' };
  if (next.status !== 'pending' || previous.status === 'pending') return next;
  return {
    ...next,
    status: previous.status,
    inputsPassed: next.inputsPassed ?? previous.inputsPassed,
    handoffSummary: next.handoffSummary ?? previous.handoffSummary,
    filesTouched: next.filesTouched ?? previous.filesTouched,
    reviewRounds: next.reviewRounds || previous.reviewRounds,
    escalated: next.escalated || previous.escalated,
    note: next.note ?? previous.note,
  };
}

export interface RunState {
  runId: string;
  conversationId: string;
  title: string;
  domain: string;
  goal: string;
  briefSummary?: string;
  status: RunStatus;
  /** Status to return to when a paused run is resumed. */
  pausedFrom?: RunStatus;
  /** When the user approved the current plan; null while it's waiting for approval. */
  approvedAt?: string | null;
  /** Folder for this run's files; the tracker keeps plan.md there. */
  runDir?: string;
  /** Constraints and decisions for specialists, written to plan.md. */
  notes?: string;
  updatedAt: string;
  userNote?: string;
  waves: WaveItem[];
  flow: FlowEvent[];
}

interface PersistedStore {
  activeConversationId?: string;
  runsByConversation: Record<string, RunState[]>;
}

export interface RunLogEntry {
  timestamp: string;
  runId: string;
  conversationId?: string;
  title: string;
  domain: string;
  tasksCount: number;
  modelsUsed: string[];
  criticRounds: number;
  escalations: number;
  outcome: 'accepted' | 'revised' | 'blocked' | 'cancelled';
  lessonsNoted?: string[];
  /** Real token use, when Antigravity's transcripts could be read. */
  tokens?: TokenUsage;
}

export interface TokenCount {
  turns: number;
  /** Input tokens that were not served from the cache. */
  input: number;
  cached: number;
  output: number;
}

export interface TokenUsage extends TokenCount {
  byRole: Record<string, TokenCount>;
}

function readTextSafe(filePath: string, fallback = ''): string {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return fallback;
  }
}

function normalizeRun(raw: Partial<RunState>, fallbackConvId: string): RunState {
  // Runs saved before approvals were recorded: work already under way was approved.
  const legacyApproved = raw.status && !['idle', 'planning', 'awaiting_approval'].includes(raw.status);
  const legacyApprovedAt = legacyApproved ? raw.updatedAt || new Date().toISOString() : null;
  return {
    runId: raw.runId || `run-${Date.now()}`,
    conversationId: raw.conversationId || fallbackConvId,
    title: raw.title || 'Tech Team Run',
    domain: raw.domain || 'hybrid',
    goal: raw.goal || '',
    briefSummary: raw.briefSummary,
    status: raw.status || 'idle',
    pausedFrom: raw.pausedFrom,
    approvedAt: raw.approvedAt === undefined ? legacyApprovedAt : raw.approvedAt,
    runDir: raw.runDir,
    notes: raw.notes,
    updatedAt: raw.updatedAt || new Date().toISOString(),
    userNote: raw.userNote,
    waves: Array.isArray(raw.waves) ? raw.waves : [],
    flow: Array.isArray(raw.flow) ? raw.flow : [],
  };
}

function readStateText(): string {
  // Retry briefly if another process holds the file; never treat a transient read
  // failure as "no state", or the next save would wipe the history.
  for (let attempt = 0; ; attempt++) {
    try {
      return fs.readFileSync(stateFile, 'utf8');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt < 5 && (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES')) {
        sleepSync(20 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
}

function readStore(): PersistedStore {
  if (!fs.existsSync(stateFile)) {
    return { runsByConversation: {} };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readStateText());
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    quarantineCorruptStore();
    return { runsByConversation: {} };
  }
  if (raw && typeof raw === 'object' && 'runsByConversation' in raw) {
    const obj = raw as { activeConversationId?: string; runsByConversation: Record<string, unknown> };
    const normalized: Record<string, RunState[]> = {};
    for (const [convId, val] of Object.entries(obj.runsByConversation ?? {})) {
      if (Array.isArray(val)) {
        normalized[convId] = val
          .filter((item): item is Partial<RunState> => Boolean(item && typeof item === 'object'))
          .map((item) => normalizeRun(item, convId));
      } else if (val && typeof val === 'object') {
        // Transparently migrate single-run-per-conversation format to RunState[]
        normalized[convId] = [normalizeRun(val as Partial<RunState>, convId)];
      }
    }
    return {
      activeConversationId: obj.activeConversationId,
      runsByConversation: normalized,
    };
  }
  // Migrate legacy root-level single-run state.json cleanly
  if (raw && typeof raw === 'object' && 'runId' in raw) {
    const legacy = raw as Partial<RunState>;
    const convId = legacy.conversationId || 'current';
    return {
      activeConversationId: convId,
      runsByConversation: {
        [convId]: [normalizeRun(legacy, convId)],
      },
    };
  }
  return { runsByConversation: {} };
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function writeStore(store: PersistedStore): void {
  writeFileAtomic(stateFile, JSON.stringify(store, null, 2));
}

// Crash-safe save: write a temp file next to the target, then rename it over the
// original. A crash mid-write leaves the old file intact instead of truncated.
function writeFileAtomic(targetFile: string, content: string): void {
  fs.mkdirSync(path.dirname(targetFile), { recursive: true });
  const tmpFile = `${targetFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, content, 'utf8');
  // On Windows the rename can briefly fail (EPERM/EBUSY) while another process
  // (e.g. a second server instance or an antivirus scan) has the file open.
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmpFile, targetFile);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt < 5 && (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES')) {
        sleepSync(20 * (attempt + 1));
        continue;
      }
      try {
        fs.unlinkSync(tmpFile);
      } catch {
        // Temp file already gone
      }
      throw err;
    }
  }
}

// If state.json exists but can't be parsed, move it aside before starting fresh,
// so the next save doesn't silently overwrite the only copy of the run history.
function quarantineCorruptStore(): void {
  try {
    if (fs.existsSync(stateFile)) {
      const stamp = new Date().toISOString().replace(/[-:.]/g, '');
      fs.renameSync(stateFile, path.join(path.dirname(stateFile), `state.corrupt-${stamp}.json`));
    }
  } catch {
    // Best effort: if it can't be moved, the fresh store will replace it
  }
}

// Bucket used when neither the host _meta nor the caller identifies the chat.
// Every tool must resolve through this same function so writes and reads agree.
const FALLBACK_CONVERSATION_ID = 'default';

function resolveConversationId(
  explicitId: string | undefined,
  extra?: { _meta?: Record<string, unknown> },
): string {
  const meta = (extra?._meta ?? {}) as Record<string, unknown>;
  const rootId = meta['antigravity.google/root_conversation_id'];
  if (typeof rootId === 'string' && rootId.trim()) return rootId.trim();
  const convId = meta['antigravity.google/conversation_id'];
  if (typeof convId === 'string' && convId.trim()) return convId.trim();
  if (explicitId && explicitId.trim() && explicitId !== 'current') return explicitId.trim();
  return FALLBACK_CONVERSATION_ID;
}

function getConversationRuns(store: PersistedStore, conversationId?: string): RunState[] {
  if (!conversationId) return [];
  return store.runsByConversation[conversationId] ?? [];
}

function getRun(store: PersistedStore, conversationId?: string, runId?: string): RunState | null {
  // Strictly scoped to the currently opened chat — never fall back to another chat's run!
  const runs = getConversationRuns(store, conversationId);
  if (runs.length === 0) return null;
  if (runId) {
    const match = runs.find((r) => r.runId === runId);
    if (match) return match;
  }
  return runs[runs.length - 1];
}

/**
 * The run a change applies to. Unlike getRun (used for display), an unknown run id is
 * an error: guessing would change the wrong run.
 */
function getRunToChange(store: PersistedStore, conversationId: string, runId?: string): RunState | string {
  const runs = getConversationRuns(store, conversationId);
  if (runs.length === 0) return 'No tech-team run found for this conversation. Call set_plan first.';
  if (!runId) return runs[runs.length - 1];
  return (
    runs.find((r) => r.runId === runId) ??
    `Nothing changed: no run "${runId}" in this conversation. The latest run is "${runs[runs.length - 1].runId}".`
  );
}

const errorReply = (text: string) => ({ isError: true, content: [{ type: 'text' as const, text }] });

function pushRun(store: PersistedStore, convId: string, run: RunState): void {
  const list = store.runsByConversation[convId] ?? [];
  list.push(run);
  // Keep up to 20 runs per conversation to prevent unbounded growth
  store.runsByConversation[convId] = list.length > 20 ? list.slice(-20) : list;
}

function appendFlow(
  run: RunState,
  event: Omit<FlowEvent, 'id' | 'seq' | 'timestamp'>,
): FlowEvent {
  // Clear prior active indicator on superseded hops unless this is a parallel dispatch
  if (event.kind !== 'dispatch') {
    for (const f of run.flow) {
      if (f.taskId && event.taskId && f.taskId === event.taskId) {
        f.active = false;
      }
      if (!event.taskId && f.to === event.from) {
        f.active = false;
      }
    }
  }
  // Continue from the last event, not the count: old events are trimmed below.
  const seq = (run.flow[run.flow.length - 1]?.seq ?? 0) + 1;
  const item: FlowEvent = {
    id: `ev-${seq}`,
    seq,
    timestamp: new Date().toISOString(),
    from: event.from,
    to: event.to,
    kind: event.kind,
    label: event.label,
    summary: event.summary,
    artifacts: event.artifacts ?? [],
    model: event.model,
    taskId: event.taskId,
    wave: event.wave,
    active: event.active ?? (event.kind === 'dispatch' || event.kind === 'review_bounce' || event.kind === 'escalation'),
  };
  run.flow.push(item);
  if (run.flow.length > 120) {
    run.flow = run.flow.slice(-120);
  }
  return item;
}

// Run-log lines are sometimes written by hand (or by older versions) with loose
// values such as "PASS" or "software-engineering". Map the known synonyms onto
// the log_run enums so stats count them; unknown values are kept as written.
const OUTCOME_ALIASES: Record<string, RunLogEntry['outcome']> = {
  accepted: 'accepted',
  accept: 'accepted',
  pass: 'accepted',
  passed: 'accepted',
  approved: 'accepted',
  done: 'accepted',
  revised: 'revised',
  changes_requested: 'revised',
  blocked: 'blocked',
  cancelled: 'cancelled',
  canceled: 'cancelled',
  fail: 'blocked',
  failed: 'blocked',
};

const DOMAIN_ALIASES: Record<string, string> = {
  swe: 'swe',
  'software-engineering': 'swe',
  software_engineering: 'swe',
  engineering: 'swe',
  code: 'swe',
  coding: 'swe',
  research: 'research',
  writing: 'writing',
  docs: 'writing',
  documentation: 'writing',
  analysis: 'analysis',
  data: 'analysis',
  hybrid: 'hybrid',
};

function normalizeAlias<T extends string>(value: unknown, aliases: Record<string, T>): T | undefined {
  if (typeof value !== 'string') return undefined;
  const key = value.trim().toLowerCase().replace(/\s+/g, '_');
  return aliases[key] ?? (value.trim() as T);
}

function normalizeRunLogEntry(raw: RunLogEntry): RunLogEntry {
  return {
    ...raw,
    outcome: normalizeAlias(raw.outcome, OUTCOME_ALIASES) ?? raw.outcome,
    domain: normalizeAlias(raw.domain, DOMAIN_ALIASES) ?? raw.domain,
  };
}

function readRunLog(): RunLogEntry[] {
  const raw = readTextSafe(runLogFile, '');
  const entries: RunLogEntry[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      entries.push(normalizeRunLogEntry(JSON.parse(trimmed) as RunLogEntry));
    } catch {
      // Skip malformed line
    }
  }
  return entries;
}

/** Adds the entry, or replaces the one already logged for the same run (e.g. blocked, then finished). */
function saveRunLogEntry(entry: RunLogEntry): void {
  const isSameRun = (line: string): boolean => {
    try {
      const e = JSON.parse(line) as RunLogEntry;
      return e.runId === entry.runId && (!e.conversationId || e.conversationId === entry.conversationId);
    } catch {
      return false; // keep lines we can't read
    }
  };
  const lines = readTextSafe(runLogFile).split(/\r?\n/).filter((l) => l.trim());
  writeFileAtomic(runLogFile, [...lines.filter((l) => !isSameRun(l)), JSON.stringify(entry)].join('\n') + '\n');
}

/**
 * Writes the run's plan.md from the tracker's own data, so the Lead never has to
 * write the plan a second time. Returns the path, or null if there's nowhere to write.
 */
function writePlanFile(run: RunState): string | null {
  // Only into a folder named after the run, so a wrong path can't overwrite another plan.md.
  if (!run.runDir || !path.isAbsolute(run.runDir) || path.basename(run.runDir) !== run.runId) return null;
  const lines = [`# ${run.title}`, '', `Run: ${run.runId}`, '', '## Goal', run.goal, ''];
  if (run.briefSummary) lines.push('## Background', run.briefSummary, '');
  if (run.notes) lines.push('## Constraints and decisions', run.notes, '');
  for (const w of run.waves) {
    lines.push(`## Wave ${w.wave}: ${w.name}`, '');
    for (const t of w.tasks) {
      if (t.enabled === false) {
        lines.push(`### ${t.id}: ${t.title} (switched off by the user: don't do this)`, '');
        continue;
      }
      lines.push(`### ${t.id}: ${t.title}`, `- Owner: ${t.owner} (${t.model})`);
      if (t.ownership) lines.push(`- Owns: ${t.ownership}`);
      if (t.acceptance) lines.push(`- Done when: ${t.acceptance}`);
      lines.push('');
    }
  }
  const file = path.join(run.runDir, 'plan.md');
  try {
    writeFileAtomic(file, lines.join('\n'));
    return file;
  } catch {
    return null; // the plan is still in the tracker
  }
}

/** Run statistics from what the tracker recorded, so the Lead doesn't have to count (or guess). */
function deriveRunStats(run: RunState) {
  const tasks = run.waves.flatMap((w) => w.tasks).filter((t) => t.enabled !== false);
  const reviewed = run.flow.some((e) => e.to === 'critic' || e.from === 'critic');
  const fixRounds = Math.max(0, ...tasks.filter((t) => t.owner !== 'critic').map((t) => t.reviewRounds ?? 0));
  const models = run.flow.map((e) => (e.to === 'user' || e.to === 'lead' ? undefined : e.model)).filter((m): m is string => Boolean(m));
  return {
    tasksCount: tasks.length,
    criticRounds: reviewed ? 1 + fixRounds : 0,
    escalations: run.flow.filter((e) => e.kind === 'escalation').length,
    modelsUsed: [...new Set(models)],
  };
}

// Antigravity keeps each conversation's transcript, with token counts per model call,
// in <antigravity>/brain/<conversation id>/. That layout isn't documented, so this is
// best effort: anything unexpected means "no usage", never a failed run log.
const brainDir = parseArg('--brain-dir=') ?? path.resolve(dataDir, '..', '..', 'brain');

interface TranscriptRow {
  type?: string;
  created_at?: string;
  input_tokens?: number;
  cache_read_tokens?: number;
  output_tokens?: number;
}

function readTranscript(conversationId: string): TranscriptRow[] {
  if (!/^[\w-]+$/.test(conversationId)) return [];
  const file = path.join(brainDir, conversationId, '.system_generated', 'logs', 'transcript.jsonl');
  const rows: TranscriptRow[] = [];
  for (const line of readTextSafe(file).split('\n')) {
    try {
      if (line.trim()) rows.push(JSON.parse(line) as TranscriptRow);
    } catch {
      // The last line may still be being written
    }
  }
  return rows;
}

function countTokens(rows: TranscriptRow[]): TokenCount {
  const total: TokenCount = { turns: 0, input: 0, cached: 0, output: 0 };
  for (const r of rows) {
    if (r.type !== 'PLANNER_RESPONSE') continue;
    total.turns += 1;
    total.input += Number(r.input_tokens) || 0;
    total.cached += Number(r.cache_read_tokens) || 0;
    total.output += Number(r.output_tokens) || 0;
  }
  return total;
}

function readTokenUsage(run: RunState): TokenUsage | undefined {
  try {
    const time = (iso?: string) => (iso ? Date.parse(iso) : NaN);
    const firstEvent = time(run.flow[0]?.timestamp);
    const rows = readTranscript(run.conversationId);
    // The run starts at the user message that led to its first event.
    const start = Math.max(
      ...rows.filter((r) => r.type === 'USER_INPUT' && time(r.created_at) <= firstEvent).map((r) => time(r.created_at)),
    );
    if (!Number.isFinite(start)) return undefined;
    const byRole: Record<string, TokenCount> = { lead: countTokens(rows.filter((r) => time(r.created_at) >= start)) };
    const agentsDir = path.join(brainDir, run.conversationId, '.system_generated', 'subagents');
    for (const f of fs.existsSync(agentsDir) ? fs.readdirSync(agentsDir) : []) {
      if (!f.endsWith('.json')) continue;
      const agent = JSON.parse(readTextSafe(path.join(agentsDir, f), '{}')) as {
        conversationId?: string;
        subagentDescriptor?: { typeName?: string };
      };
      const agentRows = readTranscript(agent.conversationId ?? '');
      if (agentRows.length === 0 || !(time(agentRows[0].created_at) >= start)) continue; // from an earlier run
      const role = agent.subagentDescriptor?.typeName ?? 'other';
      const sum = byRole[role] ?? { turns: 0, input: 0, cached: 0, output: 0 };
      const add = countTokens(agentRows);
      byRole[role] = {
        turns: sum.turns + add.turns,
        input: sum.input + add.input,
        cached: sum.cached + add.cached,
        output: sum.output + add.output,
      };
    }
    const all = Object.values(byRole);
    const total = (key: keyof TokenCount) => all.reduce((n, c) => n + c[key], 0);
    if (total('input') + total('cached') === 0) return undefined;
    return { turns: total('turns'), input: total('input'), cached: total('cached'), output: total('output'), byRole };
  } catch {
    return undefined;
  }
}

function describeTokens(u: TokenUsage): string {
  const short = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1e3)}K`);
  const all = (c: TokenCount) => c.input + c.cached;
  const shares = Object.entries(u.byRole)
    .sort((a, b) => all(b[1]) - all(a[1]))
    .map(([role, c]) => `${role} ${Math.round((100 * all(c)) / all(u))}%`);
  return `${short(all(u))} tokens in (${Math.round((100 * u.cached) / all(u))}% cached), ${short(u.output)} out: ${shares.join(', ')}`;
}

const MAX_MEMORY_BACKUPS = 10;

/** Copies a memory file to memory/backups/ before it's replaced, keeping the newest few. */
function backupMemoryFile(file: string): void {
  if (!fs.existsSync(file)) return;
  const dir = path.join(memoryDir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const name = path.basename(file, '.md');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let backup = path.join(dir, `${name}-${stamp}.md`);
  for (let n = 1; fs.existsSync(backup); n++) backup = path.join(dir, `${name}-${stamp}-${n}.md`);
  fs.copyFileSync(file, backup);
  const old = fs.readdirSync(dir).filter((f) => f.startsWith(`${name}-`)).sort().slice(0, -MAX_MEMORY_BACKUPS);
  for (const f of old) fs.unlinkSync(path.join(dir, f));
}

function computeStats(entries: RunLogEntry[]) {
  const totalRuns = entries.length;
  const finished = entries.filter((e) => e.outcome !== 'cancelled'); // cancelled runs say nothing about quality
  const acceptedFirstPass = entries.filter(
    (e) => e.outcome === 'accepted' && (e.criticRounds ?? 0) <= 1,
  ).length;
  const totalCriticRounds = finished.reduce((sum, e) => sum + (e.criticRounds ?? 0), 0);
  const totalEscalations = entries.reduce((sum, e) => sum + (e.escalations ?? 0), 0);
  const domainCounts: Record<string, number> = {};
  for (const e of entries) {
    const d = e.domain || 'other';
    domainCounts[d] = (domainCounts[d] ?? 0) + 1;
  }
  return {
    totalRuns,
    firstPassRate: finished.length > 0 ? Math.round((acceptedFirstPass / finished.length) * 100) : 0,
    avgCriticRounds: finished.length > 0 ? Number((totalCriticRounds / finished.length).toFixed(2)) : 0,
    totalEscalations,
    domainCounts,
  };
}

function buildDashboardPayload(
  activeTab?: 'flow' | 'plan' | 'memory',
  conversationId?: string,
  compact?: boolean,
  runId?: string,
) {
  const store = readStore();
  const allChatRuns = getConversationRuns(store, conversationId);
  const run = getRun(store, conversationId, runId);
  const runLog = readRunLog();
  const stats = computeStats(runLog);

  let defaultTab: 'flow' | 'plan' = activeTab === 'plan' ? 'plan' : 'flow';
  if (!activeTab && run) {
    defaultTab = run.status === 'awaiting_approval' ? 'plan' : 'flow';
  }

  const runs = allChatRuns
    .map((r, idx) => ({
      index: idx + 1,
      runId: r.runId,
      title: r.title,
      status: r.status,
      updatedAt: r.updatedAt,
      flowCount: r.flow.length,
      tasksCount: r.waves.reduce((sum, w) => sum + w.tasks.length, 0),
    }))
    .reverse();

  return {
    activeTab: defaultTab,
    compact: compact ?? false,
    conversationId: conversationId ?? '',
    run,
    runs,
    stats,
    models: loadModels(),
    pluginRoot,
  };
}

const server = new McpServer({
  name: 'tech-team-dashboard',
  version: '1.4.0',
});

registerAppResource(
  server,
  'Tech Team Live Tracker',
  APP_URI,
  {
    mimeType: RESOURCE_MIME_TYPE,
    description:
      'Live Information-Flow Diagram, Handoff Timeline, Plan Approval Board, and Memory Dashboard for the current conversation.',
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => ({
    contents: [
      {
        uri: APP_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: readTextSafe(
          htmlPath,
          '<!doctype html><html><body><p>Tech Team UI bundle missing. Run npm run build in mcp/.</p></body></html>',
        ),
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  }),
);

// 1. open_dashboard — opens full UI in side pane (+ menu) or compact launcher button in chat
registerAppTool(
  server,
  'open_dashboard',
  {
    title: 'Tech Team',
    description:
      'Show a compact Tech Team UI toggle button in chat (pass compact=true) or open the full live tracker in the side pane (+ -> Tech Team).',
    inputSchema: {
      tab: z
        .enum(['flow', 'plan', 'memory'])
        .optional()
        .describe('Optional initial tab (flow, plan, or memory).'),
      conversationId: z
        .string()
        .optional()
        .describe('Optional conversation ID to bind this tracker view to the active conversation.'),
      compact: z
        .boolean()
        .optional()
        .describe('Set true when called from chat so only a small "Show UI" button renders inline.'),
    },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Tech Team' },
        ],
      },
    },
  },
  async (args, extra) => {
    const resolvedConvId = resolveConversationId(args?.conversationId, extra);
    const payload = buildDashboardPayload(args?.tab, resolvedConvId, args?.compact);
    const summary = payload.run
      ? `Tech Team tracker ready — "${payload.run.title}" (${payload.run.status}, ${payload.run.flow.length} flow event(s)).`
      : `Team is sleeping here — Tech Team has not been invoked in this chat yet.`;
    return {
      content: [{ type: 'text', text: controlNotice(payload.run) + summary }],
      structuredContent: payload,
    };
  },
);

const ActorEnum = z.enum(['user', 'lead', 'scout', 'architect', 'designer', 'engineer', 'writer', 'critic']);
const RoleEnum = z.enum(['scout', 'architect', 'designer', 'engineer', 'writer', 'critic']);
const FlowKindEnum = z.enum([
  'dispatch',
  'artifact',
  'plan_gate',
  'handoff',
  'review_pass',
  'review_bounce',
  'escalation',
  'synthesis',
  'control',
]);

const TaskInputSchema = z.object({
  id: z.string(),
  title: z.string(),
  owner: RoleEnum,
  model: z.string().describe('Model name, or a tier from models.json (fast, light, standard, strong, max).'),
  ownership: z.string().default('').describe('Files or sections only this task may change.'),
  acceptance: z.string().default('').describe('Done when: short and checkable.'),
  status: z.enum(['pending', 'done']).default('pending').describe('"done" only for work finished while planning.'),
});

const WaveInputSchema = z.object({
  wave: z.number().int().min(1).optional().describe('Defaults to the position in the list.'),
  name: z.string(),
  tasks: z.array(TaskInputSchema),
});

// 2. record_handoff — silent data tool (updates state for auto-syncing UI; never dumps an iframe in chat)
server.registerTool(
  'record_handoff',
  {
    title: 'Record Information Flow Handoff',
    description:
      'Record work outside the plan\'s tasks: Scout, Architect or Designer helping while you plan. update_task records everything else, so don\'t repeat it here.',
    inputSchema: {
      conversationId: z.string().optional(),
      runId: z.string().optional(),
      runTitle: z.string().optional(),
      domain: z.enum(['swe', 'research', 'writing', 'analysis', 'hybrid']).optional(),
      goal: z.string().optional(),
      from: ActorEnum,
      to: ActorEnum,
      kind: FlowKindEnum.default('handoff'),
      label: z.string().describe('Short label shown on the diagram edge and timeline badge (2-6 words).'),
      summary: z.string().describe('Concise summary of the information, context, or verdict passed.'),
      artifacts: z.array(z.string()).default([]).describe('Files, briefs, or artifacts transferred in this hop.'),
      model: z.string().optional().describe('Model used by the active specialist on this hop. A tier name (fast, light, standard, strong, max) also works.'),
      taskId: z.string().optional(),
      runStatus: z
        .enum(['idle', 'planning', 'awaiting_approval', 'executing', 'reviewing', 'completed', 'blocked'])
        .optional(),
    },
  },
  async (args, extra) => {
    const store = readStore();
    const convId = resolveConversationId(args.conversationId, extra);
    const runs = getConversationRuns(store, convId);
    const latest = runs.length > 0 ? runs[runs.length - 1] : undefined;

    let run: RunState | undefined = args.runId ? runs.find((r) => r.runId === args.runId) : latest;

    // Auto-start a fresh run when invoking tech-team again after a completed run
    const startingNewAfterComplete =
      Boolean(latest && isFinished(latest.status) && !args.runId) &&
      (args.from === 'user' ||
        args.runStatus === 'planning' ||
        Boolean(args.runTitle && args.runTitle !== latest?.title));

    if (!run || startingNewAfterComplete) {
      const uniqueSuffix = runs.length + 1;
      run = {
        runId:
          args.runId ||
          `run-${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)}-${uniqueSuffix}`,
        conversationId: convId,
        title: args.runTitle || `Tech Team Run #${uniqueSuffix}`,
        domain: args.domain || 'hybrid',
        goal: args.goal || args.summary,
        status: args.runStatus || 'planning',
        updatedAt: new Date().toISOString(),
        waves: [],
        flow: [],
      };
      pushRun(store, convId, run);
    }

    if (args.runStatus) applyLeadStatus(run, args.runStatus);
    if (args.runTitle) run.title = args.runTitle;
    if (args.goal) run.goal = args.goal;
    if (args.domain) run.domain = args.domain;

    const ev = appendFlow(run, {
      from: args.from,
      to: args.to,
      kind: args.kind,
      label: args.label,
      summary: args.summary,
      artifacts: args.artifacts ?? [],
      model: resolveModel(args.model),
      taskId: args.taskId,
    });

    run.updatedAt = new Date().toISOString();
    store.activeConversationId = convId;
    writeStore(store);

    const payload = buildDashboardPayload('flow', convId, false, run.runId);
    return {
      content: [
        {
          type: 'text',
          text: `${controlNotice(run)}Recorded flow #${ev.seq}: ${ev.from} -> ${ev.to} [${ev.kind}] "${ev.label}".`,
        },
      ],
      structuredContent: payload,
    };
  },
);

// 3. set_plan — silent data tool (updates state for auto-syncing UI; never dumps an iframe in chat)
server.registerTool(
  'set_plan',
  {
    title: 'Set Tech Team Plan',
    description:
      'Publish or change the plan. Starts the run if needed, shows the plan for approval and writes plan.md to runDir. waves example: [{"name":"Build","tasks":[{"id":"T1","title":"...","owner":"engineer","model":"standard","ownership":"...","acceptance":"..."}]}]',
    inputSchema: {
      conversationId: z.string().optional(),
      runId: z.string().optional(),
      title: z.string(),
      domain: z.enum(['swe', 'research', 'writing', 'analysis', 'hybrid']).default('hybrid'),
      goal: z.string(),
      briefSummary: z.string().optional().describe('Background in 1-2 sentences.'),
      notes: z.string().optional().describe('Constraints and decisions specialists need beyond the tasks (project path, conventions). Goes into plan.md.'),
      runDir: z.string().optional().describe("Absolute path of the run folder (named after runId). The tracker writes plan.md there: don't write it yourself."),
      status: z
        .enum(['idle', 'planning', 'awaiting_approval', 'executing', 'reviewing', 'completed', 'blocked'])
        .default('awaiting_approval'),
      preserveFlow: z.boolean().default(true),
      waves: z.array(WaveInputSchema),
    },
  },
  async (args, extra) => {
    const store = readStore();
    const convId = resolveConversationId(args.conversationId, extra);
    const runs = getConversationRuns(store, convId);
    const latest = runs.length > 0 ? runs[runs.length - 1] : undefined;

    const existingIdx = args.runId
      ? runs.findIndex((r) => r.runId === args.runId)
      : latest && !isFinished(latest.status)
        ? runs.length - 1
        : -1;
    const existing = existingIdx >= 0 ? runs[existingIdx] : undefined;

    const runId =
      args.runId ||
      existing?.runId ||
      `run-${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)}-${runs.length + 1}`;

    if (existing?.status === 'cancelled') {
      return errorReply(`${controlNotice(existing)}Plan not saved: "${runId}" was cancelled. Use a new run id for new work.`);
    }

    const keptFlow = args.preserveFlow && existing ? [...existing.flow] : [];
    const previousTasks = existing?.waves.flatMap((w) => w.tasks) ?? [];
    let hasNewWork = false;
    const waves: WaveItem[] = args.waves.map((w, i) => ({
      wave: w.wave ?? i + 1,
      name: w.name,
      tasks: w.tasks.map((t) => {
        const next: TaskItem = {
          ...t,
          model: resolveModel(t.model),
          enabled: true,
          reviewRounds: 0,
          escalated: false,
        };
        const previous = previousTasks.find((p) => isSameTask(p, next));
        if (!previous) hasNewWork = true;
        return carryProgress(previous, next);
      }),
    }));

    // The user's approval covers the tasks they saw. New work, or a plan sent for
    // approval, has to be approved again; the Lead can't declare it approved.
    const approvedAt =
      existing?.approvedAt && args.status !== 'awaiting_approval' && !hasNewWork ? existing.approvedAt : null;
    const planStatus: RunStatus =
      waves.length > 0 && !approvedAt && isWorkStatus(args.status) ? 'awaiting_approval' : args.status;

    const run: RunState = {
      runId,
      conversationId: convId,
      title: args.title,
      domain: args.domain,
      goal: args.goal,
      briefSummary: args.briefSummary,
      status: existing?.status === 'paused' ? 'paused' : planStatus,
      pausedFrom: existing?.status === 'paused' ? planStatus : undefined,
      approvedAt,
      runDir: args.runDir ?? existing?.runDir,
      notes: args.notes ?? existing?.notes,
      updatedAt: new Date().toISOString(),
      waves,
      flow: keptFlow,
    };

    if (!existing) {
      appendFlow(run, {
        from: 'user',
        to: 'lead',
        kind: 'dispatch',
        label: 'Task Received',
        summary: args.goal,
        artifacts: [],
        active: false,
      });
    }
    const planFile = writePlanFile(run);
    const totalTasks = run.waves.reduce((sum, w) => sum + w.tasks.length, 0);
    if (planStatus === 'awaiting_approval') {
      appendFlow(run, {
        from: 'lead',
        to: 'user',
        kind: 'plan_gate',
        label: `Plan Gate (${run.waves.length}w / ${totalTasks}t)`,
        summary: `Proposed ${run.waves.length} wave(s) and ${totalTasks} task(s) for "${run.title}". Awaiting user approval.`,
        artifacts: ['plan.md'],
        active: true,
      });
    }

    if (existingIdx >= 0) {
      store.runsByConversation[convId][existingIdx] = run;
    } else {
      pushRun(store, convId, run);
    }
    store.activeConversationId = convId;
    writeStore(store);

    const payload = buildDashboardPayload(planStatus === 'awaiting_approval' ? 'plan' : 'flow', convId, false, run.runId);
    return {
      content: [
        {
          type: 'text',
          text: `${controlNotice(run)}Plan published to Tech Team tracker: "${run.title}" (${run.waves.length} wave(s), ${totalTasks} task(s), status: ${run.status}).${planStatus !== args.status ? ' This plan has work the user has not approved: wait for their approval before starting tasks.' : ''}${planFile ? ` Wrote ${planFile}.` : ''}`,
        },
      ],
      structuredContent: payload,
    };
  },
);

// 4. update_task — silent data tool (updates state + auto-records flow hop; never dumps an iframe in chat)
server.registerTool(
  'update_task',
  {
    title: 'Update Tech Team Task',
    description:
      'Update a task status/handoff on the live Tech Team tracker and automatically record its information-flow transition.',
    inputSchema: {
      conversationId: z.string().optional(),
      runId: z.string().optional().describe('The run this task belongs to. Always pass it: task ids repeat between runs.'),
      taskId: z.string(),
      status: z.enum(['pending', 'running', 'in_review', 'done', 'blocked', 'skipped']).optional(),
      model: z.string().optional().describe('Model name, or a tier from models.json (fast, light, standard, strong, max).'),
      owner: RoleEnum.optional(),
      inputsPassed: z.array(z.string()).optional(),
      handoffSummary: z.string().optional(),
      filesTouched: z.array(z.string()).optional(),
      reviewRounds: z.number().int().min(0).optional(),
      escalated: z.boolean().optional(),
      note: z.string().optional(),
      runStatus: z
        .enum(['idle', 'planning', 'awaiting_approval', 'executing', 'reviewing', 'completed', 'blocked'])
        .optional(),
    },
  },
  async (args, extra) => {
    const store = readStore();
    const convId = resolveConversationId(args.conversationId, extra);
    const candidates = getConversationRuns(store, convId).filter((r) =>
      r.waves.some((w) => w.tasks.some((t) => t.id === args.taskId)),
    );
    if (!args.runId && candidates.length > 1) {
      return errorReply(
        `Nothing changed: ${candidates.length} runs in this conversation have a task "${args.taskId}". Pass runId (${candidates.map((r) => `"${r.runId}"`).join(', ')}).`,
      );
    }
    const run = getRunToChange(store, convId, args.runId ?? candidates[0]?.runId);
    if (typeof run === 'string') return errorReply(run);

    if (args.status === 'running' && isUserControlled(run.status)) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `${controlNotice(run)}Not started: ${args.taskId} can't move to running while the run is ${run.status}.`,
          },
        ],
      };
    }

    const isProgress = args.status === 'running' || args.status === 'in_review' || args.status === 'done';
    if (isProgress && needsApproval(run)) {
      return errorReply(
        `${controlNotice(run)}Not changed: the user hasn't approved this plan yet, so ${args.taskId} can't start. Wait for their approval. If they already approved it in chat, call control_run with action "approve" first.`,
      );
    }
    if (isProgress && candidates.length > 0) {
      const target = run.waves.flatMap((w) => w.tasks).find((t) => t.id === args.taskId);
      if (target?.enabled === false) {
        return errorReply(`${controlNotice(run)}Not changed: the user switched ${args.taskId} off in the plan. Leave it out.`);
      }
    }

    let updatedTask: TaskItem | undefined;
    let waveNum = 1;
    let prevStatus = '';
    let prevRounds = 0;

    for (const wave of run.waves) {
      for (const task of wave.tasks) {
        if (task.id === args.taskId) {
          prevStatus = task.status;
          prevRounds = task.reviewRounds ?? 0;
          waveNum = wave.wave;
          if (args.status !== undefined) task.status = args.status;
          if (args.model !== undefined) task.model = resolveModel(args.model);
          if (args.owner !== undefined) task.owner = args.owner;
          if (args.inputsPassed !== undefined) task.inputsPassed = args.inputsPassed;
          if (args.handoffSummary !== undefined) task.handoffSummary = args.handoffSummary;
          if (args.filesTouched !== undefined) task.filesTouched = args.filesTouched;
          if (args.reviewRounds !== undefined) task.reviewRounds = args.reviewRounds;
          if (args.escalated !== undefined) task.escalated = args.escalated;
          if (args.note !== undefined) task.note = args.note;
          updatedTask = task;
          break;
        }
      }
      if (updatedTask) break;
    }

    if (!updatedTask) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Task "${args.taskId}" not found in active plan.` }],
      };
    }

    // Automatically record rich flow hops based on task transitions
    const nextRounds = updatedTask.reviewRounds ?? 0;
    if (updatedTask.owner === 'critic' && args.status === 'running' && (args.escalated || nextRounds > prevRounds)) {
      // The Critic's own task runs again because the Lead asked for a re-check.
      appendFlow(run, {
        from: 'lead',
        to: 'critic',
        kind: 'dispatch',
        label: `Re-check ${updatedTask.id} (R${nextRounds})`,
        summary: args.handoffSummary || args.note || `Lead asked Critic to verify the fixes (${updatedTask.title}).`,
        artifacts: args.inputsPassed ?? updatedTask.inputsPassed ?? [],
        model: updatedTask.model,
        taskId: updatedTask.id,
        wave: waveNum,
        active: true,
      });
    } else if (args.escalated && args.status === 'running') {
      appendFlow(run, {
        from: 'critic',
        to: updatedTask.owner,
        kind: 'escalation',
        label: `Escalated ${updatedTask.id} → ${updatedTask.model}`,
        summary:
          args.handoffSummary ||
          args.note ||
          `Critic requested changes (Round ${nextRounds}); escalated ${updatedTask.id} to ${updatedTask.model}.`,
        artifacts: args.filesTouched ?? updatedTask.filesTouched ?? [],
        model: updatedTask.model,
        taskId: updatedTask.id,
        wave: waveNum,
        active: true,
      });
    } else if (nextRounds > prevRounds && args.status === 'running') {
      appendFlow(run, {
        from: 'critic',
        to: updatedTask.owner,
        kind: 'review_bounce',
        label: `Critic fixes for ${updatedTask.id} (R${nextRounds})`,
        summary: args.handoffSummary || args.note || `Critic requested targeted fixes on ${updatedTask.title}.`,
        artifacts: args.filesTouched ?? updatedTask.filesTouched ?? [],
        model: updatedTask.model,
        taskId: updatedTask.id,
        wave: waveNum,
        active: true,
      });
    } else if (args.status === 'running' && prevStatus !== 'running') {
      appendFlow(run, {
        from: 'lead',
        to: updatedTask.owner,
        kind: 'dispatch',
        label: `Dispatch ${updatedTask.id}: ${updatedTask.title.slice(0, 32)}`,
        summary:
          args.note ||
          `Lead assigned ${updatedTask.id} (${updatedTask.title}) to ${updatedTask.owner} on ${updatedTask.model}. Ownership: ${updatedTask.ownership || 'assigned scope'}.`,
        artifacts: args.inputsPassed ?? updatedTask.inputsPassed ?? ['plan.md'],
        model: updatedTask.model,
        taskId: updatedTask.id,
        wave: waveNum,
        active: true,
      });
    } else if (args.status === 'in_review' && prevStatus !== 'in_review' && updatedTask.owner !== 'critic') {
      appendFlow(run, {
        from: updatedTask.owner,
        to: 'critic',
        kind: 'handoff',
        label: `${updatedTask.id} ready for Critic QA`,
        summary: args.handoffSummary || `${updatedTask.owner} submitted ${updatedTask.title} for verification.`,
        artifacts: args.filesTouched ?? updatedTask.filesTouched ?? [`handoffs/${updatedTask.id}.md`],
        model: updatedTask.model,
        taskId: updatedTask.id,
        wave: waveNum,
        active: true,
      });
    } else if (args.status === 'done' && prevStatus !== 'done') {
      const fromActor: AgentActor =
        prevStatus === 'in_review' || updatedTask.owner === 'critic' ? 'critic' : updatedTask.owner;
      appendFlow(run, {
        from: fromActor,
        to: 'lead',
        kind: fromActor === 'critic' ? 'review_pass' : 'handoff',
        label:
          fromActor === 'critic'
            ? `Critic PASS on ${updatedTask.id}`
            : `${updatedTask.id} completed`,
        summary: args.handoffSummary || `Completed ${updatedTask.title}.`,
        artifacts: args.filesTouched ?? updatedTask.filesTouched ?? [],
        model: updatedTask.model,
        taskId: updatedTask.id,
        wave: waveNum,
        active: false,
      });
    } else if (args.status === 'blocked' && prevStatus !== 'blocked') {
      appendFlow(run, {
        from: updatedTask.owner,
        to: 'lead',
        kind: 'review_bounce',
        label: `${updatedTask.id} blocked`,
        summary: args.handoffSummary || args.note || `${updatedTask.id} requires user input.`,
        artifacts: args.filesTouched ?? updatedTask.filesTouched ?? [],
        model: updatedTask.model,
        taskId: updatedTask.id,
        wave: waveNum,
        active: false,
      });
    }

    if (args.runStatus !== undefined) applyLeadStatus(run, args.runStatus);
    run.updatedAt = new Date().toISOString();
    store.activeConversationId = convId;
    writeStore(store);

    const payload = buildDashboardPayload('flow', convId, false, run.runId);
    return {
      content: [
        {
          type: 'text',
          text: `${controlNotice(run)}Updated ${updatedTask.id} (${updatedTask.title}) -> ${updatedTask.status}. Run status: ${run.status}. Flow events: ${run.flow.length}.`,
        },
      ],
      structuredContent: payload,
    };
  },
);

// 5. log_run — records telemetry into memory/run-log.jsonl and logs final synthesis hop
server.registerTool(
  'log_run',
  {
    title: 'Log Tech Team Run',
    description:
      'Close the run and log it for retros. Task counts, review rounds, models and token use are filled in by the tracker.',
    inputSchema: {
      conversationId: z.string().optional(),
      runId: z.string().optional(),
      outcome: z.enum(['accepted', 'revised', 'blocked']).default('accepted').describe('accepted: Critic passed first time; revised: passed after fixes; blocked: not finished.'),
      lessonsNoted: z.array(z.string()).optional(),
    },
  },
  async (args, extra) => {
    const store = readStore();
    const convId = resolveConversationId(args.conversationId, extra);
    const run = getRunToChange(store, convId, args.runId);
    if (typeof run === 'string') return errorReply(run);
    const outcome = run.status === 'cancelled' ? 'cancelled' : args.outcome;
    const stats = deriveRunStats(run);
    const tokens = readTokenUsage(run);
    const tokenText = tokens ? ` ${describeTokens(tokens)}.` : '';
    const entry: RunLogEntry = {
      timestamp: new Date().toISOString(),
      runId: run.runId,
      conversationId: convId,
      title: run.title,
      domain: run.domain,
      ...stats,
      outcome,
      lessonsNoted: args.lessonsNoted ?? [],
      tokens,
    };
    saveRunLogEntry(entry);

    for (const f of run.flow) f.active = false;
    appendFlow(run, {
      from: 'lead',
      to: 'user',
      kind: 'synthesis',
      label: outcome === 'cancelled' ? 'Closed (cancelled)' : outcome === 'blocked' ? 'Stopped (blocked)' : `Delivered (${outcome})`,
      summary: `${stats.tasksCount} task(s), ${stats.criticRounds} Critic round(s), ${stats.escalations} escalation(s).${tokenText}`,
      artifacts: [],
      active: false,
    });
    if (run.status !== 'cancelled') run.status = outcome === 'blocked' ? 'blocked' : 'completed';
    run.updatedAt = new Date().toISOString();
    writeStore(store);

    const payload = buildDashboardPayload('flow', convId, false, run.runId);
    return {
      content: [
        {
          type: 'text',
          text: `Logged run "${entry.title}" (${entry.outcome}, ${entry.criticRounds} Critic round(s), ${entry.escalations} escalation(s)).${tokenText}`,
        },
      ],
      structuredContent: payload,
    };
  },
);

// 6. get_memory
server.registerTool(
  'get_memory',
  {
    title: 'Get Tech Team Memory',
    description:
      'Read the model tiers (models.json), persistent tech-team memory (preferences.md, lessons.md) and optionally telemetry from run-log.jsonl.',
    inputSchema: {
      includeRunLog: z.boolean().default(false),
    },
  },
  async (args) => {
    const preferences = readTextSafe(preferencesFile, '');
    const lessons = readTextSafe(lessonsFile, '');
    const runLog = args.includeRunLog ? readRunLog() : [];
    const stats = computeStats(readRunLog());
    const models = loadModels();
    const textParts = [
      `Memory folder: ${memoryDir}`,
      '',
      `=== Model tiers (models.json: ${modelsFile}) ===`,
      describeTiers(models),
      '',
      '=== preferences.md ===',
      preferences.trim(),
      '',
      '=== lessons.md ===',
      lessons.trim(),
    ];
    if (args.includeRunLog) {
      textParts.push(
        '',
        `=== run-log.jsonl (${runLog.length} runs) ===`,
        JSON.stringify({ stats, runs: runLog.slice(-50) }, null, 2),
      );
    }
    return {
      content: [{ type: 'text', text: textParts.join('\n') }],
      structuredContent: {
        memoryDir,
        models,
        preferences,
        lessons,
        runLog: runLog.slice(-50).reverse(),
        stats,
      },
    };
  },
);

// 7. save_memory
registerAppTool(
  server,
  'save_memory',
  {
    title: 'Save Tech Team Memory',
    description: 'Replace a persistent tech-team memory file (preferences.md or lessons.md) with the whole updated content. The previous version is kept in memory/backups/.',
    inputSchema: {
      target: z.enum(['preferences', 'lessons']),
      content: z.string(),
    },
    _meta: {
      ui: {
        visibility: ['app', 'model'],
      },
    },
  },
  async (args, extra) => {
    const targetFile = args.target === 'preferences' ? preferencesFile : lessonsFile;
    if (!args.content.trim()) {
      return errorReply(`Not saved: the new ${args.target}.md is empty. Send the whole file, including what should stay.`);
    }
    if (args.content !== readTextSafe(targetFile)) {
      backupMemoryFile(targetFile);
      writeFileAtomic(targetFile, args.content);
    }
    const convId = resolveConversationId(undefined, extra);
    const payload = buildDashboardPayload('memory', convId);
    return {
      content: [{ type: 'text', text: `Saved memory/${args.target}.md. The previous version is in memory/backups/.` }],
      structuredContent: payload,
    };
  },
);

// 7b. control_run: the user's Pause / Resume / Cancel (tracker buttons, or the Lead relaying a chat request)
registerAppTool(
  server,
  'control_run',
  {
    title: 'Approve, Pause, Resume or Cancel a Tech Team Run',
    description:
      "Record the USER's decision on a tech-team run: approve its plan, or pause, resume or cancel it (tracker buttons, or the user saying so in chat). Never call this on your own initiative. While paused or cancelled, new running tasks are refused and every tracker reply starts with a notice.",
    inputSchema: {
      conversationId: z.string().optional(),
      runId: z.string().optional(),
      action: z.enum(['approve', 'pause', 'resume', 'cancel']),
      note: z.string().optional().describe("Optional reason, shown in the tracker's activity."),
    },
    _meta: {
      ui: {
        visibility: ['app', 'model'],
      },
    },
  },
  async (args, extra) => {
    const store = readStore();
    const convId = resolveConversationId(args.conversationId, extra);
    const run = getRunToChange(store, convId, args.runId);
    if (typeof run === 'string') return errorReply(run);

    const fail = (text: string) => ({
      isError: true,
      content: [{ type: 'text' as const, text }],
      structuredContent: buildDashboardPayload(undefined, convId, false, run.runId),
    });

    if (args.action === 'approve') {
      const problem = approveRun(run, args.note);
      if (problem) return fail(`${controlNotice(run)}${problem}`);
      run.updatedAt = new Date().toISOString();
      writeStore(store);
      return {
        content: [{ type: 'text', text: `Plan approved. Run "${run.title}" is now ${run.status}.` }],
        structuredContent: buildDashboardPayload('flow', convId, false, run.runId),
      };
    }

    let label = '';
    if (args.action === 'pause') {
      if (!['planning', 'executing', 'reviewing'].includes(run.status)) {
        return fail(`Can't pause a run that is ${run.status}.`);
      }
      run.pausedFrom = run.status;
      run.status = 'paused';
      label = 'Paused by you';
    } else if (args.action === 'resume') {
      if (run.status !== 'paused') return fail(`Can't resume a run that is ${run.status}.`);
      run.status = run.pausedFrom ?? 'executing';
      run.pausedFrom = undefined;
      label = 'Resumed by you';
    } else {
      if (isFinished(run.status) || run.status === 'blocked') {
        return fail(`Can't cancel a run that is ${run.status}.`);
      }
      run.status = 'cancelled';
      run.pausedFrom = undefined;
      // Work that never started won't start now; tasks in flight keep their status
      // until the Lead records how they ended.
      for (const w of run.waves) {
        for (const t of w.tasks) if (t.status === 'pending') t.status = 'skipped';
      }
      for (const f of run.flow) f.active = false;
      label = 'Cancelled by you';
    }

    appendFlow(run, {
      from: 'user',
      to: 'lead',
      kind: 'control',
      label,
      summary: args.note ? `${label}: ${args.note}` : `${label}.`,
      artifacts: [],
      active: args.action !== 'cancel',
    });
    run.updatedAt = new Date().toISOString();
    store.activeConversationId = convId;
    writeStore(store);

    return {
      content: [{ type: 'text', text: `${controlNotice(run)}${label}. Run "${run.title}" is now ${run.status}.` }],
      structuredContent: buildDashboardPayload(undefined, convId, false, run.runId),
    };
  },
);

// 8. app_update_plan_draft (App Only)
registerAppTool(
  server,
  'app_update_plan_draft',
  {
    title: 'Update Plan Draft (App Only)',
    description: 'Persist user edits to the current conversation plan draft.',
    inputSchema: {
      conversationId: z.string().optional(),
      runId: z.string().optional(),
      tasks: z
        .array(
          z.object({
            id: z.string(),
            model: z.string().optional(),
            enabled: z.boolean().optional(),
            owner: RoleEnum.optional(),
            note: z.string().optional(),
          }),
        )
        .default([]),
      userNote: z.string().optional(),
      approve: z.boolean().optional(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args, extra) => {
    const store = readStore();
    const convId = resolveConversationId(args.conversationId, extra);
    const run = getRunToChange(store, convId, args.runId);
    if (typeof run === 'string') return errorReply(run);
    if (run.status !== 'awaiting_approval' && run.status !== 'planning') {
      // The Lead may already have recorded the same approval from the chat message.
      const alreadyApproved = Boolean(args.approve && run.approvedAt && !isFinished(run.status) && run.status !== 'paused');
      return {
        isError: !alreadyApproved,
        content: [
          { type: 'text', text: alreadyApproved ? 'Already approved.' : `This plan can't be changed: the run is ${run.status}.` },
        ],
        structuredContent: buildDashboardPayload('flow', convId, false, run.runId),
      };
    }

    const patchMap = new Map(args.tasks.map((t) => [t.id, t]));
    for (const wave of run.waves) {
      for (const task of wave.tasks) {
        const patch = patchMap.get(task.id);
        if (!patch) continue;
        if (patch.model !== undefined) task.model = resolveModel(patch.model);
        if (patch.enabled !== undefined) {
          task.enabled = patch.enabled;
          if (!patch.enabled && task.status === 'pending') task.status = 'skipped';
          if (patch.enabled && task.status === 'skipped') task.status = 'pending';
        }
        if (patch.owner !== undefined) task.owner = patch.owner;
        if (patch.note !== undefined) task.note = patch.note;
      }
    }
    if (args.userNote !== undefined) run.userNote = args.userNote;
    if (args.approve) {
      const problem = approveRun(run, args.userNote);
      if (problem) return errorReply(problem);
    }
    run.updatedAt = new Date().toISOString();
    writeStore(store);

    return {
      content: [{ type: 'text', text: 'Saved plan updates.' }],
      structuredContent: buildDashboardPayload(args.approve ? 'flow' : 'plan', convId, false, run.runId),
    };
  },
);

// 9. app_refresh_state (App Only)
registerAppTool(
  server,
  'app_refresh_state',
  {
    title: 'Refresh Tracker State (App Only)',
    description: 'Fetch latest flow events, task states, and run list for the current conversation.',
    inputSchema: {
      tab: z.enum(['flow', 'plan', 'memory']).optional(),
      conversationId: z.string().optional(),
      runId: z.string().optional(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args, extra) => {
    const convId = resolveConversationId(args?.conversationId, extra);
    const payload = buildDashboardPayload(args?.tab, convId, false, args?.runId);
    return {
      content: [{ type: 'text', text: 'Refreshed.' }],
      structuredContent: payload,
    };
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('Tech Team MCP server failed:', err);
  process.exit(1);
});
