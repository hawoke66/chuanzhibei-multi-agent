import { checkHardRequirements } from './requirements';
import type { OutputLang } from './language';

export function codeGuidance(task: string, lang: OutputLang): string[] {
  const requirement = checkHardRequirements(task, '', '', lang)
    .find(check => check.id === 'count-functions');
  if (!requirement) return [];
  return [
    `本任务的函数数量要求为 ${requirement.expected}，以任务原文为准。`,
    '将实际核心函数的完整定义放在独立的 Markdown 章节「核心函数」（英文为 Core functions）内，使用带语言名的代码围栏。章节标题使用 ##，函数说明用 ###，保持定义在此章节内。',
    '区分核心函数与入口、测试和辅助函数，后三者放在其他章节。不得只列函数名、签名、伪代码或用 pass、省略号代替实现。',
    '提交前自查实际定义的独立核心函数数量、参数、返回值和调用关系。去掉重复实现，数量不足时补全。只输出一份自查后的完整成果。',
    '结构示例为 ## 核心函数 → ### 添加任务 → 完整代码 → ### 列出任务 → 完整代码，然后再给 ## 入口文件。按本次任务要求调整名称与数量。',
  ];
}
