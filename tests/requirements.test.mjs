import assert from "node:assert/strict";
import test from "node:test";
import { CAMPUS_CASE, TASK_TEMPLATES } from "../lib/task-templates.ts";
import { checkHardRequirements } from "../lib/requirements.ts";

const task = CAMPUS_CASE.task.zh;
const reference = CAMPUS_CASE.reference.zh;
const correct = [
  "# 校园咖啡快闪店",
  "## 活动排期",
  "原定周五，现改到周六。",
  "- 周五采购物料并布场。",
  "- 周六 10:00 开放摊位。",
  "## 预算明细",
  "| 项目 | 数量 | 金额 |",
  "| --- | --- | --- |",
  "| 海报 | 2 张 | 80 元 |",
  "| 物料 | 60 份 | 260 元 |",
  "| 摊位 | 1 | 140 元 |",
  "| 合计 | | 480 元 |",
  "## 宣传选题（3 条）",
  "1. 认识校园咖啡",
  "   - 拍一条制作花絮",
  "2. 分享咖啡知识",
  "3. 体验校园生活",
  "## 五个标题",
  "1. 课间来杯咖啡",
  "2. 校园里的一杯香",
  "3. 快闪限定的一杯",
  "4. 转角遇见咖啡",
  "5. 咖啡香里的同学",
].join("\n");

test("accepts the updated date, correct sum and actual delivery counts", () => {
  const checks = checkHardRequirements(task, reference, correct);
  assert.equal(checks.length, 4);
  assert.ok(checks.every((check) => check.status === "pass"));
  assert.match(checks[0].evidence, /更新版活动通知/);
  assert.match(checks.find((check) => check.kind === "budget").actual, /480/);
});

test("points out the operational date even if the updated date is cited elsewhere", () => {
  const draft = correct
    .replace("原定周五，现改到周六。", "材料说明：更新版通知写着周六。")
    .replace("周六 10:00 开放摊位。", "周五 10:00 开放摊位。");
  const checks = checkHardRequirements(task, reference, draft);
  assert.deepEqual(checks.filter((check) => check.status !== "pass").map((check) => check.kind), ["date"]);
  assert.match(checks[0].expected, /周六/);
  assert.match(checks[0].actual, /周五/);
});

test("sums 520 in items despite the draft claiming 480 and reports the cap difference", () => {
  const checks = checkHardRequirements(task, reference, correct.replace("260 元", "300 元"));
  const failed = checks.filter((check) => check.status === "fail");
  assert.equal(failed.length, 1);
  assert.equal(failed[0].kind, "budget");
  assert.match(failed[0].actual, /520/);
  assert.match(failed[0].feedback, /超[出支].*20 元/);
  assert.match(failed[0].feedback, /480/);
});

test("counts only delivered headlines when the heading still promises five", () => {
  const checks = checkHardRequirements(task, reference, correct.replace("\n5. 咖啡香里的同学", ""));
  const failed = checks.filter((check) => check.status === "fail");
  assert.equal(failed.length, 1);
  assert.equal(failed[0].kind, "count");
  assert.match(failed[0].label, /标题/);
  assert.match(failed[0].actual, /4/);
});

test("resolves conflicting event dates only when the materials establish priority", () => {
  const checks = checkHardRequirements(task, "活动通知 A：周五举办。\n活动通知 B：周六举办。", correct);
  const date = checks.find((check) => check.kind === "date");
  assert.equal(date?.status, "review");
  assert.match(date.evidence, /周五/);
  assert.match(date.evidence, /周六/);
});

test("uses edited dates, amounts and requested quantities, including an older date in the schedule", () => {
  const editedTask = task.replace("三条宣传选题", "2 个宣传选题");
  const editedReference = reference.replace("周六", "周日").replace("500 元", "450 元").replace("260 元", "210 元");
  const editedDraft = correct.replaceAll("周六", "周日").replace("260 元", "210 元").replace("480 元", "430 元").replace("\n3. 体验校园生活", "");
  const checks = checkHardRequirements(editedTask, editedReference, editedDraft);
  assert.equal(checks.length, 4);
  assert.ok(checks.every((check) => check.status === "pass"));
  assert.match(checks.find((check) => check.kind === "budget").expected, /450/);
  assert.match(checks.find((check) => check.kind === "date").expected, /周日/);
});

test("validates English schedule, CNY line items and ideas without reading a posting date as the event", () => {
  const checks = checkHardRequirements(
    CAMPUS_CASE.task.en,
    CAMPUS_CASE.reference.en,
    "## Event schedule\nThe event takes place on Saturday.\n## Budget breakdown\n- Posters: CNY 80\n- Supplies: CNY 260\n- Stall: CNY 140\n- Total: CNY 480\n## Publicity ideas\n1. Brew at noon\n2. Bring a friend\n3. Chat with the baristas\n## Headlines\n1. Coffee between classes\n2. Smell the coffee\n3. Your Saturday refill\n4. The campus blend\n5. One day only\n## Posting plan\nPost the teaser on Friday.",
    "en",
  );
  assert.equal(checks.length, 4);
  assert.ok(checks.every((check) => check.status === "pass"));
  assert.match(checks[0].evidence, /Updated event notice/);
  assert.match(checks[1].evidence, /Budget sheet/);
});

test("only applies the requested functionality to code and ordinary copy", () => {
  const code = checkHardRequirements(
    "用 Python 写一个命令行待办工具的项目脚手架：目录结构、依赖、入口文件和两个核心函数",
    "",
    "# 核心函数\n```python\ndef add_todo():\n    pass\ndef list_todos():\n    pass\n```",
  );
  assert.deepEqual(code.map((check) => [check.kind, check.status]), [["count", "pass"]]);
  assert.deepEqual(checkHardRequirements("用 Python 写排序脚本", "", "# 排序\n```python\nprint(sorted([2, 1]))\n```"), []);

  const copy = checkHardRequirements(
    "为一场面向大学生的编程入门公开课写三条社媒文案，分别用于班级群、朋友圈和小红书",
    "",
    "## 社媒文案\n### 班级群\n来一起学编程。\n### 朋友圈\n从零开始写代码。\n### 小红书\n编程入门一起打卡。",
  );
  assert.deepEqual(copy.map((check) => [check.kind, check.status]), [["count", "pass"]]);
});

test("validates calendar dates and sums the subtotal column rather than the unit price", () => {
  const checks = checkHardRequirements(
    "为活动制作排期，活动举办日期为 2026-12-05。总预算不超过 500 元。",
    "",
    "## 活动排期\n活动在 12 月 5 日举办。\n## 预算\n| 项目 | 数量 | 单价 | 小计 |\n| --- | --- | --- | --- |\n| 海报 | 3 | 80 元 | 240 元 |\n| 物料 | 2 | 100 元 | 200 元 |\n| 合计 | | | 440 元 |",
  );
  assert.deepEqual(checks.map((check) => [check.kind, check.status]), [["date", "pass"], ["budget", "pass"]]);
  assert.match(checks[1].actual, /440/);
});

test("requires auditable itemized amounts and does not count a claim as delivery", () => {
  const checks = checkHardRequirements(task, reference, "## 活动排期\n活动周六举办。\n## 预算明细\n总计 480 元。\n## 宣传选题\n以下是三条宣传选题。\n## 标题\n已提供五个标题。");
  assert.deepEqual(checks.map((check) => check.status), ["pass", "fail", "fail", "fail"]);
});

test("honors a single original notice and retains the date from an equivalent weekday annotation", () => {
  const checks = checkHardRequirements(
    "交付活动排期。",
    "【原版活动通知】\n活动原定 12 月 5 日（周六）举办。",
    "## 活动时间\n活动于 12 月 5 日（周六）举办。",
  );
  assert.deepEqual(checks.map((check) => [check.kind, check.status]), [["date", "pass"]]);
});

test("counts repeated expenses and calculates quantities times unit prices", () => {
  const checks = checkHardRequirements(
    "总预算 ≤ 500 元。",
    "",
    "## 预算明细\n| 项目 | 数量 | 单价 |\n| --- | --- | --- |\n| 海报 | 2 | 100 元 |\n| 海报 | 2 | 100 元 |\n| 物料 | 2 | 60 元 |\n| 合计 | | 480 元 |",
  );
  assert.deepEqual(checks.map((check) => [check.kind, check.status]), [["budget", "fail"]]);
  assert.match(checks[0].feedback, /520/);
  assert.match(checks[0].feedback, /20 元/);
});

test("counts distinct unnumbered rows and honors an explicit minimum", () => {
  const checks = checkHardRequirements(
    "标题至少 2 个。",
    "",
    "## 标题\n| 标题 | 风格 |\n| --- | --- |\n| 一杯校园香 | 生活 |\n| 咖啡的转角 | 体验 |\n| 校园限定 | 限时 |",
  );
  assert.deepEqual(checks.map((check) => [check.kind, check.status]), [["count", "pass"]]);
  assert.match(checks[0].actual, /3 项/);
});

test("uses explicit comparable version numbers independently of material order", () => {
  const checks = checkHardRequirements(
    "交付活动排期。",
    "【活动通知 v2.1】\n活动周六举办。\n【活动通知 v1.9】\n活动周五举办。",
    "## 活动时间\n活动周六举办。",
  );
  assert.deepEqual(checks.map((check) => [check.kind, check.status]), [["date", "pass"]]);
  assert.match(checks[0].evidence, /v2\.1/);
});

test("does not use the notice issue date as the operating date", () => {
  const checks = checkHardRequirements(
    "交付活动排期。",
    "【更新版活动通知】\n通知发布日期：2026-11-25。\n活动举办日期：2026-12-05。",
    "## 活动时间\n活动于 2026-12-05 举办。",
  );
  assert.deepEqual(checks.map((check) => [check.kind, check.status]), [["date", "pass"]]);
});

test("distinguishes promotion and setup dates in the same line as the event", () => {
  const checks = checkHardRequirements(
    "交付活动排期。",
    "活动周六举办，周五发布预告。",
    "## 活动排期\n周五完成采购和布场、周六正式举办、周日复盘。",
  );
  assert.deepEqual(checks.map((check) => [check.kind, check.status]), [["date", "pass"]]);
});

test("uses the itemized budget table and excludes outside references and promotional recaps", () => {
  const draft = correct.replace(
    "| 合计 | | 480 元 |",
    [
      "| 合计 | | 480 元 |",
      "",
      "> 预算结论：在已列支 480 元的基础上保留 20 元。",
      "参考性成本（周边咖啡店启动资金约 10600 元；卫生许可证 600 元）。",
      "选题 500 元也能做校园快闪。",
      "核心信息：海报 80 元 + 物料 260 元 + 摊位 140 元 + 余 20 元。",
      "宣传推广文案：500 元还可以开个咖啡快闪店。",
      "### 周边店的参考成本",
      "| 项目 | 金额 |",
      "| --- | --- |",
      "| 租金 | 10600 元 |",
    ].join("\n"),
  );
  const budget = checkHardRequirements(task, reference, draft).find((check) => check.kind === "budget");
  assert.equal(budget.status, "pass");
  assert.match(budget.actual, /^480 元/);
  assert.doesNotMatch(budget.actual, /启动资金|许可证|选题|结论|核心信息/);
});

test("applies only the code template's own function count when campus references are retained", () => {
  const code = TASK_TEMPLATES.find((template) => template.id === "code-scaffold").task.zh;
  const draft = "# 待办工具\n~~~python\ndef add_todo():\n    pass\ndef list_todos():\n    pass\ndef _read_store():\n    pass\ndef __repr__():\n    pass\ndef main():\n    pass\n~~~";
  const checks = checkHardRequirements(code, reference + "\n材料提示交付三条宣传选题。", draft);
  assert.deepEqual(checks.map((check) => [check.id, check.status]), [["count-functions", "pass"]]);
});

test("counts entrypoints as functions when the task requests a total without a core qualifier", () => {
  const checks = checkHardRequirements(
    "请交付两个函数。",
    "",
    "~~~python\ndef add_todo():\n    pass\ndef main():\n    pass\n~~~",
  );
  assert.deepEqual(checks.map((check) => [check.id, check.status]), [["count-functions", "pass"]]);
});

test("shows only short operational evidence and preserves contradictory event dates", () => {
  const verbosePromotionalLines = Array.from({ length: 20 }, (_, index) => (index + 1) + ". 周五邀你来校园咖啡快闪 " + "咖啡创意".repeat(40)).join("\n");
  const draft = "## 活动排期\n- 周六正式举办校园咖啡活动。\n### 宣传标题\n" + verbosePromotionalLines;
  const expectedDate = (output) => checkHardRequirements(task, reference, output).find((check) => check.kind === "date");
  const pass = expectedDate(draft);
  assert.equal(pass.status, "pass");
  assert.match(pass.actual, /周六正式举办/);
  assert.doesNotMatch(pass.actual, /周五|咖啡创意/);
  assert.ok(pass.actual.length <= 250);
  const conflict = expectedDate(draft.replace("### 宣传标题", "- 周五 10:00 正式开摊。\n### 宣传标题"));
  assert.equal(conflict.status, "fail");
  assert.match(conflict.actual, /周五/);
  assert.match(conflict.actual, /周六/);
});

test("checks the real edited schedule and account table without rejected dates or cap-only notes", () => {
  const editedReference = reference.replace("周六", "周日").replace("500 元", "620 元").replace("260 元", "390 元");
  const schedule = [
    "## 活动排期",
    "| 阶段 | 事项 | 时间安排 |",
    "|---|---|---|",
    "| 活动正式举办 | 校园咖啡快闪店正式举办 | 周日（以更新版活动通知为准） |",
    "### 活动正式举办",
    "周日（以更新版活动通知为准；旧版通知中的周五安排作废，所有对外物料日期统一为周日）。",
    "说明：除正式举办日期外，其余阶段的具体时间在参考资料中无依据，待确认后补充。冲突来源：旧版活动通知为周五，更新版活动通知为周日，按更新版执行；历史任务参考中“周五改周六”的表述与本次资料不符，不采用。",
  ];
  const budget = [
    "## 执行预算",
    "| 项目 | 应计金额（元） |",
    "|---|---|",
    "| 海报 | 80 |",
    "| 物料 | 390 |",
    "| 摊位 | 140 |",
    "重新求和总额：610 元（预算上限 620 元，余量 10 元）。",
    "备注：设备采购（咖啡机、咖啡豆等）是否在 620 元上限内：待确认/未计入。",
  ].join("\n");
  const checks = checkHardRequirements(task, editedReference, [...schedule, budget].join("\n"));
  const date = checks.find((check) => check.kind === "date");
  assert.equal(date.status, "pass");
  assert.doesNotMatch(date.actual, /周五|周六/);
  const spending = checks.find((check) => check.kind === "budget");
  assert.equal(spending.status, "pass");
  assert.match(spending.actual, /^610 元 · 海报 80 元 \+ 物料 390 元 \+ 摊位 140 元$/);
  const over = checkHardRequirements(task, editedReference, budget.replace("| 物料 | 390 |", "| 物料 | 420 |"))
    .find((check) => check.kind === "budget");
  assert.equal(over.status, "fail");
  assert.match(over.feedback, /640 元.*20 元/);
  const noItems = checkHardRequirements(task, editedReference, budget.replace(/^\|.*\n/gm, ""))
    .find((check) => check.kind === "budget");
  assert.equal(noItems.status, "fail");
});

test("reads fenced definitions in the explicit core-function section without collecting other snippets", () => {
  const code = TASK_TEMPLATES.find((template) => template.id === "code-scaffold").task.zh;
  const draft = [
    "# 两个核心函数",
    "辅助函数 `format_todo(todo)` 仅用于格式化输出。",
    "~~~python\ndef add_todo():\n    pass\ndef list_todos():\n    pass\ndef format_todo():\n    pass\n~~~",
    "# 入口文件",
    "~~~python\ndef parse_args():\n    pass\ndef main():\n    pass\n~~~",
    "# 测试",
    "~~~python\ndef test_add_todo():\n    pass\n~~~",
  ].join("\n");
  const checks = checkHardRequirements(code, "", draft);
  assert.deepEqual(checks.map((check) => [check.id, check.status]), [["count-functions", "pass"]]);
  assert.doesNotMatch(checks[0].actual, /format_todo|parse_args|test_add_todo/);
});

test("a core-function overview cannot hide definitions in the following source-file section", () => {
  const code = TASK_TEMPLATES.find(template => template.id === "code-scaffold").task.zh;
  const draft = [
    "## 核心函数",
    "1. add_todo 添加任务。",
    "2. list_todos 列出任务。",
    "## todos.py",
    "~~~python\ndef add_todo(text):\n    return text\ndef list_todos(tasks):\n    return tasks\n~~~",
    "## 入口",
    "~~~python\ndef main():\n    pass\n~~~",
  ].join("\n");
  const check = checkHardRequirements(code, "", draft)[0];
  assert.equal(check.status, "pass");
  assert.match(check.actual, /2 项/);
  assert.equal(checkHardRequirements(code, "", draft.replace("def list_todos(tasks):", "def _list_todos(tasks):"))[0].status, "fail");
});

test("counts legal Unicode function identifiers without weakening the exact count", () => {
  const code = TASK_TEMPLATES.find(template => template.id === "code-scaffold").task.zh;
  const draft = "## 核心函数\n~~~python\ndef _读取数据():\n    return []\ndef 添加待办任务(内容):\n    return 内容\ndef 列出待办任务(任务):\n    return 任务\n~~~";
  assert.equal(checkHardRequirements(code,"",draft)[0].status,"pass");
  assert.equal(checkHardRequirements(code,"",draft.replace("def 列出待办任务(任务):","def _列出待办任务(任务):"))[0].status,"fail");
});
