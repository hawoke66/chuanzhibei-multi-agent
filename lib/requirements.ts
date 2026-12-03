import type { OutputLang } from './language';

export interface HardRequirementCheck {
  id: string;
  kind: 'date' | 'budget' | 'count';
  label: string;
  expected: string;
  actual: string;
  status: 'pass' | 'fail' | 'review';
  evidence: string;
  feedback: string;
}

interface Line {
  index: number;
  text: string;
  indent: number;
  heading: string;
  level: number;
  context: string;
  source: string;
}

interface Candidate<T> {
  value: T;
  priority: number;
  evidence: string;
  version?: number;
}

const oldVersion = /旧版|原版|原定|原计划|原订|已作废|旧通知|original(?:ly)?\b|previous\b|previously\b|formerly\b|was (?:scheduled|planned)|outdated\b|superseded\b/i;
const updatedVersion = /更新版|新版|最新版|修订版|最终版|以.{0,14}为准|改[到为至在]|调整[到为至]|更新[到为至]|更改[到为至]|变更[到为至]|updated\b|revised\b|latest\b|final version|supersedes\b|(?:moved|changed|rescheduled|postponed) to\b/i;
const dateAnchor = /活动|快闪|举办|举行|开展|开放摊位|开摊|营业|开始营业|现场执行|活动日期|举办日期|event\b|pop[ -]?up\b|takes? place|held\b|open(?:s|ing)? (?:the )?stall/i;
const scheduleHeading = /排期|日程|时间安排|活动时间|举办时间|现场流程|执行时间|schedule\b|timeline\b|event (?:date|time)/i;
const eventPlanning = /活动.{0,8}(?:筹备|策划|方案|实施)|筹备(?:方案|计划)|策划.{0,12}(?:活动|快闪)|(?:event|pop[ -]?up) (?:plan(?:ning)?|preparations?)|\b(?:plan|organize|prepare) (?:an? |the )?(?:[a-z-]+ ){0,8}(?:event|pop[ -]?up|workshop|festival|conference)\b/i;
const promotions = /发布|预热|宣传|推送|海报|招募|采购|准备|布场|撤场|复盘|teaser\b|promot(?:e|ion)|post(?:ing)?\b|cleanup\b|prepar(?:e|ation)|set[- ]?up|purchas(?:e|ing)/i;
const eventOperation = /举办|举行|开展|开放摊位|开摊|营业|event (?:date|takes|will)|takes? place|will be held|open(?:s|ing)? (?:the )?stall/i;
const nonEventSection = /宣传|选题|标题|传播|投放|文案|营销|预热|参考|材料|依据|来源|promot|publicity|headlines?|content ideas|advertis|marketing|teaser|posting|references?\b|sources?\b/i;
const citation = /^(?:摘录|资料|材料|依据|参考|旧通知|更新版通知)|(?:资料|材料|通知)(?:中|上)?(?:写明|写着|注明|提到|显示|称)|(?:the )?(?:notice|reference|material) (?:says|states|lists|mentions)/i;
const historicalDate = /历史(?:任务|资料|记录|参考)|已?作废|被?取消|废弃|未采用|不采用|不再适用|historical|not (?:adopted|used)|cancelled|canceled|discarded/i;
const budgetContext = /预算|经费|费用|开支|成本|budget\b|expenses?\b|cost breakdown/i;
const budgetTotal = /合计|共计|总计|总额|小计总额|总(?:支出|成本|费用|预算)|实际支出|总花费|(?:grand )?total\b|total cost|total spend/i;
const budgetUpper = /(?:预算|经费|成本|金额)?(?:上限|封顶|不得超过|不超过|不高于|不能超过|至多|最多|控制在)|[≤<]=?|(?:budget|spending|expense|cost)\s*(?:cap|limit|ceiling|maximum)|(?:at most|up to|no more than|not (?:to )?exceed|under|within)\b/i;
const spendingNote = /(?:单价|unit (?:price|cost))|(?:结余|余量|剩余|余额|留出|建议|对比|可节省|remain(?:s|ing)?|headroom|saving[s]?|unused)/i;
const expenseSummary = /^(?:(?:备注|说明)\s*[:：]\s*)?(?:(?:重新求和|预算|费用|支出|经费|金额|明细)\s*)?(?:合计|共计|总计|总额|总支出|实际支出|总花费|(?:budget |grand )?total(?: cost| spend)?)(?:\s*[:：=]|\s+(?=[\d¥$]|CNY|USD)|(?=\d))/i;
const externalExpenseContext = /参考|示例|市场价|外部|reference|example|external|market price/i;
const expenseContextExcluded = /宣传|推广|选题|标题|复盘|promot|publicity|headlines?|content ideas|posting/i;
const expenseProse = /^(?:备注|说明|注释|待确认|待人工确认|note)\s*[:：]|预算结论|核心信息|参考|约需|启动资金|已列支|选题|宣传|推广|文案|投入建议|是否(?:在|计入)|(?:未|不|尚未)计入|(?:^|\s)余\s*\d|(?:budget conclusion|reference|example|start-up|key message|promo|publicity|headline|already spent|not included)/i;
const weekdays = [
  ['周一', 'Monday'], ['周二', 'Tuesday'], ['周三', 'Wednesday'], ['周四', 'Thursday'],
  ['周五', 'Friday'], ['周六', 'Saturday'], ['周日', 'Sunday'],
];
const datePattern = /(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*(?:日|号)|(?<!\d)(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)|(?:周|星期|礼拜)\s*([一二三四五六日天1-7])|\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/gi;
const weekdaysZh = '一二三四五六日';
const monthNames = 'January February March April May June July August September October November December'.split(' ');
const englishDatePattern = new RegExp('\\b(' + monthNames.join('|') + ') +([1-9]|[12]\\d|3[01])(?:st|nd|rd|th)?(?:,? +(\\d{4}))?\\b', 'gi');

function normalize(value: string) {
  return value.normalize('NFKC');
}

function linesOf(value: string): Line[] {
  const lines: Line[] = [];
  const headings: { title: string; level: number }[] = [];
  let inFence = false;
  for (const [index, raw] of normalize(value).split(/\r?\n/).entries()) {
    if (/^\s*(?:~~~|\x60{3})/.test(raw)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !raw.trim()) continue;

    const markdown = raw.trim().match(/^(#{1,6})\s+(.+?)(?:\s+#+)?$/);
    const label = raw.trim().match(/^【(.{1,100})】$/)
      ?? raw.trim().match(/^\[((?:Demo material|Reference|Source|Event notice)\b[^\]]{0,90})\]$/i)
      ?? raw.trim().match(/^\*\*([^*]{1,65})\*\*[:：]?$/)
      ?? raw.trim().match(/^[一二三四五六七八九十]+[、.]\s*(.{1,45})$/)
      ?? raw.trim().match(/^((?:旧版|更新版|新版|最新版|原版)?(?:活动)?通知(?:\s*[A-Za-z0-9.]+)?|活动排期|预算(?:明细|表)?|宣传选题|标题|原始资料|参考资料)[:：]?$/);
    const heading = (markdown?.[2] ?? label?.[1] ?? '').replace(/\*\*/g, '');
    const level = markdown?.[1].length ?? (heading ? 2 : 0);
    if (heading) {
      while (headings.length && headings.at(-1)!.level >= level) headings.pop();
      headings.push({ title: heading, level });
    }
    lines.push({
      index,
      text: raw.trim().replace(/[*_]/g, ''),
      indent: raw.length - raw.trimStart().length,
      heading,
      level,
      context: headings.map(({ title }) => title).join(' / '),
      source: headings.at(-1)?.title ?? '',
    });
  }
  return lines;
}

function evidenceFor(line: Line) {
  return line.source && !line.heading ? line.source + ' · ' + line.text : line.text;
}

function priorityOf(text: string, context = '') {
  if (updatedVersion.test(text)) return 2;
  if (oldVersion.test(text)) return 0;
  if (updatedVersion.test(context)) return 2;
  return oldVersion.test(context) ? 0 : 1;
}

function sourceCandidate<T>(value: T, line: Line): Candidate<T> {
  const version = (line.source + ' ' + line.text)
    .match(/(?:\bv(?:ersion)?[ .-]*|版本\s*|第\s*)(\d{1,3})(?:\.(\d{1,3}))?(?:\.(\d{1,3}))?(?=\b|\s*版)/i);
  return {
    value,
    priority: priorityOf(line.text, line.context),
    evidence: evidenceFor(line),
    version: version ? Number(version[1]) * 1_000_000 + Number(version[2] ?? 0) * 1000 + Number(version[3] ?? 0) : undefined,
  };
}

function selectCandidates<T>(candidates: Candidate<T>[], same: (a: T, b: T) => boolean, evidenceLimit?: number) {
  const highest = Math.max(...candidates.map(({ priority }) => priority));
  const prioritized = candidates.filter(({ priority }) => priority === highest);
  const latestVersion = Math.max(...prioritized.map(({ version }) => version ?? -1));
  const selected = prioritized.filter(({ version }) => version === undefined || version === latestVersion);
  const unique = selected.filter((entry, index) => !selected.slice(0, index).some((seen) => same(seen.value, entry.value)));
  const evidence = [...new Set((evidenceLimit ? unique : selected).map((entry) => entry.evidence))].join('；');
  return { unique, evidence: evidenceLimit && evidence.length > evidenceLimit ? evidence.slice(0, evidenceLimit - 1) + '…' : evidence };
}

function dateValues(text: string) {
  const primary = [...text.matchAll(datePattern)].flatMap((match) => {
    const month = Number(match[2] ?? match[5]);
    const day = Number(match[3] ?? match[6]);
    const year = Number(match[1] ?? match[4] ?? 0);
    if (month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year || 2000, month, 0)).getUTCDate()) {
      return [{ value: 'calendar:' + year + '-' + month + '-' + day, index: match.index }];
    }
    const zh = match[7]?.replace('天', '日');
    const weekday = zh
      ? (/\d/.test(zh) ? Number(zh) - 1 : weekdaysZh.indexOf(zh))
      : weekdays.findIndex((day) => day[1].toLowerCase() === match[8]?.toLowerCase());
    return weekday >= 0 ? [{ value: 'weekday:' + weekday, index: match.index }] : [];
  });
  const english = [...text.matchAll(englishDatePattern)].flatMap((match) => {
    const year = Number(match[3] ?? 0);
    const month = monthNames.findIndex((name) => name.toLowerCase() === match[1].toLowerCase()) + 1;
    const day = Number(match[2]);
    return day <= new Date(Date.UTC(year || 2000, month, 0)).getUTCDate()
      ? [{ value: 'calendar:' + year + '-' + month + '-' + day, index: match.index }]
      : [];
  });
  return [...primary, ...english].sort((a, b) => a.index - b.index);
}

function withoutWeekdayAliases(dates: ReturnType<typeof dateValues>) {
  const calendars = dates.filter(({ value }) => value.startsWith('calendar:'));
  if (calendars.length !== 1) return dates;
  const [year, month, day] = calendars[0].value.slice(9).split('-').map(Number);
  const weekday = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
  return dates.filter(({ value }) => !value.startsWith('weekday:') || (year > 0 && value !== 'weekday:' + weekday));
}

function dateEqual(first: string, second: string) {
  if (first === second) return true;
  if (!first.startsWith('calendar:') || !second.startsWith('calendar:')) return false;
  const [firstYear, firstMonth, firstDay] = first.slice(9).split('-');
  const [secondYear, secondMonth, secondDay] = second.slice(9).split('-');
  return firstMonth === secondMonth && firstDay === secondDay && (firstYear === '0' || secondYear === '0');
}

function dateLabel(value: string, lang: OutputLang) {
  if (value.startsWith('weekday:')) return weekdays[Number(value.slice(8))][lang === 'zh' ? 0 : 1];
  const [year, month, day] = value.slice(9).split('-').map(Number);
  return lang === 'zh'
    ? (year ? year + ' 年 ' : '') + month + ' 月 ' + day + ' 日'
    : (year ? year + '-' : '') + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
}

function activeDates(text: string, allowOriginal = false) {
  const change = [...text.matchAll(/(?:现(?:已)?|已)?(?:改[到为至在]|调整[到为至]|变更[到为至]|更新[到为至])|(?:moved|changed|rescheduled|postponed) to|\bnow (?:set for|scheduled for|on)\b/gi)].at(-1);
  const dates = dateValues(change ? text.slice(change.index + change[0].length) : text);
  if (change && dates.length) return withoutWeekdayAliases(dates);
  const current = dates.filter(({ index }) => !oldVersion.test(text.slice(0, index).split(/[。.!;；，,]/).at(-1) ?? ''));
  return withoutWeekdayAliases(current.length || !allowOriginal ? current : dates);
}

function dateClauses(text: string, ignoreCitations = false) {
  if (!promotions.test(text) && (!ignoreCitations || (!citation.test(text) && !historicalDate.test(text)))) return text;
  return text.split(/[,，;；、。]/).map((clause) => clause.trim())
    .filter((clause) => (!promotions.test(clause) || eventOperation.test(clause)) &&
      (!ignoreCitations || (!citation.test(clause) && !historicalDate.test(clause))))
    .join(', ');
}

function expectedDates(inputs: Line[]) {
  return inputs.flatMap((line): Candidate<string>[] => {
    const text = dateClauses(line.text);
    if (!(dateAnchor.test(text) || scheduleHeading.test(text) || /通知|notice/i.test(line.context) || updatedVersion.test(text))) return [];
    const dates = activeDates(text, !/已作废|已取消|superseded|cancelled|canceled/i.test(text));
    return dates.map(({ value }) => sourceCandidate(value, line));
  });
}

function actualDates(lines: Line[]) {
  const candidates = lines.flatMap((line): Candidate<string>[] => {
    const text = dateClauses(line.heading || line.text.replace(/^[-+>\s\d.)]+/, ''), true);
    if (/^\s*>/.test(line.text) || (nonEventSection.test(line.source) && !scheduleHeading.test(line.source))) return [];
    const event = dateAnchor.test(text);
    const schedule = scheduleHeading.test(line.context);
    if (!(event || schedule)) return [];
    const operational = eventOperation.test(text) || updatedVersion.test(text);
    const evidence = line.source && !line.heading ? line.source + ' · ' + text : text;
    return activeDates(text).map(({ value }) => ({ value, priority: operational ? 3 : event ? 2 : 1, evidence }));
  });
  return selectCandidates(candidates, dateEqual, 180);
}

function checkDate(inputs: Line[], lines: Line[], lang: OutputLang): HardRequirementCheck | null {
  const expected = selectCandidates(expectedDates(inputs), dateEqual, 240);
  if (!expected.unique.length) return null;
  const actual = actualDates(lines);
  const zh = lang === 'zh';
  const describe = (entries: Candidate<string>[]) => entries.map(({ value }) => dateLabel(value, lang)).join(zh ? '、' : ', ');
  const expectedText = describe(expected.unique);
  const actualText = describe(actual.unique);
  const conflict = expected.unique.length > 1;
  const passed = !conflict && actual.unique.length > 0 && actual.unique.every(({ value }) => expected.unique.some((date) => dateEqual(date.value, value)));
  const feedback = conflict
    ? (zh ? '活动日期依据冲突（' + expectedText + '），且未标明优先级。保留待人工确认。' : 'Event date sources conflict (' + expectedText + ') without clear priority. Flag for manual confirmation.')
    : passed ? ''
      : (zh ? '请将实际活动排期改为 ' + expectedText + '，当前安排为 ' + (actualText || '未找到明确日期') + '。' : 'Schedule the event for ' + expectedText + '. The draft shows ' + (actualText || 'no explicit date') + '.');
  return {
    id: 'date', kind: 'date', label: zh ? '活动日期' : 'Event date',
    expected: expectedText,
    actual: actualText ? actualText + ' · ' + actual.evidence : zh ? '未找到实际举办日期' : 'No event date found',
    status: conflict ? 'review' : passed ? 'pass' : 'fail',
    evidence: expected.evidence, feedback,
  };
}

interface Amount {
  value: number;
  currency: 'cny' | 'usd';
}

const moneyPattern = /(?:(CNY|RMB|USD|CN¥|US\$|[¥$])\s*)?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)\s*(元|块钱?|CNY\b|RMB\b|USD\b|yuan\b|dollars?\b)?/gi;

function amounts(text: string, fallback: Amount['currency'] = 'cny', allowBare = false): Amount[] {
  return [...text.matchAll(moneyPattern)].flatMap(([, prefix, amount, suffix]) => {
    if (!prefix && !suffix && !allowBare) return [];
    const token = (prefix ?? suffix ?? '').toLowerCase();
    return [{ value: Number(amount.replace(/,/g, '')), currency: !token ? fallback : /usd|\$|dollar/.test(token) ? 'usd' : 'cny' }];
  });
}

function equalAmount(a: Amount, b: Amount) {
  return a.currency === b.currency && a.value === b.value;
}

function amountLabel(amount: Amount, lang: OutputLang) {
  if (amount.currency === 'usd') return lang === 'zh' ? amount.value + ' 美元' : 'USD ' + amount.value;
  return lang === 'zh' ? amount.value + ' 元' : 'CNY ' + amount.value;
}

function budgetCaps(inputs: Line[]) {
  return inputs.flatMap((line): Candidate<Amount>[] => {
    const expression = line.text.match(budgetUpper);
    const context = line.context + ' ' + line.text;
    if (!expression || (!budgetContext.test(context) && !/(?:[¥$]|CNY|RMB|USD)\s*\d|\d\s*(?:元|块钱?|CNY\b|RMB\b|USD\b)/i.test(line.text))) return [];
    const tail = line.text.slice(expression.index! + expression[0].length).split(/[。;；]/)[0];
    const cap = amounts(tail, 'cny', true)[0];
    return cap ? [sourceCandidate(cap, line)] : [];
  });
}

function tableCells(text: string) {
  return text.includes('|') ? text.replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim()) : [];
}

function budgetRows(lines: Line[], currency: Amount['currency']) {
  const declared: Amount[] = [];
  const items: { name: string; amount: Amount }[] = [];
  const tableDeclared: Amount[] = [];
  const tableItems: typeof items = [];
  const hasBudgetSection = lines.some(({ heading }) => heading && budgetContext.test(heading));
  let amountColumn = -1;
  let unitsColumn = -1;
  let quantityColumn = -1;
  let recognizedTable = false;

  const add = (name: string, amount: Amount, table = false) => {
    if (budgetTotal.test(name) || /^小计$/.test(name.trim())) {
      (table ? tableDeclared : declared).push(amount);
      return;
    }
    const key = name.replace(/^[\s\-+·•\d.)、:]+|[:：\s]+$/g, '').toLowerCase();
    if (!key || budgetUpper.test(name) || spendingNote.test(name) || expenseProse.test(name)) return;
    (table ? tableItems : items).push({ name: name.trim(), amount });
  };

  for (const line of lines) {
    if (/^>\s*/.test(line.text) || externalExpenseContext.test(line.source) ||
        (expenseContextExcluded.test(line.source) && !budgetContext.test(line.source))) continue;
    const text = (line.heading || line.text).replace(/^(?:[-+*·•]\s+|\d+[.)、]\s*)/, '');
    const cells = tableCells(text);
    if (!cells.length || line.heading) {
      amountColumn = -1;
      unitsColumn = -1;
      quantityColumn = -1;
      recognizedTable = false;
    }
    const inSection = budgetContext.test(line.context);
    if (cells.length > 1) {
      if (hasBudgetSection && !inSection) continue;
      const subtotal = cells.findIndex((cell) => /^(?:(?:应计|应付|预计|计划|实际|拟)?(?:金额|费用|支出|成本)|小计|总价|总金额|预算(?:金额)?|单项预算|项目金额|amount|subtotal|total(?: cost)?|cost|budget)(?:$|\s*[(（])/i.test(cell));
      const units = cells.findIndex((cell) => /^(?:单价|unit (?:price|cost))/i.test(cell));
      const quantity = cells.findIndex((cell) => /^(?:数量|份数|quantity|qty)(?:$|\s*[(（])/i.test(cell));
      if (subtotal !== -1 || units !== -1) {
        recognizedTable = inSection || cells.some((cell) => /^(?:项目|物品|费用项|支出项|预算项|开支项|费用类别|用途|item|expense|description|category)(?:$|\s*[(（])/i.test(cell));
        amountColumn = subtotal;
        unitsColumn = units;
        quantityColumn = quantity;
        continue;
      }
      if (!recognizedTable) continue;
      const position = amountColumn >= 0 ? amountColumn : unitsColumn >= 0 ? unitsColumn : cells.length - 1;
      const name = cells.find((cell, index) => index !== position && index !== quantityColumn && /[A-Za-z\p{Script=Han}]/u.test(cell)) ?? cells[0];
      const amount = amounts(cells[position] ?? '', currency, amountColumn >= 0 || unitsColumn >= 0).at(-1);
      if (amount && amountColumn < 0 && unitsColumn >= 0 && !budgetTotal.test(name)) {
        const quantity = Number(cells[quantityColumn]?.match(/^\d+(?:\.\d+)?/)?.[0]);
        if (Number.isFinite(quantity)) add(name, { ...amount, value: Math.round(amount.value * quantity * 100) / 100 }, true);
      } else if (amount) {
        add(name, amount, true);
      }
      continue;
    }

    const summary = text.match(expenseSummary);
    if (summary) {
      const amount = amounts(text.slice(summary[0].length), currency, true)[0];
      if (amount) declared.push(amount);
      continue;
    }
    if (expenseProse.test(text)) continue;
    if (hasBudgetSection && !inSection) continue;
    for (const part of text.split(/、|(?<!\d),(?!\d)|[,，](?!\d)|[；;。]/)) {
      const textAmounts = amounts(part, currency);
      const amount = textAmounts.at(-1)
        ?? (inSection && /[:：\s]\s*\d+(?:\.\d+)?\s*$/.test(part) ? amounts(part, currency, true).at(-1) : undefined);
      if (!amount) continue;
      if (budgetTotal.test(part)) continue;
      const name = part.replace(/[:：]?\s*(?:CNY|RMB|USD|CN¥|US\$|[¥$])?\s*\d[\d,.]*\s*(?:元|块钱?|CNY|RMB|USD|yuan|dollars?)?.*$/i, '').trim();
      if ((!inSection && /(?:售价|定价|客单|优惠|购买|price|buy|discount)/i.test(name)) || !/[A-Za-z\p{Script=Han}]/u.test(name)) continue;
      add(name, amount);
    }
  }
  return { declared: [...tableDeclared, ...declared], items: tableItems.length ? tableItems : items };
}

function checkBudget(inputs: Line[], lines: Line[], lang: OutputLang): HardRequirementCheck | null {
  const expected = selectCandidates(budgetCaps(inputs), equalAmount);
  const cap = expected.unique[0]?.value;
  if (!cap) return null;
  const zh = lang === 'zh';
  const { declared, items } = budgetRows(lines, cap.currency);
  const eligible = items.filter(({ amount }) => amount.currency === cap.currency);
  const sum = { value: Math.round(eligible.reduce((total, { amount }) => total + amount.value * 100, 0)) / 100, currency: cap.currency };
  const differences = declared.filter((amount) => amount.currency === cap.currency && !equalAmount(amount, sum));
  const compare = (amount: Amount) => amountLabel(amount, lang);
  const failures: string[] = [];
  if (!items.length) failures.push(zh ? '请按项目列出金额，以便重新核算预算。' : 'List the individual expenses so the budget can be recalculated.');
  if (eligible.length !== items.length) failures.push(zh ? '请统一明细项目与预算上限的币种。' : 'Use the same currency for expenses and the budget cap.');
  if (sum.value > cap.value) {
    const over = compare({ value: Math.round((sum.value - cap.value) * 100) / 100, currency: cap.currency });
    failures.push(zh ? '明细重新求和为 ' + compare(sum) + '，超出预算上限 ' + over + '。' : 'Line items total ' + compare(sum) + ', exceeding the cap by ' + over + '.');
  }
  if (eligible.length && differences.length) {
    const stated = [...new Set(differences.map(compare))].join(zh ? '、' : ', ');
    failures.push(zh ? '稿件标注合计 ' + stated + '，与明细实际合计 ' + compare(sum) + ' 不符。' : 'The stated total (' + stated + ') does not equal the line-item total (' + compare(sum) + ').');
  }
  const conflict = expected.unique.length > 1;
  return {
    id: 'budget', kind: 'budget', label: zh ? '预算上限' : 'Budget cap',
    expected: expected.unique.map(({ value }) => (zh ? '不超过 ' : 'At most ') + compare(value)).join(zh ? '、' : ', '),
    actual: items.length ? compare(sum) + ' · ' + items.map(({ name, amount }) => name + ' ' + compare(amount)).join(' + ') : zh ? '未找到可核算的预算明细' : 'No itemized expenses found',
    status: conflict ? 'review' : failures.length ? 'fail' : 'pass',
    evidence: expected.evidence,
    feedback: conflict ? (zh ? '预算上限存在冲突，且未标明优先级。保留待人工确认。' : 'Budget caps conflict without clear priority. Flag for manual confirmation.') : failures.join(' '),
  };
}

const countTypes = [
  { id: 'ideas', zh: '宣传选题', en: 'Content ideas', pattern: '宣传选题|内容选题|选题|(?:(?:promotional|promotion|publicity|content) )?ideas?|topics?' },
  { id: 'headlines', zh: '标题', en: 'Headlines', pattern: '宣传标题|标题|headlines?|titles?' },
  { id: 'posts', zh: '社媒文案', en: 'Social posts', pattern: '社媒文案|社交媒体文案|宣传文案|文案|social(?: media)? posts?|social copy|posts?' },
  { id: 'functions', zh: '核心函数', en: 'Core functions', pattern: '核心函数|函数|(?:core )?functions?' },
];
const countNumber = '零|[一二两三四五六七八九十]{1,3}|\\d{1,3}|\\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten)\\b';
const countWords = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

function readCount(value: string) {
  if (/^\d+$/u.test(value)) return Number(value);
  const word = countWords.indexOf(value.toLowerCase());
  if (word >= 0) return word;
  const digits = '零一二三四五六七八九';
  const digit = (token: string) => digits.indexOf(token.replace('两', '二'));
  if (!value.includes('十')) return digit(value);
  const [tens, ones] = value.split('十');
  return (tens ? digit(tens) : 1) * 10 + (ones ? digit(ones) : 0);
}

function listCount(lines: Line[], type: typeof countTypes[number], draft: string, coreFunctions: boolean) {
  if (type.id === 'functions') {
    const normalized = normalize(draft);
    const sections = coreFunctions ? lines.filter((line) => /核心函数|core functions?/i.test(line.heading)) : [];
    const sourceLines = normalized.split(/\r?\n/);
    const scoped = sections.flatMap((heading) => {
      const next = lines.find((line) => line.index > heading.index && line.heading && line.level <= heading.level);
      const section = sourceLines.slice(heading.index + 1, next?.index).join('\n');
      return [...section.matchAll(/^ {0,3}(\x60{3,}|~{3,})[^\n]*\n([\s\S]*?)^ {0,3}\1[ \t]*$/gm)].map((match) => match[2]);
    });
    // Some drafts describe core functions first and define them later by filename.
    // Fall back to actual code definitions, never to the overview's claimed count.
    const scopedSource = scoped.join('\n');
    const source = scopedSource.trim() ? scopedSource : normalized;
    const functions = source.matchAll(/^\s*(?:(?:export\s+)?(?:async\s+)?function|(?:async\s+)?def|func|fn)\s+([$_\p{ID_Start}][$_\p{ID_Continue}]*)\s*\(|^\s*(?:export\s+)?(?:const|let)\s+([$_\p{ID_Start}][$_\p{ID_Continue}]*)\s*=\s*(?:async\s+)?(?:\([^()]*\)|[A-Za-z_$][\w$]*)\s*=>/gmu);
    const names = [...new Set([...functions].map((match) => match[1] ?? match[2]))];
    if (names.length || sections.length) {
      const helpers = new Set(coreFunctions ? lines.flatMap(({ index }) =>
        [...sourceLines[index].matchAll(/(?:辅助函数|工具函数|私有函数|入口函数|helper (?:function|method)|entrypoint function)\s*[:：]?\s*\x60?([$_\p{ID_Start}][$_\p{ID_Continue}]*)(?![$_\p{ID_Continue}])/giu)]
          .map((match) => match[1]),
      ) : []);
      const delivered = coreFunctions ? names.filter((name) =>
        !helpers.has(name) && !/^(?:_|test_|(?:main|cli|run_?cli|cli_?main|main_?cli|entry_?point)$)/i.test(name),
      ) : names;
      return { count: delivered.length, evidence: delivered.join('、') };
    }
  }
  const title = new RegExp(type.pattern, 'i');
  const itemLabel = new RegExp('^(?:' + type.pattern + ')\\s*[' + '一二三四五六七八九十\\d' + ']+\\s*[:：.、-]\\s*(.+)$', 'i');
  const headings = lines.filter((line) => line.heading && title.test(line.heading) && !itemLabel.test(line.heading));
  const items = new Set<string>();

  for (const heading of headings) {
    const start = lines.indexOf(heading) + 1;
    const section: Line[] = [];
    for (let i = start; i < lines.length && (!lines[i].heading || lines[i].level > heading.level); i++) section.push(lines[i]);
    const list = section.flatMap((line) => {
      const match = line.text.match(/^(?:\d+[.)、]|[一二三四五六七八九十]+[.)、]|[-+•·])\s*(.+)$/);
      return match && !line.heading ? [{ line, item: match[1] }] : [];
    });
    const shallowest = Math.min(...list.map(({ line }) => line.indent));
    const childHeadings = section.filter((line) => line.heading && !title.test(line.heading));
    const firstChildLevel = Math.min(...childHeadings.map(({ level }) => level));
    const childItems = childHeadings.filter((line) => line.level === firstChildLevel);
    if (childItems.length) {
      childItems.forEach((line) => items.add(line.heading));
    } else if (list.length) {
      list.filter(({ line }) => line.indent === shallowest).forEach(({ item }) => items.add(item));
    } else {
      let itemColumn = -1;
      for (const line of section) {
        const cells = tableCells(line.text);
        if (cells.length < 2 || cells.every((cell) => /^:?-+:?$/.test(cell))) continue;
        const header = cells.findIndex((cell) => title.test(cell) && cell.length < 20);
        if (itemColumn < 0 && header >= 0) {
          itemColumn = header;
          continue;
        }
        const position = itemColumn >= 0 ? itemColumn : /^\d+[.)、]?$/.test(cells[0]) ? 1 : -1;
        if (cells[position]) items.add(cells[position]);
      }
    }
    const inline = heading.heading.match(/(?:[：:]|[、；;])\s*(.+)/)?.[1];
    if (inline?.includes('；') || inline?.includes(';')) {
      inline.split(/[；;]/).filter(Boolean).forEach((item) => items.add(item.trim()));
    }
  }
  for (const line of lines) {
    const item = (line.heading || line.text.replace(/^[-+\s]+/, '')).match(itemLabel)?.[1];
    if (item) items.add(item);
  }
  const values = [...items];
  return { count: values.length, evidence: values.length ? values.slice(0, 6).join('；') : '' };
}

function checkCounts(task: string, taskInputs: Line[], referenceInputs: Line[], lines: Line[], draft: string, lang: OutputLang): HardRequirementCheck[] {
  const zh = lang === 'zh';
  return countTypes.flatMap((type): HardRequirementCheck[] => {
    const inputs = new RegExp(type.pattern, 'i').test(task) ? [...taskInputs, ...referenceInputs] : taskInputs;
    const prefix = new RegExp('(?<number>' + countNumber + ')\\s*(?:条|个|份|段|篇|组|项)?\\s*(?:可执行的?|不同的?|独立的?|备选的?|distinct|different|original)?\\s*(?:' + type.pattern + ')', 'i');
    const suffix = new RegExp('(?:' + type.pattern + ')\\s*[:：为]?\\s*(?<bound>至少|不少于|不低于|最多|至多|不超过)?\\s*(?<number>' + countNumber + ')\\s*(?:条|个|份|段|篇|组|项)(?!\\s*(?:' + countTypes.map((other) => other.pattern).join('|') + '))', 'i');
    const expected = selectCandidates(inputs.flatMap((line) => {
      const text = line.heading || line.text;
      const match = text.match(prefix) ?? text.match(suffix);
      const number = readCount(match?.groups?.number ?? '');
      if (!match || number < 0) return [];
      const before = match.groups?.bound || text.slice(Math.max(0, match.index! - 15), match.index);
      const bound = /(?:至少|不少于|不低于|minimum|at least)\s*$/i.test(before)
        ? 'min'
        : /(?:最多|至多|不超过|maximum|at most|no more than)\s*$/i.test(before) ? 'max' : 'exact';
      return [sourceCandidate({ number, bound }, line)];
    }), (a, b) => a.number === b.number && a.bound === b.bound);
    const rule = expected.unique[0]?.value;
    if (!rule) return [];
    const actual = listCount(lines, type, draft, /核心函数|core functions?/i.test(expected.evidence));
    const comparison = rule.bound === 'min' ? actual.count >= rule.number : rule.bound === 'max' ? actual.count <= rule.number : actual.count === rule.number;
    const conflict = expected.unique.length > 1;
    const label = type[lang];
    const expectedText = expected.unique.map(({ value }) => {
      const bound = value.bound === 'min' ? (zh ? '至少 ' : 'At least ') : value.bound === 'max' ? (zh ? '至多 ' : 'At most ') : '';
      return bound + value.number + (zh ? ' 项' : ' items');
    }).join(zh ? '、' : ', ');
    const actualText = actual.count + (zh ? ' 项' : ' items');
    return [{
      id: 'count-' + type.id, kind: 'count', label,
      expected: expectedText,
      actual: actualText + (actual.evidence ? ' · ' + actual.evidence : ''),
      status: conflict ? 'review' : comparison ? 'pass' : 'fail',
      evidence: expected.evidence,
      feedback: conflict
        ? (zh ? label + '的交付数量存在冲突，且未标明优先级。保留待人工确认。' : label + ' requirements conflict without clear priority. Flag for manual confirmation.')
        : comparison ? '' : (zh ? label + '要求交付 ' + expectedText + '，实际交付 ' + actualText + '。请调整并逐项列出。' : label + ' requires ' + expectedText + '. The draft contains ' + actualText + '. Adjust and list each item.'),
    }];
  });
}

export function checkHardRequirements(task: string, reference: string, draft: string, lang: OutputLang = 'zh'): HardRequirementCheck[] {
  const taskInputs = linesOf(task);
  const referenceInputs = linesOf(reference);
  const taskText = normalize(task);
  const lines = linesOf(draft);
  const planning = eventPlanning.test(taskText);
  const dateRequested = planning || scheduleHeading.test(taskText) || /日期|举办时间|event date|event time/i.test(taskText);
  const budgetRequested = planning || budgetContext.test(taskText);
  const facts = [
    checkDate(dateRequested ? [...taskInputs, ...referenceInputs] : taskInputs, lines, lang),
    checkBudget(budgetRequested ? [...taskInputs, ...referenceInputs] : taskInputs, lines, lang),
  ];
  return [...facts.filter((check): check is HardRequirementCheck => check !== null), ...checkCounts(taskText, taskInputs, referenceInputs, lines, draft, lang)];
}
