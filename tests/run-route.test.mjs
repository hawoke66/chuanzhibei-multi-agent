import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, resolve) {
    try {
      return resolve(specifier, context);
    } catch (error) {
      if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
      if (specifier.startsWith('.') && !/\.[cm]?[jt]s$/.test(specifier)) {
        return resolve(specifier + '.ts', context);
      }
      throw error;
    }
  },
});

const { POST } = await import('../app/api/run/route.ts');
const { runExpert } = await import('../lib/experts.ts');
const { summarize, revise } = await import('../lib/quality.ts');

const runId = 'test-run';
const task = 'Write a short introduction about preparing coffee.';
const draft = '## Preparing coffee\nStart with fresh coffee beans.';
const good = { score: 85, verdict: 'pass', feedback: 'Ready.' };
const bad = { score: 72, verdict: 'fail', feedback: '- Add concrete steps.' };
const expert = { subtaskId: '1', agent: 'writer', goal: 'Write a short introduction', output: draft, status: 'done' };

test('core function constraints survive coder, synthesis and revision prompts in both languages', async (t) => {
  const prompts = [];
  mockModel(t, (_role, body) => {
    prompts.push(body.messages[0].content);
    return 'Complete code';
  });
  for (const [lang, task] of [['zh','交付两个核心函数'],['en','Deliver two core functions']]) {
    await runExpert({id:'1',agent:'coder',goal:task,deliverable:'Runnable code'},'','','',lang);
    await summarize(task,[{...expert,agent:'coder'}],lang);
    await revise(task,'draft','Wrong function count',lang);
  }
  assert.equal(prompts.length,6);
  assert.ok(prompts.every(prompt => prompt.includes('2 项') || prompt.includes('2 items')));
  assert.ok(prompts.every(prompt => prompt.includes('完整定义') && prompt.includes('提交前自查')));
});

async function request(payload, signal) {
  return POST(new Request('http://localhost/api/run', {
    method: 'POST',
    body: JSON.stringify({ runId, task, experts: ['writer'], lang: 'en', search: false, ...payload }),
    signal,
  }));
}

async function events(res) {
  assert.equal(res.status, 200);
  return (await res.text()).trim().split('\n').map((line) => JSON.parse(line));
}

function mockModel(t, reply) {
  const before = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = 'fixture';
  t.after(() => {
    if (before === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = before;
  });
  const roles = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const body = JSON.parse(init.body);
    const role = body.messages[0].content.split('\n')[0];
    roles.push(role);
    const content = await reply(role, body, init.signal);
    return Response.json({ choices: [{ message: { content } }], usage: { prompt_tokens: 5, completion_tokens: 2 } });
  });
  return roles;
}

function runReply(role, qualityResponse) {
  if (role.includes('调度官')) return JSON.stringify({ plan: 'Write', subtasks: [{ id: '1', agent: 'writer', goal: expert.goal, deliverable: 'An introduction' }] });
  if (role.includes('质检官')) return qualityResponse;
  return draft;
}

test('a QC exception after synthesis leaves a readable checkpoint and a diagnostic terminal event', async (t) => {
  mockModel(t, (role) => runReply(role, 'malformed model output'));
  const data = await events(await request({ mode: 'run' }));
  const checkpointIndex = data.findIndex((event) => event.type === 'checkpoint');
  const qaIndex = data.findIndex((event) => event.type === 'stage' && event.agent === 'qc' && event.status === 'running');
  assert.ok(checkpointIndex !== -1 && checkpointIndex < qaIndex, JSON.stringify(data.map(({ type, agent, status }) => [type, agent, status])));
  assert.equal(data[checkpointIndex].draft, draft);
  assert.deepEqual(data[checkpointIndex].results, [expert]);
  assert.equal(data.at(-1).type, 'error');
  assert.equal(data.at(-1).phase, 'qc');
  assert.ok(data.every((event) => event.runId === runId));
});

test('campus synthesis asks for one executable itemized budget and uses the raw user materials', async (t) => {
  const reference = '【旧版活动通知】\n活动原定周五举办。\n【更新版活动通知】\n活动改到周六举办，以本更新版为准。\n【预算表】\n预算上限 500 元。海报 80 元，物料 260 元，摊位 140 元。';
  const output = [
    '## 活动排期', '活动正式举办：周六。',
    '## 执行预算', '- 海报：80 元', '- 物料：260 元', '- 摊位：140 元', '预算合计：480 元',
    '## 宣传选题', '1. 备料日记', '2. 校园咖啡地图', '3. 口味投票',
    '## 标题', '1. 周六喝咖啡', '2. 一杯校园限定',
  ].join('\n');
  mockModel(t, (role, body) => {
    if (role.includes('汇总官')) {
      const [system, user] = body.messages.map(({ content }) => content);
      assert.match(system, /活动正式举办/);
      assert.match(system, /唯一的执行预算/);
      assert.match(system, /外部参考报价/);
      assert.match(system, /各自独立编号/);
      assert.match(user, /活动原定周五举办/);
      assert.match(user, /活动改到周六举办，以本更新版为准/);
      assert.match(user, /预算上限 500 元/);
      assert.doesNotMatch(user, /历史无关金额/);
      return output;
    }
    return runReply(role, JSON.stringify(good));
  });
  const data = await events(await request({
    mode: 'run', lang: 'zh', reference, historyRef: '历史无关金额：3000 元',
    task: '写校园活动筹备方案，交付活动排期、预算明细、三条宣传选题和两个标题。',
  }));
  assert.equal(data.at(-1).quality.finalVerdict, 'pass');
});

test('quality continuation after a revision checks the revised text without dispatch or synthesis', async (t) => {
  const revised = draft + '\n- Measure the beans.';
  const roles = mockModel(t, (role, body) => {
    assert.match(role, /质检官/);
    assert.ok(body.messages.at(-1).content.includes(revised));
    assert.ok(body.messages.at(-1).content.includes('Reference detail'));
    return JSON.stringify(good);
  });
  const data = await events(await request({
    mode: 'resume-quality',
    reference: 'Reference detail',
    draft, revised, results: [expert], qcHistory: [bad], revisions: 1,
    usage: { prompt: 15, completion: 4 },
  }));
  assert.equal(roles.length, 1);
  assert.ok(data.every((event) => event.runId === runId));
  assert.equal(data.at(-1).type, 'done');
  assert.deepEqual(data.at(-1).quality.qcHistory.map(({ score }) => score), [72, 85]);
  assert.equal(data.at(-1).quality.revisions, 1);
  assert.equal(data.at(-1).quality.finalVerdict, 'pass');
  assert.deepEqual(data.at(-1).quality.usage, { prompt: 20, completion: 6 });
});

test('single expert retry remains a separate mode with a fresh synthesis and quality review', async (t) => {
  const research = { subtaskId: 'research-1', agent: 'research', goal: 'Find a fact', output: 'A reference fact', status: 'done' };
  const roles = mockModel(t, (role, body) => {
    if (role.includes('质检官')) return JSON.stringify(good);
    if (role.includes('文案官')) assert.match(body.messages.at(-1).content, /A reference fact/);
    return draft;
  });
  const data = await events(await request({
    mode: 'resume',
    experts: ['writer', 'research'],
    retryAgent: 'writer',
    retrySubtask: { id: '1', agent: 'writer', goal: expert.goal, deliverable: 'An introduction' },
    results: [research, { ...expert, output: '', status: 'failed' }],
  }));
  assert.deepEqual(roles.map((role) => role.match(/你是([^。]+)/)?.[1]), ['文案官', '汇总官', '质检官']);
  assert.deepEqual(data.at(-1).results, [research, expert]);
  assert.equal(data.at(-1).quality.finalVerdict, 'pass');
});

test('a role stays running until both of its individual subtask results are emitted', async (t) => {
  mockModel(t, async (role, body) => {
    if (role.includes('调度官')) {
      return JSON.stringify({
        plan: 'Write two sections',
        subtasks: ['First section', 'Second section'].map((goal, index) => ({
          id: String(index + 1), agent: 'writer', goal, deliverable: goal,
        })),
      });
    }
    if (role.includes('文案官') && body.messages.at(-1).content.includes('Second section')) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return runReply(role, JSON.stringify(good));
  });
  const data = await events(await request({ mode: 'run' }));
  const writerEvents = data.flatMap((event) => {
    if (event.type === 'stage' && event.agent === 'writer') return [event.status];
    if (event.type === 'expert' && event.result.agent === 'writer') return [event.result.subtaskId];
    return [];
  });
  assert.deepEqual(writerEvents, ['running', '1', '2', 'done']);
});

test('persistent failure performs an initial check and checks both revisions before manual review', async (t) => {
  let revision = 0;
  const roles = mockModel(t, (role) => {
    if (/质检官/.test(role)) return JSON.stringify(bad);
    assert.match(role, /修订官/);
    return draft + '\nRevision ' + (++revision);
  });
  const data = await events(await request({ mode: 'resume-quality', draft, results: [expert], qcHistory: [], revisions: 0 }));
  assert.deepEqual(roles.map((role) => role.includes('质检官') ? 'check' : 'revise'), ['check', 'revise', 'check', 'revise', 'check']);
  assert.deepEqual(data.filter(({ type }) => type === 'checkpoint').map(({ qcHistory, revisions }) => [qcHistory.length, revisions]), [[1, 0], [1, 1], [2, 1], [2, 2], [3, 2]]);
  assert.equal(data.at(-1).quality.finalVerdict, 'fail');
  assert.match(data.at(-1).quality.final, /Revision 2/);
});

test('a score of 85 with the wrong event date goes to revision and only passes after rechecking', async (t) => {
  const reference = '【旧版活动通知】\n活动原定周五举办。\n【更新版活动通知】\n活动改到周六举办，以本更新版为准。';
  const fixed = '## 活动排期\n活动正式举办：周六。';
  const roles = mockModel(t, (role, body) => {
    if (role.includes('质检官')) return JSON.stringify(good);
    assert.match(role, /修订官/);
    const prompt = body.messages.at(-1).content;
    assert.ok(prompt.includes('周五') && prompt.includes('周六'));
    assert.match(prompt, /程序核对错误/);
    assert.match(prompt, /四项评分意见/);
    return fixed;
  });
  const data = await events(await request({
    mode: 'resume-quality',
    lang: 'zh',
    task: '请根据更新版活动通知写活动排期。',
    reference,
    draft: '## 活动排期\n活动正式举办：周五。',
    qcHistory: [], revisions: 0,
  }));
  assert.ok(data.some(({ agent, status, detail }) => agent === 'qc' && status === 'done' && detail === '85 分 · 关键要求未通过'));
  assert.equal(roles.length, 3);
  const { final, finalVerdict, qcHistory, revisions } = data.at(-1).quality;
  assert.deepEqual(qcHistory.map(({ score, verdict }) => [score, verdict]), [[85, 'fail'], [85, 'pass']]);
  assert.equal(revisions, 1);
  assert.equal(finalVerdict, 'pass');
  assert.ok(final.startsWith(fixed));
});

test('cancelling the response interrupts an active model stage and emits no done event', async (t) => {
  const entered = Promise.withResolvers();
  const aborted = Promise.withResolvers();
  mockModel(t, async (_role, _body, signal) => {
    entered.resolve();
    if (!signal.aborted) await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
    aborted.resolve();
    throw signal.reason;
  });
  const controller = new AbortController();
  const res = await request({ mode: 'resume-quality', draft, results: [expert], qcHistory: [], revisions: 0 }, controller.signal);
  await entered.promise;
  const reader = res.body.getReader();
  const first = await reader.read();
  assert.doesNotMatch(new TextDecoder().decode(first.value), /"type":"done"/);
  controller.abort();
  await reader.cancel();
  const completed = await Promise.race([aborted.promise.then(() => true), new Promise((resolve) => setTimeout(() => resolve(false), 1000))]);
  assert.ok(completed, 'cancel must abort the ongoing model request');
});

test('a disconnected stream can restart from its pre-QA checkpoint without rerunning experts', async (t) => {
  let firstReview = true;
  const roles = mockModel(t, async (role, _body, signal) => {
    if (role.includes('质检官') && firstReview) {
      firstReview = false;
      if (!signal.aborted) await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      throw signal.reason;
    }
    return runReply(role, JSON.stringify(good));
  });
  const response = await request({ mode: 'run' });
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let checkpoint;
  while (!checkpoint) {
    const part = await reader.read();
    assert.ok(!part.done, 'the server closed before publishing the draft');
    for (const line of part.value.trim().split('\n')) {
      const event = JSON.parse(line);
      if (event.type === 'checkpoint') checkpoint = event;
    }
  }
  await reader.cancel();
  assert.equal(checkpoint.draft, draft);
  assert.deepEqual(checkpoint.results, [expert]);
  assert.deepEqual(checkpoint.qcHistory, []);
  const resumed = await events(await request({ ...checkpoint, mode: 'resume-quality' }));
  assert.equal(resumed.at(-1).quality.finalVerdict, 'pass');
  assert.deepEqual(roles.map((role) => role.match(/你是([^。]+)/)?.[1]), ['多智能体协作台的调度官', '文案官', '汇总官', '质检官', '质检官']);
});
