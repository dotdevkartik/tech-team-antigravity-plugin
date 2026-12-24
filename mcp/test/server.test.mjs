// End-to-end tests: start the built server (dist/server.cjs) over stdio with a
// temporary data folder and drive it the way the Lead and the tracker do.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const serverPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'server.cjs');
let tmp;
let client;
let convCounter = 0;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tech-team-test-'));
  client = new Client({ name: 'test', version: '0' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverPath, `--data-dir=${tmp}`, `--memory-dir=${path.join(tmp, 'memory')}`, `--brain-dir=${path.join(tmp, 'brain')}`],
    }),
  );
});

after(async () => {
  await client?.close();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** A fresh chat: call(tool, args) with its own conversation id. */
function chat() {
  const conversationId = `chat-${++convCounter}`;
  return async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: { conversationId, ...args } });
    return { error: Boolean(r.isError), text: r.content[0].text, run: r.structuredContent?.run, data: r.structuredContent };
  };
}

const T1 = { id: 'T1', title: 'Build it', owner: 'engineer', model: 'standard' };
const T2 = { id: 'T2', title: 'Check it', owner: 'critic', model: 'strong' };
const plan = (runId, extra = {}, tasks = [T1, T2]) => ({
  runId,
  title: 'Demo',
  goal: 'g',
  waves: [{ wave: 1, name: 'W', tasks }],
  ...extra,
});
const task = (run, id) => run.waves.flatMap((w) => w.tasks).find((t) => t.id === id);
const state = async (call, runId) => (await call('app_refresh_state', runId ? { runId } : {})).run;

async function approvedRun(call, runId = 'r1', tasks) {
  await call('set_plan', plan(runId, {}, tasks));
  const r = await call('app_update_plan_draft', { runId, tasks: [], approve: true });
  assert.equal(r.error, false, r.text);
  assert.equal(r.run.status, 'executing');
}

// --- Approval gate ---------------------------------------------------------

test('a task cannot start before the user approves the plan', async () => {
  const call = chat();
  await call('set_plan', plan('r1'));
  const r = await call('update_task', { runId: 'r1', taskId: 'T1', status: 'running', runStatus: 'executing' });
  assert.equal(r.error, true);
  const run = await state(call);
  assert.equal(run.status, 'awaiting_approval');
  assert.equal(task(run, 'T1').status, 'pending');
});

test('the Lead cannot skip the gate with a status', async () => {
  const call = chat();
  assert.equal((await call('set_plan', plan('r1', { status: 'executing' }))).run.status, 'awaiting_approval');
  const r = await call('record_handoff', { runId: 'r1', from: 'lead', to: 'engineer', label: 'x', summary: 'x', runStatus: 'executing' });
  assert.equal(r.run.status, 'awaiting_approval');
});

test('approving from the tracker or in chat opens the gate', async () => {
  const ui = chat();
  await approvedRun(ui);
  assert.equal((await ui('update_task', { runId: 'r1', taskId: 'T1', status: 'running' })).error, false);

  const inChat = chat();
  await inChat('set_plan', plan('r1'));
  assert.equal((await inChat('control_run', { runId: 'r1', action: 'approve' })).run.status, 'executing');
  assert.equal((await inChat('update_task', { runId: 'r1', taskId: 'T1', status: 'running' })).error, false);
});

test('a task the user switched off cannot start', async () => {
  const call = chat();
  await call('set_plan', plan('r1'));
  await call('app_update_plan_draft', { runId: 'r1', tasks: [{ id: 'T1', enabled: false }], approve: true });
  assert.equal((await call('update_task', { runId: 'r1', taskId: 'T1', status: 'running' })).error, true);
  assert.equal(task(await state(call), 'T1').status, 'skipped');
  assert.equal((await call('update_task', { runId: 'r1', taskId: 'T2', status: 'running' })).error, false);
});

test('runs saved before the gate existed keep working', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tech-team-legacy-'));
  const legacy = { runId: 'old', conversationId: 'c', title: 'Old', status: 'executing', updatedAt: '2026-12-21T00:00:00.000Z', waves: [{ wave: 1, name: 'W', tasks: [{ ...T1, status: 'pending', enabled: true }] }], flow: [] };
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ runsByConversation: { c: [legacy] } }));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath, `--data-dir=${dir}`] }));
  try {
    const r = await c.callTool({ name: 'update_task', arguments: { conversationId: 'c', runId: 'old', taskId: 'T1', status: 'running' } });
    assert.equal(Boolean(r.isError), false);
  } finally {
    await c.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// --- Pause, cancel and hitting the right run -------------------------------

test('a late Approve cannot revive a cancelled run', async () => {
  const call = chat();
  await call('set_plan', plan('r1'));
  await call('control_run', { runId: 'r1', action: 'cancel' });
  assert.equal((await call('app_update_plan_draft', { runId: 'r1', tasks: [], approve: true })).error, true);
  assert.equal((await call('control_run', { runId: 'r1', action: 'approve' })).error, true);
  assert.equal((await state(call)).status, 'cancelled');
});

test('an unknown run id changes nothing', async () => {
  const call = chat();
  await approvedRun(call);
  assert.equal((await call('control_run', { runId: 'typo', action: 'cancel' })).error, true);
  assert.equal((await call('update_task', { runId: 'typo', taskId: 'T1', status: 'done' })).error, true);
  assert.equal((await call('app_update_plan_draft', { runId: 'typo', tasks: [], userNote: 'x' })).error, true);
  assert.equal((await call('log_run', { runId: 'typo', title: 'x', tasksCount: 1 })).error, true);
  const run = await state(call);
  assert.equal(run.status, 'executing');
  assert.equal(task(run, 'T1').status, 'pending');
});

test('a late result goes to the run it belongs to', async () => {
  const call = chat();
  await approvedRun(call, 'old');
  await call('update_task', { runId: 'old', taskId: 'T1', status: 'running' });
  await call('control_run', { runId: 'old', action: 'cancel' });
  await approvedRun(call, 'new');
  assert.equal((await call('update_task', { runId: 'old', taskId: 'T1', status: 'done' })).error, false);
  assert.equal(task(await state(call, 'old'), 'T1').status, 'done');
  assert.equal(task(await state(call, 'new'), 'T1').status, 'pending');
  // Without a run id, T1 could mean either run: ask instead of guessing.
  const r = await call('update_task', { taskId: 'T1', status: 'done' });
  assert.equal(r.error, true);
  assert.match(r.text, /runId/);
});

test('pause, resume and cancel still work', async () => {
  const call = chat();
  await approvedRun(call);
  await call('control_run', { runId: 'r1', action: 'pause' });
  assert.equal((await call('update_task', { runId: 'r1', taskId: 'T1', status: 'running' })).error, true);
  await call('record_handoff', { runId: 'r1', from: 'lead', to: 'scout', label: 'x', summary: 'x', runStatus: 'reviewing' });
  assert.equal((await call('control_run', { runId: 'r1', action: 'resume' })).run.status, 'reviewing');
  await call('update_task', { runId: 'r1', taskId: 'T1', status: 'running' });
  const r = await call('control_run', { runId: 'r1', action: 'cancel' });
  assert.equal(r.run.status, 'cancelled');
  assert.equal(task(r.run, 'T2').status, 'skipped');
  assert.equal((await call('log_run', { runId: 'r1', title: 'x', tasksCount: 2, outcome: 'blocked' })).run.status, 'cancelled');
});

// --- Changing the plan mid-run ---------------------------------------------

test('changing the plan keeps progress and switched-off tasks', async () => {
  const T3 = { id: 'T3', title: 'Docs', owner: 'writer', model: 'light' };
  const call = chat();
  await call('set_plan', plan('r1', {}, [T1, T2, T3]));
  await call('app_update_plan_draft', { runId: 'r1', tasks: [{ id: 'T3', enabled: false }], approve: true });
  await call('update_task', { runId: 'r1', taskId: 'T1', status: 'done', handoffSummary: 'built', filesTouched: ['a.js'] });
  const { run } = await call('set_plan', plan('r1', { status: 'executing' }, [T1, T2, T3]));
  assert.equal(task(run, 'T1').status, 'done');
  assert.equal(task(run, 'T1').handoffSummary, 'built');
  assert.deepEqual(task(run, 'T1').filesTouched, ['a.js']);
  assert.equal(task(run, 'T3').enabled, false);
  assert.equal(task(run, 'T3').status, 'skipped');
  assert.equal(run.status, 'executing', 'the same tasks need no new approval');
});

test('new work in a changed plan needs a new approval and starts clean', async () => {
  const call = chat();
  await approvedRun(call);
  await call('update_task', { runId: 'r1', taskId: 'T1', status: 'done' });
  const different = { ...T1, title: 'Something else' };
  const { run } = await call('set_plan', plan('r1', { status: 'executing' }, [different, T2]));
  assert.equal(task(run, 'T1').status, 'pending');
  assert.equal(run.status, 'awaiting_approval');
});

// --- Truthful history ------------------------------------------------------

test('a plan without Scout never shows a Scout delivery', async () => {
  const call = chat();
  const { run } = await call('set_plan', plan('r1', { briefSummary: 'Skipping Scout.' }));
  assert.equal(run.flow.some((e) => e.from === 'scout'), false);
});

test('Critic work is never recorded as Critic to Critic', async () => {
  const call = chat();
  await approvedRun(call);
  await call('update_task', { runId: 'r1', taskId: 'T2', status: 'running' });
  await call('update_task', { runId: 'r1', taskId: 'T2', status: 'in_review' });
  await call('update_task', { runId: 'r1', taskId: 'T2', status: 'running', reviewRounds: 1 });
  await call('update_task', { runId: 'r1', taskId: 'T2', status: 'running', reviewRounds: 2, escalated: true });
  const { flow } = await state(call);
  assert.equal(flow.some((e) => e.from === e.to), false);
  assert.equal(flow.at(-1).from, 'lead');
});

test('events keep unique ids after old ones are trimmed', async () => {
  const call = chat();
  for (let i = 0; i < 130; i++) {
    await call('record_handoff', { runId: 'r1', from: 'lead', to: 'scout', kind: 'dispatch', label: `e${i}`, summary: 'x' });
  }
  const { flow } = await state(call);
  assert.equal(flow.length, 120);
  assert.equal(new Set(flow.map((e) => e.id)).size, 120);
  assert.equal(flow.at(-1).seq, 130);
});

test('logging a run again replaces its entry', async () => {
  const call = chat();
  const other = chat();
  await approvedRun(call, 'same-id');
  await approvedRun(other, 'same-id');
  const logFile = path.join(tmp, 'memory', 'run-log.jsonl');
  const entries = () => fs.readFileSync(logFile, 'utf8').trim().split('\n').filter((l) => l.includes('same-id')).map((l) => JSON.parse(l));
  await call('log_run', { runId: 'same-id', outcome: 'blocked' });
  await call('log_run', { runId: 'same-id', outcome: 'accepted' });
  assert.equal(entries().length, 1);
  assert.equal(entries()[0].outcome, 'accepted');
  await other('log_run', { runId: 'same-id' });
  assert.equal(entries().length, 2, 'another chat with the same run id is a different run');
});

// --- Cost: the tracker does the bookkeeping --------------------------------

const lastLogEntry = () =>
  JSON.parse(fs.readFileSync(path.join(tmp, 'memory', 'run-log.jsonl'), 'utf8').trim().split('\n').at(-1));

test('set_plan alone starts the run and writes plan.md', async () => {
  const call = chat();
  const runDir = path.join(tmp, 'runs', 'r1');
  const r = await call('set_plan', plan('r1', { runDir, notes: 'Project: C:/demo', briefSummary: 'New project' }, [{ ...T1, ownership: 'app.js', acceptance: 'tests pass' }, T2]));
  assert.equal(r.run.flow[0].label, 'Task Received');
  const file = path.join(runDir, 'plan.md');
  assert.ok(r.text.includes(file));
  for (const part of ['Project: C:/demo', 'New project', 'T1: Build it', 'Owns: app.js', 'Done when: tests pass']) {
    assert.ok(fs.readFileSync(file, 'utf8').includes(part), part);
  }
  await call('app_update_plan_draft', { runId: 'r1', tasks: [{ id: 'T1', enabled: false }], approve: true });
  assert.match(fs.readFileSync(file, 'utf8'), /T1: Build it \(switched off by the user/);
});

test('waves without a number are numbered by position', async () => {
  const call = chat();
  const r = await call('set_plan', { ...plan('r1'), waves: [{ name: 'Build', tasks: [T1] }, { name: 'Check', tasks: [T2] }] });
  assert.equal(r.error, false, r.text);
  assert.deepEqual(r.run.waves.map((w) => w.wave), [1, 2]);
});

test('plan.md is only written to a folder named after the run', async () => {
  const call = chat();
  const elsewhere = path.join(tmp, 'project');
  fs.mkdirSync(elsewhere);
  fs.writeFileSync(path.join(elsewhere, 'plan.md'), 'mine');
  assert.equal((await call('set_plan', plan('r1', { runDir: elsewhere }))).error, false);
  assert.equal(fs.readFileSync(path.join(elsewhere, 'plan.md'), 'utf8'), 'mine');
});

test('log_run fills in the statistics itself', async () => {
  const call = chat();
  await approvedRun(call);
  await call('update_task', { runId: 'r1', taskId: 'T1', status: 'running' });
  await call('update_task', { runId: 'r1', taskId: 'T1', status: 'in_review' });
  await call('update_task', { runId: 'r1', taskId: 'T1', status: 'running', model: 'strong', escalated: true, reviewRounds: 1 });
  await call('update_task', { runId: 'r1', taskId: 'T1', status: 'done' });
  await call('log_run', { runId: 'r1', outcome: 'revised' });
  const e = lastLogEntry();
  assert.deepEqual([e.title, e.tasksCount, e.criticRounds, e.escalations, e.modelsUsed.length], ['Demo', 2, 2, 1, 2]);
  assert.equal(e.tokens, undefined, 'no transcripts, no token numbers');
});

test('a cancelled run is logged as cancelled, not as a delivery', async () => {
  const call = chat();
  await approvedRun(call);
  await call('control_run', { runId: 'r1', action: 'cancel' });
  const { run } = await call('log_run', { runId: 'r1', outcome: 'accepted' });
  assert.equal(lastLogEntry().outcome, 'cancelled');
  assert.equal(run.flow.at(-1).label, 'Closed (cancelled)');
});

test('token use counts the Lead and specialists of this run only', async () => {
  const call = chat();
  const conversationId = `chat-${convCounter}`;
  const at = (seconds) => new Date(Date.now() + seconds * 1000).toISOString();
  const turn = (seconds, input_tokens, cache_read_tokens, output_tokens) => ({ type: 'PLANNER_RESPONSE', created_at: at(seconds), input_tokens, cache_read_tokens, output_tokens });
  const write = (id, rows) => {
    const dir = path.join(tmp, 'brain', id, '.system_generated', 'logs');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'transcript.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n{"half": ');
  };
  write(conversationId, [
    { type: 'USER_INPUT', created_at: at(-900) }, turn(-890, 9999, 9999, 9999),
    { type: 'USER_INPUT', created_at: at(-60) }, turn(-50, 100, 900, 10), turn(1, 100, 900, 10),
  ]);
  write('agent-old', [turn(-880, 5000, 0, 5000)]);
  write('agent-new', [turn(2, 500, 1500, 30)]);
  const agents = path.join(tmp, 'brain', conversationId, '.system_generated', 'subagents');
  fs.mkdirSync(agents, { recursive: true });
  for (const id of ['agent-old', 'agent-new']) {
    fs.writeFileSync(path.join(agents, `${id}.json`), JSON.stringify({ conversationId: id, subagentDescriptor: { typeName: 'engineer' } }));
  }
  await approvedRun(call);
  const r = await call('log_run', { runId: 'r1' });
  const { tokens } = lastLogEntry();
  assert.deepEqual([tokens.input, tokens.cached, tokens.output, tokens.turns], [700, 3300, 50, 3]);
  assert.deepEqual(tokens.byRole.engineer, { turns: 1, input: 500, cached: 1500, output: 30 });
  assert.match(r.text, /4K tokens in \(83% cached\).*lead 50%, engineer 50%/);
});

// --- Memory ----------------------------------------------------------------

test('save_memory refuses empty text and backs up what it replaces', async () => {
  const call = chat();
  const file = path.join(tmp, 'memory', 'lessons.md');
  assert.equal((await call('save_memory', { target: 'lessons', content: 'first' })).error, false);
  assert.equal((await call('save_memory', { target: 'lessons', content: '  \n ' })).error, true);
  assert.equal(fs.readFileSync(file, 'utf8').trim(), 'first');
  await call('save_memory', { target: 'lessons', content: 'second' });
  assert.equal(fs.readFileSync(file, 'utf8').trim(), 'second');
  const dir = path.join(tmp, 'memory', 'backups');
  const backups = () => fs.readdirSync(dir).filter((f) => f.startsWith('lessons'));
  assert.ok(backups().some((f) => fs.readFileSync(path.join(dir, f), 'utf8').trim() === 'first'));
  for (let i = 0; i < 15; i++) await call('save_memory', { target: 'lessons', content: `v${i}` });
  assert.equal(backups().length, 10, 'only the 10 newest backups are kept');
});
