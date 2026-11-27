import type { Lang } from '../app/copy';

/* ============================================================
   任务模板插件的内置内容
   只做「填进输入框 + 派发」，不新增任何后端能力。
   ============================================================ */

export interface TaskTemplate {
  id: string;
  label: Record<Lang, string>;
  task: Record<Lang, string>;
}

export const CAMPUS_CASE = {
  id: 'campus-event',
  label: { zh: '校园咖啡快闪店', en: 'Campus coffee pop-up' },
  task: {
    zh: '为校园咖啡快闪店制定可执行的筹备方案。以更新版通知为准，交付活动排期、预算明细、三条宣传选题和五个标题。预算明细请逐项列金额，选题和标题请分别编号。',
    en: 'Plan a campus coffee pop-up using the updated event notice. Deliver an event schedule, an itemized budget, three publicity ideas, and five headlines. List each cost and number the ideas and headlines separately.',
  },
  reference: {
    zh: [
      '【演示资料 1 · 旧版活动通知】\n校园咖啡快闪店原定周五举办。',
      '【演示资料 2 · 更新版活动通知】\n活动改到周六举办，以本更新版为准。',
      '【演示资料 3 · 预算表】\n预算上限 500 元。海报 80 元，物料 260 元，摊位 140 元。',
    ].join('\n\n'),
    en: [
      '[Demo material 1 · Original event notice]\nThe campus coffee pop-up was originally scheduled for Friday.',
      '[Demo material 2 · Updated event notice]\nThe event has moved to Saturday. This update supersedes the original notice.',
      '[Demo material 3 · Budget sheet]\nBudget cap: CNY 500. Posters: CNY 80, supplies: CNY 260, stall: CNY 140.',
    ].join('\n\n'),
  },
} satisfies TaskTemplate & { reference: Record<Lang, string> };

export const TASK_TEMPLATES: TaskTemplate[] = [
  {
    id: 'xiaohongshu',
    label: { zh: '小红书营销方案', en: 'Xiaohongshu plan' },
    task: {
      zh: '为校园咖啡快闪店写一份小红书营销方案：目标人群、三条内容选题、发布节奏和五条标题',
      en: 'Write a Xiaohongshu marketing plan for a campus coffee pop up: audience, three content ideas, posting rhythm and five headlines',
    },
  },
  {
    id: 'social-copy',
    label: { zh: '社媒文案', en: 'Social copy' },
    task: {
      zh: '为一场面向大学生的编程入门公开课写三条社媒文案，分别用于班级群、朋友圈和小红书',
      en: 'Write three social posts for an introductory programming lecture aimed at university students, one each for a class group, a personal feed and Xiaohongshu',
    },
  },
  {
    id: 'code-scaffold',
    label: { zh: '代码脚手架', en: 'Code scaffold' },
    task: {
      zh: '用 Python 写一个命令行待办工具的项目脚手架：目录结构、依赖、入口文件和两个核心函数',
      en: 'Write the project scaffold for a command line to do tool in Python: directory layout, dependencies, entry point and two core functions',
    },
  },
];
