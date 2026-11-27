import assert from 'node:assert/strict';
import test from 'node:test';
import { CAMPUS_CASE, TASK_TEMPLATES } from '../lib/task-templates.ts';

test('the campus example supplies three editable demo materials and four deliverables in both languages', () => {
  assert.match(CAMPUS_CASE.task.zh, /活动排期、预算明细、三条宣传选题和五个标题/);
  assert.match(CAMPUS_CASE.task.en, /event schedule, an itemized budget, three publicity ideas, and five headlines/);
  assert.equal(CAMPUS_CASE.reference.zh.match(/演示资料 \d/g)?.length, 3);
  assert.equal(CAMPUS_CASE.reference.en.match(/Demo material \d/g)?.length, 3);
  assert.match(CAMPUS_CASE.reference.zh, /旧版活动通知[^]*周五[^]*更新版活动通知[^]*改到周六[^]*以本更新版为准/);
  assert.match(CAMPUS_CASE.reference.en, /Original event notice[^]*Friday[^]*Updated event notice[^]*Saturday[^]*supersedes/);
  for (const reference of Object.values(CAMPUS_CASE.reference)) {
    const values = [...reference.matchAll(/\b(500|80|260|140)\b/g)].map((match) => Number(match[0]));
    assert.equal(values.length, 4);
    const [cap, ...items] = values;
    assert.equal(items.reduce((total, item) => total + item, 0), 480);
    assert.equal(cap, 500);
  }
});

test('the existing templates remain available', () => {
  for (const id of ['xiaohongshu', 'social-copy', 'code-scaffold']) {
    assert.ok(TASK_TEMPLATES.some((template) => template.id === id));
  }
});
