import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyRunEvent,
  createRun,
  readRunEvents,
  restoreRun,
  stopRun,
} from '../app/run-state.ts';

const config = { task: 'Campus', reference: 'Saturday', experts: ['writer'], lang: 'en', search: false, historyRef: '' };
const makeRun = () => createRun('run-a', { ...config, experts: [...config.experts] });
const draft = { runId: 'run-a', type: 'checkpoint', draft: 'Saturday — 500元', revised: '', qcHistory: [], revisions: 0, results: [] };

test('an early EOF retains the draft and distinguishes an interruption from completion', async () => {
  let current = makeRun();
  const stream = new Response(JSON.stringify(draft) + '\n');
  await readRunEvents(stream, (event) => { current = applyRunEvent(current, event); });
  current = stopRun(current, 'interrupted', 500, 'No terminal event');
  assert.equal(current.status, 'interrupted');
  assert.equal(current.draft, draft.draft);
  assert.equal(current.quality, null);
  assert.equal(restoreRun(JSON.stringify(current))?.reference, 'Saturday');
});

test('a heartbeat-only EOF has no terminal event and restores as interrupted with original retry inputs', async () => {
  let current = makeRun();
  const response = new Response(JSON.stringify({runId:'run-a',type:'heartbeat'}) + '\n');
  await readRunEvents(response, event => { current = applyRunEvent(current,event); });
  current = stopRun(current,'interrupted',12000,'Connection ended');
  assert.equal(current.status,'interrupted');
  assert.equal(current.draft,'');
  assert.deepEqual(current.experts,['writer']);
  assert.equal(restoreRun(JSON.stringify(current)).reference,'Saturday');
});

test('a refresh stops running stages and keeps the last completed step and QA state', () => {
  let current = applyRunEvent(makeRun(), { runId: 'run-a', type: 'stage', agent: 'summarizer', status: 'done' });
  current = applyRunEvent(current, { runId: 'run-a', type: 'stage', agent: 'qc', status: 'running' });
  current = applyRunEvent(current, { ...draft, revised: 'Latest revision', qcHistory: [{ score: 85, verdict: 'fail', feedback: 'Wrong date' }], revisions: 1 });
  const restored = restoreRun(JSON.stringify(current));
  assert.equal(restored?.status, 'interrupted');
  assert.equal(restored?.lastCompleted, 'summarizer');
  assert.equal(restored?.agentStatus.qc.status, 'interrupted');
  assert.equal(restored?.revised, 'Latest revision');
  assert.equal(restored?.revisions, 1);
  assert.equal(restored?.qcHistory.length, 1);
});

test('foreign and late events cannot close a newer or cancelled run', () => {
  const start = makeRun();
  const newer = createRun('run-b', { ...config, experts: [...config.experts] });
  assert.equal(applyRunEvent(newer, draft), newer);
  const cancelled = stopRun(start, 'cancelled', 400);
  assert.equal(applyRunEvent(cancelled, draft), cancelled);
  assert.equal(restoreRun(JSON.stringify(cancelled))?.status, 'cancelled');
});

test('a checkpoint completes synthesis even if its stage event is cut off', () => {
  const started = applyRunEvent(makeRun(), { runId: 'run-a', type: 'stage', agent: 'summarizer', status: 'running' });
  const checkpointed = applyRunEvent(started, draft);
  const interrupted = stopRun(checkpointed, 'interrupted', 500);
  assert.equal(interrupted.lastCompleted, 'summarizer');
  assert.equal(interrupted.agentStatus.summarizer.status, 'done');
});

test('an expert replacement preserves the previous draft until the new synthesis checkpoint', () => {
  const initial = applyRunEvent(makeRun(), draft);
  const expert = { subtaskId: '1', agent: 'writer', goal: 'Draft', status: 'done', output: 'New contributor text' };
  const replacing = applyRunEvent(initial, { runId: 'run-a', type: 'expert', result: expert });
  assert.equal(replacing.draft, draft.draft);
  assert.equal(replacing.draftMatchesResults, false);
  const replaced = applyRunEvent(replacing, { ...draft, draft: 'New synthesis', results: [expert] });
  assert.equal(replaced.draft, 'New synthesis');
  assert.equal(replaced.draftMatchesResults, true);
});

test('NDJSON handles chunked UTF-8, a valid terminal line without a newline, and rejects a partial line', async () => {
  const encoder = new TextEncoder();
  const terminal = { runId: 'run-a', type: 'done', quality: { draft: '周六', final: '周六举行', qcHistory: [], revisions: 0 }, results: [] };
  const bytes = encoder.encode(JSON.stringify(terminal));
  let current = makeRun();
  const stream = new ReadableStream({ start(controller) {
    for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
    controller.close();
  } });
  await readRunEvents(new Response(stream), (event) => { current = applyRunEvent(current, event); });
  assert.equal(current.status, 'completed');
  assert.equal(current.quality?.final, '周六举行');
  await assert.rejects(readRunEvents(new Response('{"runId":'), () => {}), SyntaxError);
});
