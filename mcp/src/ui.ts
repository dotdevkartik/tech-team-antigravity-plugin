import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';

type AgentActor = 'user' | 'lead' | 'scout' | 'architect' | 'designer' | 'engineer' | 'writer' | 'critic';
type SpecialistRole = 'scout' | 'architect' | 'designer' | 'engineer' | 'writer' | 'critic';
type FlowEventKind =
  | 'dispatch'
  | 'artifact'
  | 'plan_gate'
  | 'handoff'
  | 'review_pass'
  | 'review_bounce'
  | 'escalation'
  | 'synthesis'
  | 'control';

interface FlowEvent {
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

interface TaskItem {
  id: string;
  title: string;
  owner: SpecialistRole;
  model: string;
  complexity: 'low' | 'medium' | 'high' | 'verification';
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

interface WaveItem {
  wave: number;
  name: string;
  tasks: TaskItem[];
}

interface RunState {
  runId: string;
  conversationId: string;
  title: string;
  domain: string;
  goal: string;
  briefSummary?: string;
  status: string;
  updatedAt: string;
  userNote?: string;
  waves: WaveItem[];
  flow: FlowEvent[];
}

interface RunSummary {
  index: number;
  runId: string;
  title: string;
  status: string;
  updatedAt: string;
  flowCount: number;
  tasksCount: number;
}

interface DashboardPayload {
  activeTab?: 'flow' | 'plan';
  compact?: boolean;
  conversationId?: string;
  run: RunState | null;
  runs?: RunSummary[];
  /** From the plugin's models.json: the only place model names are defined. */
  models?: {
    tiers: Record<string, { model: string; for?: string }>;
    selectable: string[];
  };
}

/** Models offered in the plan's model pickers (from models.json via the server). */
function modelOptions(): string[] {
  return state.models?.selectable ?? [];
}

const NODES: Record<
  AgentActor,
  { label: string; sub: string; x: number; y: number; colorVar: string }
> = {
  user: { label: 'You', sub: 'Goal & Gate', x: 76, y: 92, colorVar: 'var(--c-user)' },
  lead: { label: 'Lead', sub: 'Orchestrator', x: 76, y: 212, colorVar: 'var(--c-lead)' },
  scout: { label: 'Scout', sub: 'Discovery', x: 256, y: 74, colorVar: 'var(--c-scout)' },
  architect: { label: 'Architect', sub: 'Optional', x: 256, y: 162, colorVar: 'var(--c-architect)' },
  designer: { label: 'Designer', sub: 'Optional', x: 256, y: 250, colorVar: 'var(--c-designer)' },
  engineer: { label: 'Engineer', sub: 'Build', x: 452, y: 104, colorVar: 'var(--c-engineer)' },
  writer: { label: 'Writer', sub: 'Write', x: 452, y: 222, colorVar: 'var(--c-writer)' },
  critic: { label: 'Critic', sub: 'Review', x: 622, y: 162, colorVar: 'var(--c-critic)' },
};

// Default tier per specialist, used for node subtitles before a run assigns models.
// Two tiers show as their model families ("A / B"); one tier shows its short model name.
const DEFAULT_NODE_TIERS: Partial<Record<AgentActor, string[]>> = {
  scout: ['fast'],
  engineer: ['standard', 'strong'],
  writer: ['light', 'strong'],
  critic: ['strong'],
};

function defaultNodeSub(id: AgentActor): string {
  const tierNames = DEFAULT_NODE_TIERS[id];
  const tiers = state.models?.tiers;
  if (!tierNames || !tiers) return NODES[id].sub;
  const models = tierNames.map((t) => tiers[t]?.model).filter((m): m is string => Boolean(m));
  if (models.length === 0) return NODES[id].sub;
  if (models.length === 1) return shortModel(models[0]);
  const families = [...new Set(models.map((m) => shortModel(m).split(/\s+/)[0]))];
  return families.join(' / ');
}

const STAGE_LANES = [
  { label: 'INTAKE', x: 76 },
  { label: 'DISCOVER & DESIGN', x: 256 },
  { label: 'BUILD', x: 452 },
  { label: 'VERIFY', x: 622 },
];

// Minimal crisp 12x12 centered SVG glyphs for each agent avatar
const NODE_ICONS: Record<AgentActor, string> = {
  user: '<circle cx="0" cy="-2.2" r="2.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M -4.2 4.5 C -4.2 1.6 4.2 1.6 4.2 4.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
  lead: '<polygon points="0,-5 4.3,-2.5 4.3,2.5 0,5 -4.3,2.5 -4.3,-2.5" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="0" cy="0" r="1.4" fill="currentColor"/>',
  scout: '<circle cx="-0.8" cy="-0.8" r="3.6" fill="none" stroke="currentColor" stroke-width="1.5"/><line x1="2" y1="2" x2="4.6" y2="4.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  architect: '<path d="M 0 -4.8 L 5 -1.8 L 0 1.2 L -5 -1.8 Z M -4.5 1.4 L 0 4 L 4.5 1.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"/>',
  designer: '<path d="M -4 3.5 C -4 -2 0 -4.5 4.2 -4.2 C 4.4 0 2 4 -4 3.5 Z" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="0.5" cy="-0.5" r="1.1" fill="currentColor"/>',
  engineer: '<path d="M -1.8 -3.2 L -4.8 0 L -1.8 3.2 M 1.8 -3.2 L 4.8 0 L 1.8 3.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
  writer: '<path d="M -3.5 3.8 L -1 3.2 L 3.8 -1.6 L 1.6 -3.8 L -3.2 1 Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>',
  critic: '<path d="M 0 -5 L 4.2 -3.2 L 4.2 0.4 C 4.2 2.8 2.2 4.4 0 5.2 C -2.2 4.4 -4.2 2.8 -4.2 0.4 L -4.2 -3.2 Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M -1.8 0.2 L -0.4 1.6 L 2.2 -1.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
};

let state: DashboardPayload = {
  activeTab: 'flow',
  conversationId: '',
  run: null,
  runs: [],
};

let currentTab: 'flow' | 'plan' = 'flow';
let pinnedRunId: string | null = null; // null = always follow the latest run in this chat
let selectedActor: AgentActor | null = null;
let openEventId: string | null = null;
let graphMode: 'focus' | 'all' = 'focus';
let replayStep: number | null = null; // null = Live mode; 1..N = inspecting/replaying up to step N
let replayPlaying = false;
let replaySpeed: 1 | 2 = 1;
let replayTimer: number | null = null;
const expandedTaskIds = new Set<string>();
let showReviseInput = false;
let motionPaused = false;
let canMessage = false;
let canCallTools = false;
let isInlineSurface = false;
let inlineCollapsed = false;
let userToggledInline = false;
let lastFingerprint = '';
let pollTimer: number | null = null;
let syncInFlight = false;

const app = new App({ name: 'Tech Team', version: '1.3.0' }, {});

function esc(str: string | undefined | null): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg: string) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  window.setTimeout(() => el.classList.remove('show'), 2200);
}

function shortTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function shortModel(model?: string): string {
  if (!model) return '';
  return model.replace(/^Gemini\s+/i, '');
}

// Diagram nodes have room for ~14 characters. Keep the same "Name (Tier)" style as
// the plan's model picker, shortening only "(Medium)" -> "(Med)" to fit.
const NODE_SUB_MAX = 14;
function nodeSubLabel(text: string): string {
  const compact = text.replace(/\(\s*Medium\s*\)/i, '(Med)');
  return compact.length > NODE_SUB_MAX ? `${compact.slice(0, NODE_SUB_MAX - 1)}…` : compact;
}

// Diagram canvas (SVG user units). Below CSS min-width the stage scrolls sideways.
const DIAGRAM_W = 700;
const DIAGRAM_H = 296;

function statusMeta(status: string): { label: string; cls: string } {
  switch (status) {
    case 'idle':
    case '':
      return { label: 'Sleeping', cls: 'pill-neutral' };
    case 'awaiting_approval':
      return { label: 'Needs Approval', cls: 'pill-warning' };
    case 'planning':
      return { label: 'Planning', cls: 'pill-info' };
    case 'executing':
    case 'running':
      return { label: 'Running', cls: 'pill-info' };
    case 'reviewing':
    case 'in_review':
      return { label: 'In Review', cls: 'pill-warning' };
    case 'completed':
    case 'done':
    case 'accepted':
      return { label: 'Done', cls: 'pill-success' };
    case 'blocked':
      return { label: 'Blocked', cls: 'pill-danger' };
    case 'paused':
      return { label: 'Paused', cls: 'pill-warning' };
    case 'cancelled':
      return { label: 'Cancelled', cls: 'pill-neutral' };
    case 'skipped':
      return { label: 'Skipped', cls: 'pill-neutral' };
    default:
      return { label: status ? status[0].toUpperCase() + status.slice(1) : 'Sleeping', cls: 'pill-neutral' };
  }
}

function kindMeta(kind: FlowEventKind): { label: string; stroke: string; dashed: boolean } {
  switch (kind) {
    case 'dispatch':
      return { label: 'Dispatch', stroke: 'var(--c-engineer)', dashed: false };
    case 'artifact':
      return { label: 'Artifact', stroke: 'var(--c-scout)', dashed: false };
    case 'plan_gate':
      return { label: 'Plan Gate', stroke: 'var(--c-lead)', dashed: false };
    case 'handoff':
      // Submitted for review: its own color, so it never reads as a green "Pass".
      return { label: 'Review', stroke: 'var(--c-architect)', dashed: false };
    case 'review_pass':
      return { label: 'PASS', stroke: 'var(--success)', dashed: false };
    case 'review_bounce':
      return { label: 'Fixes', stroke: 'var(--c-critic)', dashed: true };
    case 'escalation':
      return { label: 'Escalated', stroke: 'var(--danger)', dashed: true };
    case 'synthesis':
      return { label: 'Delivered', stroke: 'var(--success)', dashed: false };
    case 'control':
      return { label: 'Control', stroke: 'var(--warning)', dashed: true };
    default:
      return { label: 'Update', stroke: 'var(--text-tertiary)', dashed: false };
  }
}

function setActiveTab(tab: 'flow' | 'plan', moveFocus = false) {
  currentTab = tab;
  const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const panels = Array.from(document.querySelectorAll<HTMLElement>('[role="tabpanel"]'));

  for (const t of tabs) {
    const selected = t.dataset.tab === tab;
    t.setAttribute('aria-selected', String(selected));
    t.tabIndex = selected ? 0 : -1;
    if (selected && moveFocus) t.focus();
  }

  for (const p of panels) {
    const match = p.dataset.panel === tab;
    if (match) p.removeAttribute('hidden');
    else p.setAttribute('hidden', 'until-found');
  }
}

function setupTabs() {
  const tablist = document.querySelector<HTMLElement>('[role="tablist"]');
  const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const panels = Array.from(document.querySelectorAll<HTMLElement>('[role="tabpanel"]'));

  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      setActiveTab(tab.dataset.tab as 'flow' | 'plan');
    });
  }

  tablist?.addEventListener('keydown', (e) => {
    const idx = tabs.findIndex((t) => t.dataset.tab === currentTab);
    if (idx < 0) return;
    let next = -1;
    if (e.key === 'ArrowRight') next = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    if (next >= 0) {
      e.preventDefault();
      setActiveTab(tabs[next].dataset.tab as 'flow' | 'plan', true);
    }
  });

  for (const panel of panels) {
    panel.addEventListener('beforematch', () => {
      const target = panel.dataset.panel as 'flow' | 'plan';
      if (target) setActiveTab(target);
    });
  }
}

async function openFileInPane(filePath: string) {
  const normalized = filePath.replace(/\\/g, '/');
  if (!normalized.includes('/') && !normalized.includes(':')) {
    showToast(`Artifact "${filePath}" lives in this chat's scratch folder.`);
    return;
  }
  const uri = normalized.startsWith('file://')
    ? normalized
    : normalized.startsWith('/')
      ? `file://${normalized}`
      : `file:///${normalized}`;
  try {
    const res = await app.request(
      {
        method: 'com.google.antigravity/toggle-aux-pane',
        params: { tabType: 'fileView', uri },
      },
      z.object({ isError: z.boolean().optional() }).passthrough(),
    );
    if (res?.isError) showToast('Could not preview that file in the side pane.');
  } catch {
    showToast('File preview unavailable.');
  }
}

async function sendToCurrentChat(text: string) {
  if (!canMessage) {
    showToast('Open Tech Team in the conversation side pane to message the Lead.');
    return false;
  }
  try {
    const res = await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text }],
    });
    if (res?.isError) {
      showToast('Could not send message.');
      return false;
    }
    showToast('Sent to chat');
    return true;
  } catch {
    showToast('Could not send message.');
    return false;
  }
}

/** Saves plan edits (and the approval). Returns false if the server refused or couldn't be reached. */
async function persistDraft(approve = false, noteOverride?: string): Promise<boolean> {
  if (!canCallTools || !state.run) return false;
  const tasks: Array<{ id: string; model: string; enabled: boolean }> = [];
  for (const w of state.run.waves) {
    for (const t of w.tasks) {
      tasks.push({ id: t.id, model: t.model, enabled: t.enabled });
    }
  }
  const noteInput = document.getElementById('approval-note') as HTMLInputElement | null;
  const userNote = noteOverride ?? noteInput?.value ?? state.run.userNote ?? '';
  state.run.userNote = userNote;

  try {
    const res = await app.callServerTool({
      name: 'app_update_plan_draft',
      arguments: { runId: state.run.runId, tasks, userNote, approve },
    });
    const { isError, structuredContent, content } = res as {
      isError?: boolean;
      structuredContent?: DashboardPayload;
      content?: Array<{ text?: string }>;
    };
    if (structuredContent) applyPayload(structuredContent, false);
    if (isError) showToast(content?.[0]?.text || 'Could not save the plan.');
    return !isError;
  } catch {
    showToast('Could not save the plan.');
    return false;
  }
}

function allTasks(run: RunState | null): TaskItem[] {
  if (!run) return [];
  return run.waves.flatMap((w) => w.tasks);
}

function syncCompactVisibility() {
  const compactBar = document.getElementById('compact-bar');
  const fullShell = document.getElementById('full-shell');
  const collapseBtn = document.getElementById('btn-collapse-ui');

  if (inlineCollapsed) {
    compactBar?.classList.remove('hidden-el');
    fullShell?.classList.add('hidden-el');
  } else {
    compactBar?.classList.add('hidden-el');
    fullShell?.classList.remove('hidden-el');
    if (isInlineSurface) collapseBtn?.classList.remove('hidden-el');
    else collapseBtn?.classList.add('hidden-el');
  }
}

// Smart non-crossing Bezier edge router (long return paths sweep cleanly outside middle columns)
function computeEdgeGeometry(
  from: AgentActor,
  to: AgentActor,
  hasReverse: boolean,
): { d: string; midX: number; midY: number } {
  const a = NODES[from];
  const b = NODES[to];

  // Long return arc Critic -> Lead sweeps gracefully underneath the middle columns
  if (from === 'critic' && to === 'lead') {
    const sx = a.x - 16;
    const sy = a.y + 24;
    const ex = b.x + 22;
    const ey = b.y + 24;
    const cx = 356;
    const cy = 330;
    const midX = 0.25 * sx + 0.5 * cx + 0.25 * ex;
    const midY = 0.25 * sy + 0.5 * cy + 0.25 * ey;
    return {
      d: `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx} ${cy} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
      midX,
      midY,
    };
  }

  // Long dispatch Lead -> Critic sweeps softly underneath too
  if (from === 'lead' && to === 'critic') {
    const sx = a.x + 34;
    const sy = a.y + 24;
    const ex = b.x - 28;
    const ey = b.y + 24;
    const cx = 356;
    const cy = 312;
    const midX = 0.25 * sx + 0.5 * cx + 0.25 * ex;
    const midY = 0.25 * sy + 0.5 * cy + 0.25 * ey;
    return {
      d: `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx} ${cy} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
      midX,
      midY,
    };
  }

  // Long dispatch Lead -> Engineer arches cleanly over Architect
  if ((from === 'lead' && to === 'engineer') || (from === 'engineer' && to === 'lead')) {
    const isForward = from === 'lead';
    const sx = isForward ? a.x + 48 : a.x - 50;
    const sy = isForward ? a.y - 12 : a.y - 6;
    const ex = isForward ? b.x - 52 : b.x + 50;
    const ey = isForward ? b.y - 6 : b.y - 4;
    const cx = 264;
    const cy = isForward ? 112 : 134;
    const midX = 0.25 * sx + 0.5 * cx + 0.25 * ex;
    const midY = 0.25 * sy + 0.5 * cy + 0.25 * ey;
    return {
      d: `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx} ${cy} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
      midX,
      midY,
    };
  }

  // Long dispatch Lead -> Writer bows cleanly below Architect
  if ((from === 'lead' && to === 'writer') || (from === 'writer' && to === 'lead')) {
    const isForward = from === 'lead';
    const sx = isForward ? a.x + 50 : a.x - 50;
    const sy = isForward ? a.y + 8 : a.y + 12;
    const ex = isForward ? b.x - 52 : b.x + 50;
    const ey = isForward ? b.y + 8 : b.y + 14;
    const cx = 264;
    const cy = isForward ? 286 : 302;
    const midX = 0.25 * sx + 0.5 * cx + 0.25 * ex;
    const midY = 0.25 * sy + 0.5 * cy + 0.25 * ey;
    return {
      d: `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx} ${cy} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
      midX,
      midY,
    };
  }

  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;

  const trimStart = Math.abs(ux) > Math.abs(uy) ? 53 : 26;
  const trimEnd = Math.abs(ux) > Math.abs(uy) ? 57 : 30;

  const sx = a.x + ux * trimStart;
  const sy = a.y + uy * trimStart;
  const ex = b.x - ux * trimEnd;
  const ey = b.y - uy * trimEnd;

  const nx = -uy;
  const ny = ux;
  const curveBias = hasReverse ? 20 : 8;
  const cx = (sx + ex) / 2 + nx * curveBias;
  const cy = (sy + ey) / 2 + ny * curveBias;

  const midX = 0.25 * sx + 0.5 * cx + 0.25 * ex;
  const midY = 0.25 * sy + 0.5 * cy + 0.25 * ey;

  return {
    d: `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
    midX,
    midY,
  };
}

function humanizeHopCaption(ev: FlowEvent): string {
  // Strip noisy raw markdown filenames (brief.md, plan.md, ui-spec.md, handoffs/T1.md) from the story caption
  const cleanLabel = ev.label
    .replace(/\b(delivered|shared|created|updated|passed)?\s*[`"]?[\w./\\-]*brief\.md[`"]?/gi, 'Shared research findings')
    .replace(/\b(delivered|shared|created|updated|passed)?\s*[`"]?[\w./\\-]*ui-spec\.md[`"]?/gi, 'Handed off UI/UX spec')
    .replace(/\b(delivered|shared|created|updated|passed)?\s*[`"]?[\w./\\-]*plan\.md[`"]?/gi, 'Prepared execution plan')
    .replace(/\b[\w./\\-]+\.md\b/gi, '')
    .replace(/\s*->\s*/g, ' → ') // match the "→" used everywhere else
    .replace(/\bGemini\s+/g, '') // short model names, as in the rest of the UI
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (cleanLabel.length >= 4) return cleanLabel;

  switch (ev.kind) {
    case 'dispatch':
      return `Assigned task to ${NODES[ev.to].label}`;
    case 'artifact':
      return `Passed context to ${NODES[ev.to].label}`;
    case 'plan_gate':
      return ev.from === 'user' ? 'Approved execution plan' : 'Proposed plan for your approval';
    case 'handoff':
      return `Submitted deliverable to ${NODES[ev.to].label}`;
    case 'review_pass':
      return 'Verified and approved work';
    case 'review_bounce':
      return `Requested fixes from ${NODES[ev.to].label}`;
    case 'escalation':
      return `Escalated retry to stronger model`;
    case 'synthesis':
      return 'Delivered final verified result';
    case 'control':
      return 'Changed the run';
    default:
      return 'Update';
  }
}

function stopReplayPlayback() {
  replayPlaying = false;
  if (replayTimer !== null) {
    window.clearInterval(replayTimer);
    replayTimer = null;
  }
}

function startReplayPlayback() {
  const total = state.run?.flow?.length ?? 0;
  if (total === 0) return;
  stopReplayPlayback();
  if (replayStep === null || replayStep >= total) {
    replayStep = 1;
  }
  replayPlaying = true;
  const ev = state.run!.flow[replayStep - 1];
  if (ev) openEventId = ev.id;
  renderFlowTab();

  const intervalMs = replaySpeed === 2 ? 650 : 1250;
  replayTimer = window.setInterval(() => {
    const events = state.run?.flow ?? [];
    if (!replayPlaying || events.length === 0) {
      stopReplayPlayback();
      return;
    }
    if (replayStep === null || replayStep >= events.length) {
      stopReplayPlayback();
      renderFlowTab();
      return;
    }
    replayStep += 1;
    openEventId = events[replayStep - 1]?.id ?? null;
    renderFlowTab();
  }, intervalMs);
}

// Clean, Zero-Clutter Live & Replayable Information-Flow SVG Graph (no floating .md pills)
function renderFlowDiagramSvg(run: RunState, visibleEvents: FlowEvent[], isReplaying: boolean): string {
  const events = visibleEvents;
  const tasks = allTasks(run);
  const currentStepEvent =
    (isReplaying && events.length > 0 ? events[events.length - 1] : null) ??
    (openEventId ? events.find((e) => e.id === openEventId) : null) ??
    (events.length > 0 ? events[events.length - 1] : null);

  interface EdgeAgg {
    key: string;
    from: AgentActor;
    to: AgentActor;
    events: FlowEvent[];
    latest: FlowEvent;
    anyActive: boolean;
  }
  const edgeMap = new Map<string, EdgeAgg>();
  for (const ev of events) {
    if (ev.from === ev.to) continue;
    const key = `${ev.from}->${ev.to}`;
    const existing = edgeMap.get(key);
    if (existing) {
      existing.events.push(ev);
      existing.latest = ev;
      existing.anyActive = existing.anyActive || Boolean(ev.active);
    } else {
      edgeMap.set(key, {
        key,
        from: ev.from,
        to: ev.to,
        events: [ev],
        latest: ev,
        anyActive: Boolean(ev.active),
      });
    }
  }

  const actorActive = new Set<AgentActor>();
  const actorTouched = new Set<AgentActor>();
  const actorModel = new Map<AgentActor, string>();
  const actorTaskSummary = new Map<AgentActor, string>();

  for (const ev of events) {
    actorTouched.add(ev.from);
    actorTouched.add(ev.to);
    if (!isReplaying && ev.active) actorActive.add(ev.to);
    if (ev.model && ev.to !== 'user' && ev.to !== 'lead') {
      actorModel.set(ev.to, shortModel(ev.model));
    }
  }
  if (isReplaying && currentStepEvent) {
    actorActive.add(currentStepEvent.to);
  }
  if (!isReplaying) {
    for (const t of tasks) {
      actorTouched.add(t.owner);
      if (t.status === 'running') actorActive.add(t.owner);
      if (t.status === 'in_review') actorActive.add('critic');
      if (t.model) actorModel.set(t.owner, shortModel(t.model));
    }
    for (const role of ['scout', 'architect', 'designer', 'engineer', 'writer', 'critic'] as SpecialistRole[]) {
      const rt = tasks.filter((t) => t.owner === role && t.enabled !== false);
      if (rt.length > 0) {
        const done = rt.filter((t) => t.status === 'done').length;
        actorTaskSummary.set(role, `${done}/${rt.length}`);
      }
    }
  }

  // Subtle dot-grid canvas + quiet stage column headers
  const stageHeadersHtml = `
    <g aria-hidden="true">
      <rect x="0" y="0" width="${DIAGRAM_W}" height="${DIAGRAM_H}" fill="url(#tt-dot-grid)" opacity="0.55"/>
      ${STAGE_LANES.map(
        (lane) =>
          `<text x="${lane.x}" y="22" text-anchor="middle" font-size="9" font-weight="700" letter-spacing="0.09em" fill="var(--text-tertiary)" opacity="0.7">${lane.label}</text>`,
      ).join('')}
      <line x1="166" y1="34" x2="166" y2="${DIAGRAM_H - 10}" stroke="var(--border-secondary)" stroke-width="1" stroke-dasharray="2 6" opacity="0.45"/>
      <line x1="354" y1="34" x2="354" y2="${DIAGRAM_H - 10}" stroke="var(--border-secondary)" stroke-width="1" stroke-dasharray="2 6" opacity="0.45"/>
      <line x1="538" y1="34" x2="538" y2="${DIAGRAM_H - 10}" stroke="var(--border-secondary)" stroke-width="1" stroke-dasharray="2 6" opacity="0.45"/>
    </g>
  `;

  // Sort edges so the featured/current edge always paints crisply on top
  const edgesSorted = Array.from(edgeMap.values()).sort((a, b) => {
    const score = (e: EdgeAgg) =>
      (currentStepEvent && e.events.some((x) => x.id === currentStepEvent.id) ? 4 : 0) +
      (e.anyActive ? 2 : 0);
    return score(a) - score(b);
  });

  const activeEdgesHtml = edgesSorted
    .map((agg) => {
      const hasReverse = edgeMap.has(`${agg.to}->${agg.from}`);
      const { d, midX, midY } = computeEdgeGeometry(agg.from, agg.to, hasReverse);
      const km = kindMeta(agg.latest.kind);

      const isCurrentStep = Boolean(
        currentStepEvent && agg.events.some((e) => e.id === currentStepEvent.id),
      );
      const isLiveActive = !isReplaying && agg.anyActive;
      const isFeatured = isCurrentStep || isLiveActive;
      const matchesActor = Boolean(
        selectedActor && (agg.from === selectedActor || agg.to === selectedActor),
      );

      let opacity = '0.16';
      let strokeWidth = 1.35;
      if (selectedActor) {
        opacity = matchesActor ? (isFeatured ? '1' : '0.68') : '0.08';
        strokeWidth = matchesActor ? (isFeatured ? 2.5 : 1.7) : 1;
      } else if (isFeatured) {
        opacity = '1';
        strokeWidth = isCurrentStep ? 2.6 : 2.2;
      } else if (graphMode === 'all') {
        opacity = '0.46';
        strokeWidth = 1.5;
      }

      const markerId =
        agg.latest.kind === 'review_pass' || agg.latest.kind === 'synthesis'
          ? 'arrow-success'
          : agg.latest.kind === 'review_bounce'
            ? 'arrow-warn'
            : agg.latest.kind === 'escalation'
              ? 'arrow-danger'
              : 'arrow-brand';

      const showAnimatedFlow = isCurrentStep || isLiveActive;
      const orbDur = replayPlaying && replaySpeed === 2 ? '0.6s' : '1.15s';

      // Tiny minimal count pip ONLY on multi-hop trails in 'all' mode (no text boxes or .md labels ever!)
      const countDot =
        !isFeatured && graphMode === 'all' && agg.events.length > 1 && opacity !== '0.08'
          ? `<g transform="translate(${midX.toFixed(1)}, ${midY.toFixed(1)})" opacity="0.8">
               <circle r="7" fill="var(--bg-primary)" stroke="${km.stroke}" stroke-width="1.1"/>
               <text x="0" y="2.8" text-anchor="middle" font-size="8" font-weight="700" fill="var(--text-secondary)">${agg.events.length}</text>
             </g>`
          : '';

      // Smooth traveling glowing energy orb on the featured/active path (replaces ugly .md text labels!)
      const travelOrb = showAnimatedFlow
        ? `<g class="travel-orb">
             <circle r="4.2" fill="${km.stroke}" filter="url(#tt-orb-glow)">
               <animateMotion dur="${orbDur}" repeatCount="indefinite" path="${d}"/>
             </circle>
             <circle r="2" fill="#ffffff">
               <animateMotion dur="${orbDur}" repeatCount="indefinite" path="${d}"/>
             </circle>
           </g>`
        : '';

      return `
        <g class="svg-edge-hit" data-event-id="${esc(agg.latest.id)}" opacity="${opacity}">
          <path d="${d}" fill="none" stroke="transparent" stroke-width="14" />
          <path d="${d}" fill="none" stroke="${km.stroke}" stroke-width="${strokeWidth}" stroke-linecap="round"
            ${km.dashed && !showAnimatedFlow ? 'stroke-dasharray="4 4"' : ''}
            class="${showAnimatedFlow ? 'edge-active-flow' : ''}"
            marker-end="url(#${markerId})" />
          ${travelOrb}
          ${countDot}
        </g>
      `;
    })
    .join('');

  const nodesHtml = (Object.keys(NODES) as AgentActor[])
    .map((id) => {
      const n = NODES[id];
      const isSelected = selectedActor === id;
      const isActive = actorActive.has(id);
      const isCurrentSender = Boolean(currentStepEvent && currentStepEvent.from === id);
      const isCurrentReceiver = Boolean(currentStepEvent && currentStepEvent.to === id);
      const isTouched = actorTouched.has(id) || id === 'user' || id === 'lead';
      const subText = actorModel.get(id) || defaultNodeSub(id);
      const countBadge = actorTaskSummary.get(id);
      const nodeOpacity = !isTouched && !isSelected ? '0.28' : '1';
      const strokeDash = !isTouched && (id === 'architect' || id === 'designer') ? 'stroke-dasharray="3 3"' : '';
      const highlightStroke = isSelected
        ? 'var(--tt-brand)'
        : isActive || isCurrentReceiver || isCurrentSender
          ? n.colorVar
          : isTouched
            ? 'var(--border-primary)'
            : 'var(--border-secondary)';

      return `
        <g class="svg-node" role="button" tabindex="0" data-actor="${id}"
           aria-label="Filter activity by ${n.label}" transform="translate(${n.x}, ${n.y})" opacity="${nodeOpacity}">
          ${
            isActive || (isReplaying && isCurrentReceiver)
              ? `<rect class="node-halo" x="-60" y="-27" width="120" height="54" rx="15" fill="none" stroke="${n.colorVar}" stroke-width="2.8"/>`
              : ''
          }
          <rect class="node-box" x="-55" y="-22" width="110" height="44" rx="11"
            fill="var(--bg-secondary)"
            stroke="${highlightStroke}"
            stroke-width="${isSelected || isCurrentReceiver ? 2.2 : isActive || isCurrentSender ? 1.8 : 1.15}" ${strokeDash} />
          <g transform="translate(-37, 0)" color="${n.colorVar}">
            <circle r="11.5" fill="${n.colorVar}" opacity="0.14"/>
            ${NODE_ICONS[id]}
          </g>
          <text x="-19" y="-3" font-size="11.5" font-weight="650" fill="var(--text-primary)">${esc(n.label)}</text>
          <text x="-19" y="11.5" font-size="9" fill="var(--text-secondary)">${esc(nodeSubLabel(subText))}</text>
          ${
            countBadge
              ? `<g transform="translate(46, -22)" aria-label="${esc(countBadge)} tasks done">
                   <rect x="-14" y="-7" width="28" height="14" rx="7" fill="${n.colorVar}"/>
                   <text x="0" y="2.8" text-anchor="middle" font-size="8.5" font-weight="700" fill="#ffffff">${esc(countBadge)}</text>
                 </g>`
              : ''
          }
        </g>
      `;
    })
    .join('');

  return `
    <svg class="flow-svg" viewBox="0 0 ${DIAGRAM_W} ${DIAGRAM_H}" role="img" aria-label="Live information flow between Tech Team agents"
      data-focus-actor="${currentStepEvent ? currentStepEvent.to : ''}">
      <defs>
        <pattern id="tt-dot-grid" width="18" height="18" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="0.9" fill="var(--border-primary)" opacity="0.45"/>
        </pattern>
        <filter id="tt-orb-glow" x="-80%" y="-80%" width="260%" height="260%">
          <feGaussianBlur stdDeviation="2.2" result="blur"/>
          <feMerge>
            <feMergeNode in="blur"/>
            <feMergeNode in="SourceGraphic"/>
          </feMerge>
        </filter>
        <marker id="arrow-brand" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="var(--tt-brand)"/>
        </marker>
        <marker id="arrow-success" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="var(--success)"/>
        </marker>
        <marker id="arrow-warn" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="var(--c-critic)"/>
        </marker>
        <marker id="arrow-danger" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="var(--danger)"/>
        </marker>
      </defs>
      ${stageHeadersHtml}
      ${activeEdgesHtml}
      ${nodesHtml}
    </svg>
  `;
}

function renderSleepingCard(): string {
  return `
    <div class="sleep-card">
      <div class="sleep-icon-wrap" aria-hidden="true">
        <svg width="32" height="32" viewBox="0 0 256 256" fill="none" opacity="0.6">
          <g stroke="var(--text-secondary)" stroke-width="8" stroke-linecap="round">
            <line x1="128" y1="128" x2="128" y2="52"/>
            <line x1="128" y1="128" x2="193.8" y2="90"/>
            <line x1="128" y1="128" x2="193.8" y2="166"/>
            <line x1="128" y1="128" x2="128" y2="204"/>
            <line x1="128" y1="128" x2="62.2" y2="166"/>
            <line x1="128" y1="128" x2="62.2" y2="90"/>
          </g>
          <g fill="var(--text-secondary)">
            <polygon points="128,31 146,41.5 146,62.5 128,73 110,62.5 110,41.5"/>
            <polygon points="194,69 212,79.5 212,100.5 194,111 176,100.5 176,79.5"/>
            <polygon points="194,145 212,155.5 212,176.5 194,187 176,176.5 176,155.5"/>
            <polygon points="128,183 146,193.5 146,214.5 128,225 110,214.5 110,193.5"/>
            <polygon points="62,145 80,155.5 80,176.5 62,187 44,176.5 44,155.5"/>
            <polygon points="62,69 80,79.5 80,100.5 62,111 44,100.5 44,79.5"/>
            <path fill-rule="evenodd" d="M 128,86 L 164.4,107 L 164.4,149 L 128,170 L 91.6,149 L 91.6,107 Z M 128,109.5 L 112,118.8 L 112,137.2 L 128,146.5 L 144,137.2 L 144,118.8 Z"/>
          </g>
        </svg>
        <span class="sleep-zzz">zZz</span>
      </div>
      <h2 class="sleep-title">Team is sleeping here</h2>
      <p class="sleep-sub">Ask for the team in this chat when you're ready, for example:</p>
      <p class="sleep-example">Use tech-team to add a settings page</p>
    </div>
  `;
}

function renderHeader() {
  const titleEl = document.getElementById('run-title');
  const switcher = document.getElementById('run-switcher') as HTMLSelectElement | null;
  const pill = document.getElementById('run-status-pill');
  const countPlan = document.getElementById('count-plan');
  const countFlow = document.getElementById('count-flow');
  const planDot = document.getElementById('plan-dot');
  const compactTitle = document.getElementById('compact-title');
  const compactStatus = document.getElementById('compact-status');
  const compactCounts = document.getElementById('compact-counts');

  const run = state.run;
  const runs = state.runs ?? [];
  const tasks = allTasks(run);
  const activeTasks = tasks.filter((t) => t.enabled !== false && t.status !== 'skipped');
  const doneCount = activeTasks.filter((t) => t.status === 'done').length;
  const meta = statusMeta(run?.status ?? 'idle');

  if (runs.length > 1 && switcher && titleEl) {
    titleEl.classList.add('hidden-el');
    switcher.classList.remove('hidden-el');
    const desiredHtml = runs
      .map((r) => {
        const sm = statusMeta(r.status);
        const label = `#${r.index} · ${r.title} (${sm.label})`;
        return `<option value="${esc(r.runId)}" ${r.runId === run?.runId ? 'selected' : ''}>${esc(label)}</option>`;
      })
      .join('');
    if (switcher.innerHTML !== desiredHtml) {
      switcher.innerHTML = desiredHtml;
    }
  } else {
    switcher?.classList.add('hidden-el');
    titleEl?.classList.remove('hidden-el');
    if (titleEl) {
      titleEl.textContent = run ? run.title : 'Tech Team';
      titleEl.title = run ? run.title : ''; // full title on hover when it's cut off
    }
  }
  if (pill) {
    pill.textContent = meta.label;
    pill.className = `pill ${meta.cls}`;
  }
  if (planDot) {
    planDot.classList.toggle('hidden-el', run?.status !== 'awaiting_approval');
  }
  if (countPlan) countPlan.textContent = tasks.length > 0 ? String(tasks.length) : '';
  if (countFlow) countFlow.textContent = run?.flow?.length ? String(run.flow.length) : '';

  if (compactTitle) compactTitle.textContent = run ? `Tech Team · ${run.title}` : 'Tech Team';
  if (compactStatus) {
    compactStatus.textContent = meta.label;
    compactStatus.className = `pill ${meta.cls}`;
  }
  if (compactCounts) {
    compactCounts.textContent = run
      ? `${doneCount}/${activeTasks.length} done`
      : 'Team is sleeping here';
  }
  syncCompactVisibility();
  renderRunControls();
}

// ---------------------------------------------------------------------------
// Run controls: Pause / Resume / Cancel. The server records the user's choice
// (the Lead sees it on every tracker reply and new tasks are refused), and a chat
// message tells the Lead right away in case it is idle.
// ---------------------------------------------------------------------------
let confirmingCancel = false;
let controlBusy = false;
const LIVE_STATUSES = ['planning', 'awaiting_approval', 'executing', 'reviewing', 'paused'];

function renderRunControls() {
  const el = document.getElementById('run-controls');
  if (!el) return;
  const run = state.run;
  const status = run?.status ?? 'idle';
  if (!canCallTools || !run || !LIVE_STATUSES.includes(status)) {
    confirmingCancel = false;
    el.classList.add('hidden-el');
    el.dataset.key = '';
    el.innerHTML = '';
    return;
  }

  // Re-render only when something visible changed, so background refreshes
  // don't steal keyboard focus from the buttons.
  const key = `${run.runId}|${status}|${confirmingCancel}|${controlBusy}`;
  if (el.dataset.key === key) return;
  el.dataset.key = key;

  const btn = (action: string, label: string, cls = 'btn btn-sm') =>
    `<button type="button" class="${cls}" data-run-action="${action}" ${controlBusy ? 'disabled' : ''}>${label}</button>`;

  let text: string;
  let actions: string;
  if (confirmingCancel) {
    text = 'Cancel this run? Nothing new will start; finished work is kept.';
    actions = btn('cancel-confirm', 'Cancel run', 'btn btn-sm btn-danger') + btn('cancel-dismiss', 'Keep going');
  } else if (status === 'paused') {
    text = 'Paused. Tasks already running can finish; nothing new starts.';
    actions = btn('resume', 'Resume', 'btn btn-sm btn-primary') + btn('cancel-ask', 'Cancel run');
  } else if (status === 'executing' || status === 'reviewing') {
    text = 'The team is working.';
    actions = btn('pause', 'Pause') + btn('cancel-ask', 'Cancel run');
  } else {
    text = status === 'awaiting_approval' ? 'Waiting for your approval.' : 'The team is planning.';
    actions = btn('cancel-ask', 'Cancel run');
  }

  el.classList.remove('hidden-el');
  el.classList.toggle('is-paused', status === 'paused' && !confirmingCancel);
  el.classList.toggle('is-confirming', confirmingCancel);
  el.innerHTML = `<span class="rc-text">${text}</span><span class="rc-actions">${actions}</span>`;
}

async function controlRun(action: 'pause' | 'resume' | 'cancel') {
  const run = state.run;
  if (!run || controlBusy) return;
  controlBusy = true;
  renderRunControls();
  try {
    const res = (await app.callServerTool({
      name: 'control_run',
      arguments: { runId: run.runId, action },
    })) as { isError?: boolean; structuredContent?: DashboardPayload; content?: Array<{ text?: string }> };
    if (res.structuredContent) applyPayload(res.structuredContent, false);
    if (res.isError) {
      showToast(res.content?.[0]?.text || "Couldn't change the run.");
      return;
    }
    confirmingCancel = false;
    const messages = {
      pause: `Pause the tech-team run "${run.title}" (${run.runId}): let tasks already running finish, start nothing new, and wait until I resume.`,
      resume: `Resume the tech-team run "${run.title}" (${run.runId}) from where it stopped.`,
      cancel: `Cancel the tech-team run "${run.title}" (${run.runId}): stop all work, start nothing new, and give me a short summary of what was done.`,
    };
    if (canMessage) {
      await sendToCurrentChat(messages[action]);
    } else {
      showToast('Done. The Lead will see it on its next update.');
    }
  } catch {
    showToast("Couldn't change the run.");
  } finally {
    controlBusy = false;
    renderRunControls();
  }
}

function setupRunControls() {
  document.getElementById('run-controls')?.addEventListener('click', (e) => {
    const action = (e.target as HTMLElement).closest<HTMLElement>('[data-run-action]')?.dataset.runAction;
    if (!action) return;
    if (action === 'cancel-ask' || action === 'cancel-dismiss') {
      confirmingCancel = action === 'cancel-ask';
      renderRunControls();
      // Keep keyboard users on the decision they're making.
      document
        .querySelector<HTMLElement>(`[data-run-action="${confirmingCancel ? 'cancel-dismiss' : 'cancel-ask'}"]`)
        ?.focus();
      return;
    }
    void controlRun(action === 'cancel-confirm' ? 'cancel' : (action as 'pause' | 'resume'));
  });
}

function renderPlanTab() {
  const root = document.getElementById('content-plan');
  if (!root) return;

  const run = state.run;
  if (!run) {
    root.innerHTML = renderSleepingCard();
    return;
  }

  if (run.waves.length === 0) {
    root.innerHTML = `
      <div class="plan-hero">
        <div style="font-weight:600;">Scouting &amp; drafting plan…</div>
        <p class="plan-goal">${esc(run.goal)}</p>
      </div>
    `;
    return;
  }

  const isAwaiting = run.status === 'awaiting_approval' || run.status === 'planning';
  const totalEnabled = allTasks(run).filter((t) => t.enabled !== false).length;

  const briefHtml = run.briefSummary
    ? `
      <details class="brief-toggle">
        <summary>${run.flow.some((e) => e.from === 'scout') ? 'Scout brief' : 'Background'}</summary>
        <div class="brief-body">${esc(run.briefSummary)}</div>
      </details>
    `
    : '';

  const approvalControls =
    isAwaiting && canMessage
      ? `
        <div class="approve-row">
          <button type="button" id="btn-approve-plan" class="btn btn-primary">Approve &amp; Run (${totalEnabled} tasks)</button>
          <button type="button" id="btn-toggle-revise" class="btn">${showReviseInput ? 'Cancel' : 'Request Changes'}</button>
        </div>
        ${
          showReviseInput
            ? `
              <div class="revise-box">
                <input type="text" id="approval-note" placeholder="Tell the Lead what to adjust…" value="${esc(run.userNote || '')}">
                <button type="button" id="btn-send-revise" class="btn btn-primary btn-sm">Send</button>
              </div>
            `
            : ''
        }
      `
      : '';

  const wavesHtml = run.waves
    .map(
      (w) => `
      <section class="wave-group">
        <div class="wave-header">
          <span>Wave ${w.wave} · ${esc(w.name)}</span>
          <span class="subtle">${w.tasks.length} ${w.tasks.length === 1 ? 'task' : 'tasks'}</span>
        </div>
        ${w.tasks
          .map((t) => {
            const known = modelOptions();
            const options = known.includes(t.model) ? known : [t.model, ...known];
            const isOpen = expandedTaskIds.has(t.id);
            const ownerNode = NODES[t.owner];
            const st = statusMeta(t.status);

            const rightControl = isAwaiting
              ? `
                <select class="model-select" data-id="${esc(t.id)}" aria-label="Model for ${esc(t.id)}">
                  ${options.map((m) => `<option value="${esc(m)}" ${m === t.model ? 'selected' : ''}>${esc(shortModel(m))}</option>`).join('')}
                </select>
              `
              : `
                <span class="subtle">${esc(shortModel(t.model))}</span>
                <span class="pill ${st.cls}">${st.label}</span>
              `;

            const files =
              t.filesTouched && t.filesTouched.length > 0
                ? `<div class="file-chips" style="margin-top:4px;">${t.filesTouched
                    .map(
                      (f) =>
                        `<button type="button" class="file-chip" data-file="${esc(f)}">${esc(f.split(/[\\/]/).pop() || f)}</button>`,
                    )
                    .join('')}</div>`
                : '';

            const detailHtml = isOpen
              ? `
                <div class="task-detail-panel">
                  <div><strong>Owns:</strong> ${esc(t.ownership || 'Assigned scope')}</div>
                  ${t.handoffSummary ? `<div><strong>Latest update:</strong> ${esc(t.handoffSummary)}</div>` : ''}
                  ${files}
                </div>
              `
              : '';

            return `
              <div class="task-row ${t.enabled === false ? 'is-disabled' : ''}">
                <div class="task-row-main">
                  <div class="task-row-left">
                    ${
                      isAwaiting
                        ? `<input type="checkbox" class="task-enable" data-id="${esc(t.id)}" ${t.enabled !== false ? 'checked' : ''} aria-label="Include ${esc(t.id)}">`
                        : ''
                    }
                    <span class="task-code">${esc(t.id)}</span>
                    <span class="task-text">
                      <span class="task-row-title">${esc(t.title)}</span>
                      <span class="task-done-when ${isOpen ? '' : 'is-clamped'}">
                        <strong>Done when:</strong> ${esc(t.acceptance || 'Verified by Critic')}
                      </span>
                    </span>
                  </div>
                  <div class="task-row-right">
                    <span class="owner-tag">
                      <span class="owner-dot" style="background:${ownerNode.colorVar}"></span>${esc(ownerNode.label)}
                    </span>
                    ${rightControl}
                    <button type="button" class="btn btn-ghost btn-sm task-expand" data-id="${esc(t.id)}" aria-expanded="${isOpen}">
                      ${isOpen ? 'Hide' : 'Details'}
                    </button>
                  </div>
                </div>
                ${detailHtml}
              </div>
            `;
          })
          .join('')}
      </section>
    `,
    )
    .join('');

  root.innerHTML = `
    <div class="plan-hero ${isAwaiting ? 'needs-approval' : ''}">
      <p class="plan-goal">${esc(run.goal)}</p>
      ${briefHtml}
      ${approvalControls}
    </div>
    ${wavesHtml}
  `;

  root.querySelectorAll<HTMLSelectElement>('.model-select').forEach((sel) => {
    sel.addEventListener('change', () => {
      const id = sel.dataset.id;
      for (const w of run.waves) {
        const task = w.tasks.find((t) => t.id === id);
        if (task) task.model = sel.value;
      }
      void persistDraft(false);
      showToast(`${id} → ${shortModel(sel.value)}`);
    });
  });

  root.querySelectorAll<HTMLInputElement>('.task-enable').forEach((chk) => {
    chk.addEventListener('change', () => {
      const id = chk.dataset.id;
      for (const w of run.waves) {
        const task = w.tasks.find((t) => t.id === id);
        if (task) task.enabled = chk.checked;
      }
      void persistDraft(false);
      renderPlanTab();
    });
  });

  root.querySelectorAll<HTMLButtonElement>('.task-expand').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      if (!id) return;
      if (expandedTaskIds.has(id)) expandedTaskIds.delete(id);
      else expandedTaskIds.add(id);
      renderPlanTab();
    });
  });

  root.querySelectorAll<HTMLButtonElement>('.file-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const fp = btn.dataset.file;
      if (fp) void openFileInPane(fp);
    });
  });

  document.getElementById('btn-toggle-revise')?.addEventListener('click', () => {
    showReviseInput = !showReviseInput;
    renderPlanTab();
    if (showReviseInput) {
      (document.getElementById('approval-note') as HTMLInputElement | null)?.focus();
    }
  });

  document.getElementById('btn-send-revise')?.addEventListener('click', async () => {
    await persistDraft(false);
    const note = (document.getElementById('approval-note') as HTMLInputElement | null)?.value?.trim();
    if (!note) return showToast('Enter what you want changed.');
    showReviseInput = false;
    await sendToCurrentChat(`Please revise the tech-team plan for "${run.title}": ${note}`);
  });

  document.getElementById('btn-approve-plan')?.addEventListener('click', async () => {
    // 1. Save the edits, which also checks the plan can still be approved (it may have
    //    been cancelled). 2. Tell the Lead. 3. Mark it approved only once the message is
    //    delivered, or the tracker would show "executing" while the Lead still waits.
    const lines = run.waves.flatMap((w) =>
      w.tasks.map((t) =>
        t.enabled !== false
          ? `- ${t.id} (${t.owner}, ${t.model}): ${t.title}`
          : `- ${t.id} [SKIPPED]: ${t.title}`,
      ),
    );
    const note = (document.getElementById('approval-note') as HTMLInputElement | null)?.value?.trim();
    const msg = [
      `Plan approved for "${run.title}" (${run.runId}). Proceed with execution using these task/model settings:`,
      ...lines,
      note ? `\nNote: ${note}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    if (canCallTools && !(await persistDraft(false, note ?? ''))) return;
    const sent = await sendToCurrentChat(msg);
    if (!sent) return;
    showReviseInput = false;
    // Pass the note captured before the await: a background sync may re-render the input.
    await persistDraft(true, note ?? '');
    setActiveTab('flow');
  });
}

// In a narrow pane the diagram scrolls sideways. Keep the user's scroll position
// across re-renders, but bring the active specialist into view when it changes.
let lastDiagramFocus = '';
function keepDiagramInView(root: HTMLElement, prevScroll: number) {
  const stage = root.querySelector<HTMLElement>('.diagram-stage');
  const svg = stage?.querySelector<SVGSVGElement>('.flow-svg');
  if (!stage || !svg) return;
  const focus = (svg.dataset.focusActor ?? '') as AgentActor | '';
  const focusChanged = focus !== lastDiagramFocus;
  lastDiagramFocus = focus;
  if (stage.scrollWidth <= stage.clientWidth) return;
  if (!focusChanged || !focus || !NODES[focus]) {
    stage.scrollLeft = prevScroll;
    return;
  }
  const scale = svg.getBoundingClientRect().width / DIAGRAM_W;
  stage.scrollLeft = Math.max(0, NODES[focus].x * scale - stage.clientWidth / 2);
}

function renderFlowTab() {
  const root = document.getElementById('content-flow');
  if (!root) return;

  const run = state.run;
  if (!run) {
    stopReplayPlayback();
    replayStep = null;
    root.innerHTML = renderSleepingCard();
    return;
  }

  const allEvents = run.flow ?? [];
  const totalSteps = allEvents.length;
  if (replayStep !== null && replayStep > totalSteps) {
    replayStep = totalSteps > 0 ? totalSteps : null;
  }

  const isReplaying = replayStep !== null;
  const visibleEvents = isReplaying ? allEvents.slice(0, replayStep!) : allEvents;
  const tasks = allTasks(run);
  const activeTasks = tasks.filter((t) => t.enabled !== false && t.status !== 'skipped');
  const doneCount = activeTasks.filter((t) => t.status === 'done').length;
  const pct = activeTasks.length > 0 ? Math.round((doneCount / activeTasks.length) * 100) : 0;

  const hasActiveMotion =
    visibleEvents.some((e) => e.active) ||
    isReplaying ||
    tasks.some((t) => t.status === 'running' || t.status === 'in_review');

  const focusedEvent =
    (isReplaying && visibleEvents.length > 0 ? visibleEvents[visibleEvents.length - 1] : null) ??
    (openEventId ? allEvents.find((e) => e.id === openEventId) : null) ??
    (allEvents.length > 0 ? allEvents[allEvents.length - 1] : null);

  const filteredEvents = allEvents.filter(
    (ev) => !selectedActor || ev.from === selectedActor || ev.to === selectedActor,
  );

  const progressHtml =
    activeTasks.length > 0
      ? `
        <div class="progress-header">
          <div class="progress-meta">
            <span>${doneCount} of ${activeTasks.length} tasks done</span>
            <span>${pct}%</span>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
        </div>
      `
      : '';

  const currentIdx = isReplaying ? replayStep! : totalSteps;
  const storyHtml =
    totalSteps > 0 && focusedEvent
      ? (() => {
          const km = kindMeta(focusedEvent.kind);
          return `
            <div class="story-bar">
              <div class="story-caption">
                <div class="story-main">
                  <span class="owner-dot" style="background:${km.stroke}"></span>
                  <span class="story-route">${esc(NODES[focusedEvent.from].label)} → ${esc(NODES[focusedEvent.to].label)}</span>
                  <span class="story-text">${esc(humanizeHopCaption(focusedEvent))}</span>
                </div>
                ${
                  focusedEvent.model
                    ? `<span class="subtle">${esc(shortModel(focusedEvent.model))}</span>`
                    : ''
                }
              </div>
              <div class="replay-bar">
                <button type="button" id="btn-replay-toggle" class="icon-btn ${replayPlaying ? 'is-accent' : ''}">
                  ${replayPlaying ? 'Pause' : '▶ Replay'}
                </button>
                <button type="button" id="btn-replay-prev" class="icon-btn" title="Previous step" ${currentIdx <= 1 ? 'disabled' : ''}>‹</button>
                <input type="range" id="replay-scrubber" class="replay-scrubber" min="1" max="${totalSteps}" value="${currentIdx}" aria-label="Replay flow step">
                <button type="button" id="btn-replay-next" class="icon-btn" title="Next step" ${currentIdx >= totalSteps ? 'disabled' : ''}>›</button>
                <span class="replay-counter">${currentIdx}/${totalSteps}</span>
                <button type="button" id="btn-replay-speed" class="icon-btn" title="Toggle replay speed">${replaySpeed}×</button>
                ${
                  isReplaying
                    ? `<button type="button" id="btn-replay-live" class="icon-btn is-accent" title="Return to live view">Live</button>`
                    : ''
                }
              </div>
            </div>
          `;
        })()
      : '';

  const feedRows =
    filteredEvents.length > 0
      ? filteredEvents
          .slice()
          .reverse()
          .map((ev) => {
            const isOpen = openEventId === ev.id;
            const km = kindMeta(ev.kind);
            const chips =
              ev.artifacts && ev.artifacts.length > 0
                ? `<div class="file-chips">${ev.artifacts
                    .map(
                      (a) =>
                        `<button type="button" class="file-chip" data-file="${esc(a)}" title="${esc(a)}">${esc(a.split(/[\\/]/).pop() || a)}</button>`,
                    )
                    .join('')}</div>`
                : '';

            const detail = isOpen
              ? `
                <div class="feed-detail">
                  <div>${esc(ev.summary)}</div>
                  ${ev.model ? `<div class="subtle">Model: ${esc(shortModel(ev.model))}</div>` : ''}
                  ${chips}
                </div>
              `
              : '';

            return `
              <div class="feed-item ${isOpen ? 'is-open' : ''}" data-toggle-event="${esc(ev.id)}" data-step="${allEvents.indexOf(ev) + 1}">
                <div class="feed-row" role="button" tabindex="0" aria-expanded="${isOpen}">
                  <div class="feed-left">
                    <span class="owner-dot" style="background:${km.stroke}"></span>
                    <span class="feed-route">${esc(NODES[ev.from].label)} → ${esc(NODES[ev.to].label)}</span>
                    <span class="feed-label">${esc(humanizeHopCaption(ev))}</span>
                  </div>
                  <span class="subtle">${esc(shortTime(ev.timestamp))}</span>
                </div>
                ${detail}
              </div>
            `;
          })
          .join('')
      : `<div style="padding:14px;" class="muted">No activity for this filter yet.</div>`;

  const prevStageScroll = root.querySelector<HTMLElement>('.diagram-stage')?.scrollLeft ?? 0;

  root.innerHTML = `
    ${progressHtml}

    <section class="diagram-card">
      <div class="diagram-toolbar">
        <div class="diagram-legend">
          <span class="legend-item"><span class="legend-swatch" style="background:var(--c-engineer)"></span>Task</span>
          <span class="legend-item"><span class="legend-swatch" style="background:var(--c-scout)"></span>Context</span>
          <span class="legend-item"><span class="legend-swatch" style="background:var(--c-architect)"></span>Review</span>
          <span class="legend-item"><span class="legend-swatch" style="background:var(--success)"></span>Pass</span>
          <span class="legend-item"><span class="legend-swatch" style="background:var(--c-critic)"></span>Fix</span>
          <span class="legend-item"><span class="legend-swatch" style="background:var(--danger)"></span>Escalate</span>
        </div>
        <div style="display:flex; align-items:center; gap:6px;">
          ${
            selectedActor
              ? `<button type="button" id="btn-clear-actor" class="filter-pill">${esc(NODES[selectedActor].label)} ×</button>`
              : ''
          }
          <div class="seg-toggle" role="group" aria-label="Graph trail density">
            <button type="button" class="seg-btn" data-graph-mode="focus" aria-pressed="${graphMode === 'focus'}">Focus</button>
            <button type="button" class="seg-btn" data-graph-mode="all" aria-pressed="${graphMode === 'all'}">All</button>
          </div>
          ${
            hasActiveMotion
              ? `<button type="button" id="btn-toggle-motion" class="btn btn-ghost btn-sm" aria-pressed="${motionPaused}">${motionPaused ? 'Resume motion' : 'Pause motion'}</button>`
              : ''
          }
        </div>
      </div>

      <div class="diagram-stage ${motionPaused ? 'motion-paused' : ''}">
        ${renderFlowDiagramSvg(run, visibleEvents, isReplaying)}
      </div>

      ${storyHtml}
    </section>

    <section class="feed-section">
      <div class="section-label">
        <span>Activity (${filteredEvents.length})</span>
        <span class="subtle">Click a row to focus &amp; inspect</span>
      </div>
      <div class="feed-list">${feedRows}</div>
    </section>
  `;

  keepDiagramInView(root, prevStageScroll);

  root.querySelectorAll<SVGGElement>('.svg-node').forEach((node) => {
    const activate = () => {
      const actor = node.dataset.actor as AgentActor;
      selectedActor = selectedActor === actor ? null : actor;
      renderFlowTab();
    };
    node.addEventListener('click', activate);
    node.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activate();
      }
    });
  });

  root.querySelectorAll<SVGGElement>('.svg-edge-hit').forEach((edge) => {
    edge.addEventListener('click', () => {
      const evId = edge.dataset.eventId;
      if (evId) {
        stopReplayPlayback();
        openEventId = openEventId === evId ? null : evId;
        renderFlowTab();
      }
    });
  });

  root.querySelectorAll<HTMLElement>('[data-toggle-event]').forEach((row) => {
    row.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.file-chip')) return;
      stopReplayPlayback();
      const evId = row.dataset.toggleEvent || null;
      const step = Number(row.dataset.step || 0); // position, not seq: old events are trimmed
      if (openEventId === evId) {
        openEventId = null;
        replayStep = null;
      } else {
        openEventId = evId;
        if (step > 0) replayStep = step;
      }
      renderFlowTab();
    });
  });

  // Keyboard: Enter/Space on an activity row toggles it, and focus stays on that row
  // after the re-render.
  root.querySelectorAll<HTMLElement>('.feed-row').forEach((row) => {
    row.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      const id = row.closest<HTMLElement>('[data-toggle-event]')?.dataset.toggleEvent;
      row.click();
      if (id) {
        document
          .querySelector<HTMLElement>(`[data-toggle-event="${CSS.escape(id)}"] .feed-row`)
          ?.focus();
      }
    });
  });

  document.getElementById('btn-clear-actor')?.addEventListener('click', () => {
    selectedActor = null;
    renderFlowTab();
  });

  document.getElementById('btn-toggle-motion')?.addEventListener('click', () => {
    motionPaused = !motionPaused;
    renderFlowTab();
  });

  root.querySelectorAll<HTMLButtonElement>('[data-graph-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      graphMode = btn.dataset.graphMode as 'focus' | 'all';
      renderFlowTab();
    });
  });

  // Replay player controls
  document.getElementById('btn-replay-toggle')?.addEventListener('click', () => {
    if (replayPlaying) {
      stopReplayPlayback();
      renderFlowTab();
    } else {
      startReplayPlayback();
    }
  });

  document.getElementById('btn-replay-prev')?.addEventListener('click', () => {
    stopReplayPlayback();
    const cur = replayStep ?? totalSteps;
    replayStep = Math.max(1, cur - 1);
    openEventId = allEvents[replayStep - 1]?.id ?? null;
    renderFlowTab();
  });

  document.getElementById('btn-replay-next')?.addEventListener('click', () => {
    stopReplayPlayback();
    const cur = replayStep ?? totalSteps;
    replayStep = Math.min(totalSteps, cur + 1);
    openEventId = allEvents[replayStep - 1]?.id ?? null;
    renderFlowTab();
  });

  document.getElementById('replay-scrubber')?.addEventListener('input', (e) => {
    stopReplayPlayback();
    const val = Number((e.target as HTMLInputElement).value);
    replayStep = Math.max(1, Math.min(totalSteps, val));
    openEventId = allEvents[replayStep - 1]?.id ?? null;
    renderFlowTab();
  });

  document.getElementById('btn-replay-speed')?.addEventListener('click', () => {
    replaySpeed = replaySpeed === 1 ? 2 : 1;
    if (replayPlaying) {
      startReplayPlayback();
    } else {
      renderFlowTab();
    }
  });

  document.getElementById('btn-replay-live')?.addEventListener('click', () => {
    stopReplayPlayback();
    replayStep = null;
    openEventId = allEvents.length > 0 ? allEvents[allEvents.length - 1].id : null;
    renderFlowTab();
  });

  root.querySelectorAll<HTMLButtonElement>('.file-chip').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const fp = btn.dataset.file;
      if (fp) void openFileInPane(fp);
    });
  });
}

function payloadFingerprint(p: DashboardPayload): string {
  const r = p.run;
  return JSON.stringify([
    p.conversationId ?? '',
    p.runs?.length ?? 0,
    r?.runId ?? '',
    r?.status ?? 'idle',
    r?.updatedAt ?? '',
    r?.flow?.length ?? 0,
  ]);
}

function applyPayload(payload: DashboardPayload, switchTab = true) {
  const nextFp = payloadFingerprint(payload);
  const changed = nextFp !== lastFingerprint;
  const prevRunId = state.run?.runId;
  const prevLen = state.run?.flow?.length ?? 0;
  const prevStatus = state.run?.status;

  // Switching to another chat: drop any run pinned from the previous chat
  if (payload.conversationId && state.conversationId && payload.conversationId !== state.conversationId) {
    pinnedRunId = null;
  }

  state = {
    ...state,
    ...payload,
  };

  if (payload.compact && !userToggledInline) {
    isInlineSurface = true;
    inlineCollapsed = true;
  }

  // Auto-focus Plan tab when a new plan arrives awaiting approval
  if (switchTab && payload.activeTab) {
    setActiveTab(payload.activeTab);
  } else if (prevStatus !== 'awaiting_approval' && payload.run?.status === 'awaiting_approval') {
    setActiveTab('plan');
  }

  if (!changed && !switchTab) {
    scheduleAutoSync();
    return;
  }

  lastFingerprint = nextFp;
  const nextFlow = state.run?.flow ?? [];
  if (prevRunId && payload.run?.runId !== prevRunId) {
    // Different run now showing: reset replay/filters so graphs never mix
    stopReplayPlayback();
    replayStep = null;
    selectedActor = null;
    openEventId = nextFlow.length > 0 ? nextFlow[nextFlow.length - 1].id : null;
  } else if (replayStep === null && nextFlow.length > prevLen && nextFlow.length > 0) {
    openEventId = nextFlow[nextFlow.length - 1].id;
  }

  renderHeader();
  if (!replayPlaying) {
    renderFlowTab();
  }

  const activeEl = document.activeElement;
  if (activeEl?.id !== 'approval-note') {
    renderPlanTab();
  }

  scheduleAutoSync();
}

function applyTheme(ctx: ReturnType<App['getHostContext']>) {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.dataset.theme = ctx.theme;
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

function scheduleAutoSync() {
  if (pollTimer !== null) {
    window.clearTimeout(pollTimer);
    pollTimer = null;
  }
  if (!canCallTools || document.hidden) return;
  const status = state.run?.status;
  const isActive =
    status === 'planning' ||
    status === 'awaiting_approval' ||
    status === 'executing' ||
    status === 'reviewing' ||
    status === 'paused';
  const delayMs = isActive ? 2200 : 7500;
  pollTimer = window.setTimeout(() => {
    void autoSyncTick();
  }, delayMs);
}

// Sync health: after two failed refreshes in a row, say so instead of silently
// showing stale data. Cleared by the next successful refresh or pushed result.
let lastSyncAt = Date.now();
let syncFailures = 0;

function timeAgo(ts: number): string {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

function renderSyncNotice() {
  const el = document.getElementById('sync-notice');
  if (!el) return;
  if (syncFailures < 2) {
    el.classList.add('hidden-el');
    el.textContent = '';
    return;
  }
  el.textContent = `Not getting updates. Last one ${timeAgo(lastSyncAt)}; retrying. If this continues, restart Antigravity.`;
  el.classList.remove('hidden-el');
}

function markSync(ok: boolean) {
  if (ok) {
    lastSyncAt = Date.now();
    syncFailures = 0;
  } else {
    syncFailures += 1;
  }
  renderSyncNotice();
}

async function autoSyncTick() {
  if (!canCallTools || document.hidden || syncInFlight) {
    scheduleAutoSync();
    return;
  }
  syncInFlight = true;
  try {
    const args: { tab: 'flow' | 'plan'; runId?: string } = { tab: currentTab };
    if (pinnedRunId) args.runId = pinnedRunId;
    const res = await app.callServerTool({
      name: 'app_refresh_state',
      arguments: args,
    });
    if ((res as { isError?: boolean })?.isError) {
      markSync(false);
    } else {
      markSync(true);
      const sc = (res as { structuredContent?: DashboardPayload })?.structuredContent;
      if (sc) applyPayload(sc, false);
    }
  } catch {
    markSync(false); // keep retrying on the normal schedule
  } finally {
    syncInFlight = false;
    scheduleAutoSync();
  }
}

async function boot() {
  setupTabs();

  app.ontoolresult = (result) => {
    const sc = (result as { structuredContent?: DashboardPayload })?.structuredContent;
    if (sc) {
      markSync(true);
      applyPayload(sc, true);
    }
  };

  app.onhostcontextchanged = (ctx) => {
    applyTheme(ctx);
  };

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      void autoSyncTick();
    } else if (pollTimer !== null) {
      window.clearTimeout(pollTimer);
      pollTimer = null;
    }
  });

  setupRunControls();

  document.getElementById('btn-expand-ui')?.addEventListener('click', () => {
    userToggledInline = true;
    inlineCollapsed = false;
    syncCompactVisibility();
  });

  document.getElementById('btn-collapse-ui')?.addEventListener('click', () => {
    userToggledInline = true;
    inlineCollapsed = true;
    syncCompactVisibility();
  });

  document.getElementById('run-switcher')?.addEventListener('change', (e) => {
    const chosen = (e.target as HTMLSelectElement).value;
    const latestId = state.runs?.[0]?.runId;
    // Newest run = auto-follow live; older runs pin for inspection/replay
    pinnedRunId = chosen && chosen !== latestId ? chosen : null;
    stopReplayPlayback();
    replayStep = null;
    lastFingerprint = '';
    void autoSyncTick();
  });

  await app.connect();

  const caps = app.getHostCapabilities();
  canMessage = Boolean((caps as Record<string, unknown> | undefined)?.message);
  canCallTools = Boolean((caps as Record<string, unknown> | undefined)?.serverTools);

  const ctx = app.getHostContext();
  applyTheme(ctx);

  const maxH = (ctx as { containerDimensions?: { maxHeight?: number } } | undefined)?.containerDimensions?.maxHeight;
  if (typeof maxH === 'number' && !userToggledInline) {
    isInlineSurface = true;
    inlineCollapsed = true;
  }

  renderHeader();
  renderPlanTab();
  renderFlowTab();
  scheduleAutoSync();
}

void boot();
