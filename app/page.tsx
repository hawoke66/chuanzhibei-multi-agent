'use client';

import { useEffect, useRef, useState } from 'react';
import { extractFileText, FileImportError, isImageFile, REFERENCE_CHAR_LIMIT } from '../lib/import-file';
import { ocrImage } from '../lib/ocr-client';
import { keywordScore } from '../lib/retrieve';
import {
  AGENT_IDS,
  AGENT_LABEL,
  EXAMPLES,
  EXPERT_AGENTS,
  STATUS_LABEL,
  TEXT,
  type AgentId,
  type AgentName,
  type AgentStatus,
  type Lang,
} from './copy';
import type {
  Attachment,
  HistoryItem,
  RunSnapshot,
} from './types';
import { copyText, countCharacters } from './format';
import {
  DEFAULT_PLUGIN_STATE,
  MAX_IMPORTED_PLUGINS,
  loadImportedManifests,
  loadPluginState,
  saveImportedManifests,
  savePluginState,
  validateManifest,
  type BuiltinPluginId,
  type PluginManifest,
  type PluginState,
} from '../lib/plugins';
import { CAMPUS_CASE, TASK_TEMPLATES, type TaskTemplate } from '../lib/task-templates';
import {
  applyRunEvent, createRun, initialAgentStatus, readRunEvents, restoreRun, RUN_STORAGE_KEY, stopRun,
  type RunConfig, type WorkRun,
} from './run-state';
import AgentDag from './components/dag';
import Experts from './components/experts';
import Flow from './components/flow';
import QualityPanel from './components/quality-panel';
import ResultMeta from './components/result-meta';
import RunCompare from './components/run-compare';
import Hero from './components/hero';
import HistoryTimeline from './components/history-timeline';
import PluginCenter from './components/plugin-center';
import Results from './components/results';
import Scenarios from './components/scenarios';
import SiteFooter from './components/site-footer';
import SiteNav from './components/site-nav';
import TaskPanel from './components/task-panel';

const HISTORY_KEY = 'chuanzhibei-history';
const HISTORY_LIMIT = 10;
const MANIFEST_MAX_BYTES = 64 * 1024;
const SECTION_IDS = ['intro', 'dispatch', 'experts', 'quality', 'result', 'epilogue'];

function isHistoryItem(value: unknown): value is HistoryItem {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.task === 'string' &&
    typeof item.final === 'string' &&
    typeof item.score === 'number' &&
    typeof item.revisions === 'number' &&
    typeof item.elapsed === 'number' &&
    typeof item.time === 'string'
  );
}

// 过往任务召回：按关键词重合度找最相似的一条历史任务
function findRelevantHistory(task: string, items: HistoryItem[]): HistoryItem | null {
  let best: HistoryItem | null = null;
  let bestScore = 0;
  for (const item of items) {
    const score = keywordScore(task, item.task);
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return bestScore > 0 ? best : null;
}

interface SpeechRecognitionLikeEvent {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionLikeEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

let attachmentSeq = 0;

function nextAttachmentId(kind: 'img' | 'file'): string {
  attachmentSeq += 1;
  return `${kind}-${attachmentSeq}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function Home() {
  const [lang, setLang] = useState<Lang>('zh');
  const [task, setTask] = useState('');
  const [run, setRun] = useState<WorkRun | null>(null);
  const runRef = useRef<WorkRun | null>(null);
  const [inputError, setInputError] = useState('');
  const loading = run?.status === 'running';
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [selectedHistory, setSelectedHistory] = useState<HistoryItem | null>(null);
  const [copiedFinal, setCopiedFinal] = useState(false);
  const [reference, setReference] = useState('');
  const [importNotice, setImportNotice] = useState('');
  const [selectedExperts, setSelectedExperts] = useState<Record<AgentName, boolean>>({
    research: true,
    writer: true,
    coder: true,
  });
  const [pluginState, setPluginState] = useState<PluginState>(DEFAULT_PLUGIN_STATE);
  const [importedManifests, setImportedManifests] = useState<PluginManifest[]>([]);
  const [pluginImportError, setPluginImportError] = useState('');
  const [pluginsLoaded, setPluginsLoaded] = useState(false);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [parsingCount, setParsingCount] = useState(0);
  const [searchEnabled, setSearchEnabled] = useState(true);
  const [retryingAgent, setRetryingAgent] = useState<AgentName | null>(null);
  const [voiceListening, setVoiceListening] = useState(false);
  const [page, setPage] = useState(1);
  const [lastRun, setLastRun] = useState<RunSnapshot | null>(null);
  const [previousRun, setPreviousRun] = useState<RunSnapshot | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [shareNotice, setShareNotice] = useState('');
  const [shareLink, setShareLink] = useState('');
  const lastRunRef = useRef<RunSnapshot | null>(null);
  const langRef = useRef<Lang>(lang);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const attachmentsRef = useRef<Attachment[]>([]);

  const copyTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeRequest = useRef<{ runId: string; controller: AbortController; startedAt: number; previousElapsed: number } | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('lang');
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 本地语言偏好只能在挂载后读取
      if (saved === 'zh' || saved === 'en') setLang(saved);
    } catch {
      // localStorage unavailable: keep default Chinese.
    }
  }, []);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(HISTORY_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          // eslint-disable-next-line react-hooks/set-state-in-effect -- 本地历史只能在挂载后读取
          setHistory(parsed.filter(isHistoryItem).slice(0, HISTORY_LIMIT));
        }
      }
    } catch {
      // Ignore invalid or unavailable storage.
    } finally {
      setHistoryLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!historyLoaded) return;
    try {
      window.localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
    } catch {
      // History is optional; the app still works when storage is full.
    }
  }, [history, historyLoaded]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 插件状态存在本机，只能在挂载后读取
    setPluginState(loadPluginState());
    setImportedManifests(loadImportedManifests());
    setPluginsLoaded(true);
  }, []);

  useEffect(() => {
    if (pluginsLoaded) savePluginState(pluginState);
  }, [pluginState, pluginsLoaded]);

  useEffect(() => {
    if (pluginsLoaded) saveImportedManifests(importedManifests);
  }, [importedManifests, pluginsLoaded]);

  useEffect(() => {
    const scope = window as unknown as {
      SpeechRecognition?: unknown;
      webkitSpeechRecognition?: unknown;
    };
    const supported = Boolean(scope.SpeechRecognition ?? scope.webkitSpeechRecognition);
    const frame = requestAnimationFrame(() => setVoiceSupported(supported));
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    attachmentsRef.current = attachments;
  }, [attachments]);

  useEffect(() => {
    langRef.current = lang;
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  }, [lang]);

  /* 打开页面时：恢复上次两次运行的结果（供对比），并读分享链接里的任务文本 */
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      try {
        const raw = window.localStorage.getItem('cz-last-run');
        if (raw) {
          const parsed = JSON.parse(raw) as RunSnapshot;
          setLastRun(parsed);
          lastRunRef.current = parsed;
        }
        const rawPrevious = window.localStorage.getItem('cz-prev-run');
        if (rawPrevious) setPreviousRun(JSON.parse(rawPrevious) as RunSnapshot);
      } catch {
        // 本地状态坏了就当没有
      }
      try {
        const saved = restoreRun(window.localStorage.getItem(RUN_STORAGE_KEY));
        if (saved && !runRef.current) {
          runRef.current = saved;
          setRun(saved);
          setTask(saved.task);
          setReference(saved.reference);
          setSelectedExperts({
            research: saved.experts.includes('research'),
            writer: saved.experts.includes('writer'),
            coder: saved.experts.includes('coder'),
          });
          setSearchEnabled(saved.search);
        }
      } catch {
        // The browser may disable local storage.
      }
      const params = new URLSearchParams(window.location.search);
      const shared = params.get('task');
      if (shared) {
        setTask(shared);
        setReference('');
        if (params.get('ref') === '1') {
          setImportNotice(TEXT[langRef.current].shareRefNote ?? TEXT.zh.shareRefNote);
        }
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      activeRequest.current?.controller.abort();
    };
  }, []);

  function toggleLang() {
    const next: Lang = lang === 'zh' ? 'en' : 'zh';
    setLang(next);
    try {
      window.localStorage.setItem('lang', next);
    } catch {
      // ignore storage errors
    }
  }

  const t = (key: string) => TEXT[lang][key] ?? TEXT.zh[key] ?? key;
  const agentLabel = (id: AgentId) => AGENT_LABEL[lang][id] ?? AGENT_LABEL.zh[id] ?? id;
  const statusLabel = (status: AgentStatus) => STATUS_LABEL[lang][status] ?? STATUS_LABEL.zh[status] ?? status;

  /** 平滑滚到某一章（Magic UI 版不再有翻页系统，正常滚动） */
  function goToSection(next: number) {
    const index = Math.min(6, Math.max(1, next));
    setPage(index);
    const target = document.getElementById(SECTION_IDS[index - 1]);
    if (!target) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  }

  // 滚动反推当前章节：以视口 42% 处为基准，最后一节到底时强制算尾声
  useEffect(() => {
    const sections = SECTION_IDS.map((id) => document.getElementById(id));
    let frame = 0;
    const update = () => {
      frame = 0;
      const viewportHeight = window.innerHeight;
      const probe = viewportHeight * 0.42;
      const scrollY = window.scrollY;
      const tops = sections.map((section) => section?.getBoundingClientRect().top);
      const atBottom = viewportHeight + scrollY >= document.documentElement.scrollHeight - 4;
      const introProgress = Math.min(1, Math.max(0, scrollY / Math.min(viewportHeight * 0.54, 540)));
      sections[0]?.style.setProperty('--intro-progress', introProgress.toFixed(3));
      let current = 1;
      tops.forEach((top, index) => {
        if (top === undefined) return;
        if (top <= probe) current = index + 1;
        if (index > 0) {
          const progress = Math.min(1, Math.max(0, (viewportHeight * 0.89 - top) / (viewportHeight * 0.63)));
          sections[index]?.style.setProperty('--chapter-entry', progress.toFixed(3));
        }
      });
      if (atBottom) current = SECTION_IDS.length;
      setPage((prev) => (prev === current ? prev : current));
    };
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(update);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    update();
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      window.cancelAnimationFrame(frame);
    };
  }, []);

  /** 分享：只把任务文本编码进 URL；带参考资料时多一个 ref=1 标记，打开后提示重传。 */
  async function handleShare() {
    const shareTask = selectedHistory?.task ?? run?.task ?? task;
    const hasReference = selectedHistory ? false : run
      ? Boolean(run.reference) : reference.trim().length > 0 || attachments.length > 0;
    const base = window.location.origin + window.location.pathname;
    const url = base + '?task=' + encodeURIComponent(shareTask.trim()) + (hasReference ? '&ref=1' : '');
    setShareLink('');
    setShareNotice('');
    const ok = await copyText(url);
    setShareNotice(ok ? t('shareCopied') : t('shareFailed'));
    if (!ok) setShareLink(url);
  }

  function commitRun(next: WorkRun) {
    runRef.current = next;
    setRun(next);
    try {
      window.localStorage.setItem(RUN_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Keep the current session usable when storage is unavailable.
    }
  }

  function recordCompletedRun(next: WorkRun) {
    const quality = next.quality;
    if (!quality) return;
    const lastQc = quality.qcHistory.at(-1);
    const snapshot: RunSnapshot = {
      task: next.task,
      final: quality.final,
      score: lastQc?.score ?? null,
      revisions: quality.revisions,
      elapsed: next.elapsedMs / 1000,
      time: new Date().toISOString(),
      breakdown: lastQc?.breakdown,
    };
    const previous = lastRunRef.current;
    lastRunRef.current = snapshot;
    setLastRun(snapshot);
    setPreviousRun(previous);
    try {
      window.localStorage.setItem('cz-last-run', JSON.stringify(snapshot));
      if (previous) window.localStorage.setItem('cz-prev-run', JSON.stringify(previous));
    } catch {
      // Comparison remains available this session.
    }
    const record: HistoryItem = {
      task: next.task,
      final: quality.final,
      score: lastQc?.score ?? 0,
      revisions: quality.revisions,
      elapsed: next.elapsedMs / 1000,
      time: snapshot.time,
      finalVerdict: quality.finalVerdict,
    };
    setHistory((items) => [record, ...items].slice(0, HISTORY_LIMIT));
  }

  /** 上传文件：图片走 OCR，PDF / Word / 文本走本地解析；解析结果进参考资料，可删除。 */
  async function handleAddFiles(files: File[]) {
    setImportNotice('');
    setParsingCount((count) => count + files.length);
    for (const file of files) {
      try {
        if (isImageFile(file)) {
          const outcome = await ocrImage(file, lang);
          if (!outcome.text.trim()) {
            setImportNotice(t(outcome.error ? 'ocrFailed' : 'uploadNoText'));
            continue;
          }
          const thumb = await readThumb(file);
          const attachment: Attachment = {
            id: nextAttachmentId('img'),
            name: file.name,
            chars: Array.from(outcome.text.replace(/\s+/g, '')).length,
            text: outcome.text,
            kind: 'image',
            thumb,
          };
          setAttachments((prev) => [...prev, attachment]);
          setImportNotice(
            t('ocrExtracted').replace('{n}', String(attachment.chars)),
          );
          continue;
        }
        const text = (await extractFileText(file)).trim();
        if (!text) {
          setImportNotice(t('uploadNoText'));
          continue;
        }
        const attachment: Attachment = {
          id: nextAttachmentId('file'),
          name: file.name,
          chars: Array.from(text.replace(/\s+/g, '')).length,
          text,
          kind: 'file',
        };
        setAttachments((prev) => [...prev, attachment]);
      } catch (error) {
        const kind = error instanceof FileImportError ? error.kind : 'parse-failed';
        const key =
          kind === 'unsupported'
            ? 'uploadUnsupported'
            : kind === 'too-large'
              ? 'uploadTooLarge'
              : kind === 'no-text'
                ? 'uploadNoText'
                : 'uploadParseFailed';
        setImportNotice(t(key));
      }
    }
    setParsingCount((count) => Math.max(0, count - files.length));
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function removeAttachment(id: string) {
    setAttachments((prev) => prev.filter((item) => item.id !== id));
  }

  function readThumb(file: File): Promise<string> {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });
  }

  /** 语音输入：Web Speech API，浏览器不支持时按钮不出现。 */
  function toggleVoice() {
    if (voiceListening) {
      recognitionRef.current?.stop();
      setVoiceListening(false);
      return;
    }
    const scope = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
    if (!Ctor) return;
    const recognition = new Ctor();
    recognition.lang = lang === 'en' ? 'en-US' : 'zh-CN';
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.onresult = (event: SpeechRecognitionLikeEvent) => {
      const transcript = Array.from(event.results)
        .map((item) => item[0]?.transcript ?? '')
        .join('')
        .trim();
      if (transcript) setTask((prev) => (prev ? `${prev} ${transcript}` : transcript));
    };
    recognition.onerror = () => {
      setImportNotice(t('voiceError'));
      setVoiceListening(false);
    };
    recognition.onend = () => setVoiceListening(false);
    recognitionRef.current = recognition;
    recognition.start();
    setVoiceListening(true);
  }

  async function handleImportManifest(file: File) {
    setPluginImportError('');
    if (file.size > MANIFEST_MAX_BYTES) {
      setPluginImportError(t('pluginImportInvalid'));
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      setPluginImportError(t('pluginImportInvalidJson'));
      return;
    }
    const manifest = validateManifest(parsed);
    if (!manifest) {
      setPluginImportError(t('pluginImportInvalid'));
      return;
    }
    if (importedManifests.some((item) => item.id === manifest.id)) {
      setPluginImportError(t('pluginImportDuplicate'));
      return;
    }
    if (importedManifests.length >= MAX_IMPORTED_PLUGINS) {
      setPluginImportError(t('pluginImportTooMany'));
      return;
    }
    setImportedManifests((prev) => [...prev, manifest]);
  }

  function cancelRun() {
    const request = activeRequest.current;
    const current = runRef.current;
    if (!current || !request || current.runId !== request.runId || current.status !== 'running') return;
    activeRequest.current = null;
    commitRun(stopRun(current, 'cancelled', request.previousElapsed + Date.now() - request.startedAt));
    setRetryingAgent(null);
    request.controller.abort();
  }

  async function startRequest(next: WorkRun, payload: Record<string, unknown>, retryAgent?: AgentName) {
    if (activeRequest.current && runRef.current?.status === 'running') return;
    const request = {
      runId: next.runId,
      controller: new AbortController(),
      startedAt: Date.now(),
      previousElapsed: next.elapsedMs,
    };
    activeRequest.current = request;
    commitRun(next);
    setSelectedHistory(null);
    setInputError('');
    setShareNotice('');
    setShareLink('');
    setCopiedFinal(false);
    setRetryingAgent(retryAgent ?? null);

    const elapsedMs = () => request.previousElapsed + Date.now() - request.startedAt;
    const currentRun = () => {
      const current = runRef.current;
      return activeRequest.current === request && current?.runId === request.runId && current.status === 'running'
        ? current : null;
    };
    const interrupt = (message: string) => {
      const current = currentRun();
      if (!current) return;
      commitRun(stopRun(current, 'interrupted', elapsedMs(), message));
      console.warn('[run]', { runId: request.runId, status: 'interrupted', lastCompleted: current.lastCompleted, hasDraft: Boolean(current.draft) });
    };

    try {
      const response = await fetch('/api/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, runId: next.runId, task: next.task, reference: next.reference, experts: next.experts, lang: next.lang, search: next.search }),
        signal: request.controller.signal,
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(typeof data.error === 'string' ? data.error : t('errorTitle'));
      }
      await readRunEvents(response, (event) => {
        const current = currentRun();
        if (!current || event.runId !== request.runId) return;
        if (event.type === 'error') {
          interrupt(typeof event.error === 'string' ? event.error : t('errorTitle'));
          return;
        }
        const updated = applyRunEvent(current, event);
        if (updated === current) return;
        const timed = { ...updated, elapsedMs: elapsedMs() };
        commitRun(timed);
        if (timed.status === 'completed') recordCompletedRun(timed);
      });
      interrupt(t('runEndedBeforeDone'));
    } catch (error) {
      interrupt(error instanceof Error && error.name !== 'SyntaxError' ? error.message : t('runEndedBeforeDone'));
    } finally {
      if (activeRequest.current === request) {
        activeRequest.current = null;
        setRetryingAgent(null);
      }
    }
  }

  function executeTask(taskToRun: string) {
    if (activeRequest.current && runRef.current?.status === 'running') return;
    const cleanTask = taskToRun.trim();
    if (!cleanTask) {
      setInputError(t('enterTaskFirst'));
      return;
    }
    const experts = EXPERT_AGENTS.filter((agent) => selectedExperts[agent]);
    if (experts.length === 0) {
      setInputError(t('selectExpert'));
      return;
    }
    const runReference = [reference, ...attachmentsRef.current.map((item) => item.text)]
      .filter((item) => item.trim().length > 0)
      .join('\n\n')
      .trim();
    if (Array.from(runReference).length > REFERENCE_CHAR_LIMIT) {
      setInputError(t('importTooLong'));
      return;
    }
    // Fresh source material is authoritative. Recall applies when no material was supplied.
    const historyRef = runReference ? '' : findRelevantHistory(cleanTask, history)?.final.slice(0, 2000) ?? '';
    beginRun({ task: cleanTask, reference: runReference, experts, lang, search: searchEnabled, historyRef });
  }

  function beginRun(config: RunConfig) {
    if (activeRequest.current && runRef.current?.status === 'running') return;
    void startRequest(createRun(crypto.randomUUID(), config), { mode: 'run', historyRef: config.historyRef });
    goToSection(2);
  }

  function retryRun() {
    const current = runRef.current;
    if (!current || current.status === 'running' || current.status === 'completed' || (current.draft && current.draftMatchesResults)) return;
    const { task, reference, experts, lang, search, historyRef } = current;
    beginRun({ task, reference, experts, lang, search, historyRef });
  }

  function resumeQuality() {
    const current = runRef.current;
    if (!current?.draft || !current.draftMatchesResults || (current.status !== 'interrupted' && current.status !== 'cancelled')) return;
    const { results, draft, revised, qcHistory, revisions, usage } = current;
    const next: WorkRun = { ...current, runId: crypto.randomUUID(), status: 'running', error: '' };
    void startRequest(next, {
      mode: 'resume-quality', previousRunId: current.runId,
      plan: { plan: current.plan, subtasks: current.subtasks },
      results, draft, revised, qcHistory, revisions, usage,
    });
    goToSection(4);
  }

  /** 单专家重试使用原提交的材料，并重新汇总质检。 */
  function retryExpert(agent: AgentName) {
    const current = runRef.current;
    if (!current || current.status === 'running' || (current.retryCounts[agent] ?? 0) >= 2 ||
        current.subtasks.some((subtask) => !current.results.some((result) => result.subtaskId === subtask.id))) return;
    const failed = current.results.find((item) => item.agent === agent && item.status === 'failed');
    if (!failed) return;
    const subtask = current.subtasks.find((item) => item.id === failed.subtaskId) ?? {
      id: failed.subtaskId, agent, goal: failed.goal, deliverable: failed.goal,
    };
    const next: WorkRun = {
      ...current, runId: crypto.randomUUID(), status: 'running', error: '',
      retryCounts: { ...current.retryCounts, [agent]: (current.retryCounts[agent] ?? 0) + 1 },
      agentStatus: {
        ...current.agentStatus,
        summarizer: { status: 'waiting', detail: '' },
        qc: { status: 'waiting', detail: '' },
        reviser: { status: 'waiting', detail: '' },
      },
      quality: null,
    };
    void startRequest(next, {
      mode: 'resume', previousRunId: current.runId,
      plan: { plan: current.plan, subtasks: current.subtasks },
      retryAgent: agent, retrySubtask: subtask, results: current.results, usage: current.usage,
    }, agent);
  }

  function useTemplate(template: TaskTemplate) {
    if (loading) return;
    const nextTask = template.task[lang];
    setTask(nextTask);
    setSelectedHistory(null);
    executeTask(nextTask);
  }

  function loadCampus() {
    if (loading || parsingCount) return;
    setTask(CAMPUS_CASE.task[lang]);
    setReference(CAMPUS_CASE.reference[lang]);
    setAttachments([]);
    attachmentsRef.current = [];
    setImportNotice(t('campusCaseLoaded'));
    setInputError('');
    document.querySelector<HTMLTextAreaElement>('#intro textarea')?.focus({ preventScroll: true });
    document.getElementById('task-workspace')?.scrollIntoView({
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'start',
    });
  }

  function selectHistory(item: HistoryItem) {
    setSelectedHistory(item);
    setTask(item.task);
    setInputError('');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.setTimeout(() => {
      document.getElementById('result')?.scrollIntoView({
        behavior: reduced ? 'auto' : 'smooth',
        block: 'start',
      });
    }, 50);
  }

  function deleteHistory(index: number) {
    const removed = history[index];
    setHistory((prev) => prev.filter((_, i) => i !== index));
    if (selectedHistory === removed) setSelectedHistory(null);
  }

  function clearHistory() {
    setHistory([]);
    setSelectedHistory(null);
  }

  async function handleCopyFinal() {
    const text = shownFinal;
    if (!text) return;
    if (await copyText(text)) {
      setCopiedFinal(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedFinal(false), 1800);
    }
  }

  function handleExport() {
    if (!pluginState['markdown-export']) return;
    if (!shownFinal) return;
    const exportTask = selectedHistory ? selectedHistory.task : resultTask;
    const exportFinal = shownFinal;
    const exportElapsed = selectedHistory ? selectedHistory.elapsed : elapsed ?? 0;
    const exportRevisions = selectedHistory ? selectedHistory.revisions : run?.revisions ?? 0;
    const qcLines = selectedHistory
      ? [`- ${t('metricScore')}: ${selectedHistory.score} / 100 (${(selectedHistory.finalVerdict ? selectedHistory.finalVerdict === 'pass' : selectedHistory.score >= 80) ? t('pass') : t('fail')})`]
      : (run?.qcHistory ?? []).map(
          (q, i) =>
            `- ${t('qcRound')} ${i + 1} ${t('qcRoundSuffix')}：${q.score} ${t('scoreSuffix')}，${q.verdict === 'pass' ? t('pass') : t('fail')}`,
        );
    const markdown = [
      `# ${t('resultTitle')}`,
      '',
      `## ${t('resultTaskLabel')}`,
      exportTask,
      '',
      `## ${t('resultTitle')}`,
      ...(resultStatus ? [t(resultStatus === 'manual-review' ? 'resultManualReview' : 'resultDraftPending'), ''] : []),
      exportFinal,
      '',
      `## ${t('qcHistory')}`,
      ...qcLines,
      '',
      `## ${t('revisions')}`,
      String(exportRevisions),
      '',
      `## ${t('metricElapsed')}`,
      `${exportElapsed.toFixed(1)} ${t('secondsUnit')}`,
      '',
    ].join('\n');

    const now = new Date();
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `多智能体协作台-${date}.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  const plan = run?.plan ?? '';
  const subtasks = run?.subtasks ?? [];
  const results = run?.results ?? [];
  const quality = run?.quality;
  const agentStatus = run?.agentStatus ?? initialAgentStatus();
  const tools = run?.tools ?? [];
  const sources = run?.sources ?? [];
  const sourcesState = run?.sourcesState ?? { enabled: searchEnabled, configured: true };
  const elapsed = run ? Math.round(run.elapsedMs / 100) / 10 : null;
  const resultTask = run?.task ?? '';
  const stopped = run?.status === 'interrupted' || run?.status === 'cancelled';
  const statusKey = run ? {
    running: 'runRunning', completed: 'runCompleted', interrupted: 'runInterrupted', cancelled: 'runCancelled',
  }[run.status] : null;
  const runStatusLabel = statusKey ? t(statusKey) : undefined;
  const lastCompletedLabel = stopped && run
    ? run.lastCompleted ? t('lastCompleted').replace('{step}', agentLabel(run.lastCompleted)) : t('runStoppedStep')
    : undefined;
  const canResumeQuality = Boolean(stopped && run?.draft && run.draftMatchesResults);
  const canRetryRun = Boolean(stopped && (!run?.draft || !run.draftMatchesResults));
  const canRetryExpert = Boolean(run && !loading && run.subtasks.every((subtask) =>
    run.results.some((result) => result.subtaskId === subtask.id)));
  const activeAgentCount = AGENT_IDS.filter((id) => agentStatus[id].status !== 'inactive').length;
  const doneAgentCount = AGENT_IDS.filter((id) => agentStatus[id].status === 'done').length;
  const overallPercent = activeAgentCount > 0 ? Math.round((doneAgentCount / activeAgentCount) * 100) : 0;
  const lastQc = run && run.draftMatchesResults && run.qcHistory.length > run.revisions ? run.qcHistory.at(-1) : undefined;
  const researchWriterChars = results
    .filter((r) => r.status === 'done' && (r.agent === 'research' || r.agent === 'writer'))
    .reduce((sum, r) => sum + countCharacters(r.output), 0);

  const shownFinal = selectedHistory ? selectedHistory.final : quality?.final || run?.revised || run?.draft || '';
  const shownScore = selectedHistory ? selectedHistory.score : lastQc?.score ?? null;
  const shownScorePass = selectedHistory ? (selectedHistory.finalVerdict ? selectedHistory.finalVerdict === 'pass' : selectedHistory.score >= 80) : lastQc?.verdict === 'pass';
  const shownElapsed = selectedHistory ? selectedHistory.elapsed : elapsed;
  const shownFinalChars = shownFinal ? countCharacters(shownFinal) : 0;
  const shownRevisions = selectedHistory ? selectedHistory.revisions : run?.revisions ?? 0;
  const finalFailed = (selectedHistory ? selectedHistory.finalVerdict : quality?.finalVerdict) === 'fail';
  const resultStatus = finalFailed ? 'manual-review' : !selectedHistory && !quality && shownFinal ? 'pending-qa' : undefined;
  const hasResult = Boolean(shownFinal);
  const attentionPage = selectedHistory ? undefined
    : (run?.status === 'completed' || stopped) && shownFinal ? 5
      : loading && run?.qcHistory.at(-1)?.checks?.some((check) => check.status !== 'pass') ? 4 : undefined;

  const pageLabels = [
    t('pageLabel1'),
    t('pageLabel2'),
    t('pageLabel3'),
    t('pageLabel4'),
    t('pageLabel5'),
    t('pageLabel6'),
  ];
  const pageBody = 'w-full';

  const pages = [
    <div key="page-1" className={pageBody}>
      <div className="launch-hero-frame">
        <Hero t={t} onLoadCampus={loadCampus} campusDisabled={loading || parsingCount > 0} />
      </div>
      <div data-stagger id="task-workspace" className="scroll-mt-20">
        <TaskPanel
        t={t}
        lang={lang}
        examples={EXAMPLES[lang]}
        templates={TASK_TEMPLATES}
        templatesEnabled={pluginState['task-templates']}
        task={task}
        onTaskChange={(value) => { setTask(value); setInputError(''); }}
        reference={reference}
        onReferenceChange={(value) => {
          setReference(value);
          setImportNotice('');
        }}
        attachments={attachments}
        onAddFiles={(files) => void handleAddFiles(files)}
        onRemoveAttachment={removeAttachment}
        parsingCount={parsingCount}
        notice={importNotice}
        fileInputRef={fileInputRef}
        searchEnabled={searchEnabled}
        onToggleSearch={setSearchEnabled}
        voiceSupported={voiceSupported}
        voiceListening={voiceListening}
        onToggleVoice={toggleVoice}
        selectedExperts={selectedExperts}
        onToggleExpert={(agent, next) => setSelectedExperts((prev) => ({ ...prev, [agent]: next }))}
        loading={loading}
        onSubmit={() => void executeTask(task)}
        onCancel={cancelRun}
        cancelled={run?.status === 'cancelled'}
        error={inputError || run?.error || ''}
        retryable={canRetryRun}
        onRetry={retryRun}
        runStatusLabel={runStatusLabel}
        lastCompletedLabel={lastCompletedLabel}
        onResumeQuality={canResumeQuality ? resumeQuality : undefined}
        onUseTemplate={useTemplate}
        agentLabel={agentLabel}
        />
      </div>
      <div data-stagger>
        <Scenarios t={t} compact />
      </div>
    </div>,

    <div key="page-2" className={pageBody}>
      <div data-stagger>
        <PageHead title={t('pageTitle2')} hint={t('pageHint2')} status={runStatusLabel} />
      </div>
      <div className="launch-reading-panel">
        <Flow
        t={t}
        agentLabel={agentLabel}
        statusLabel={statusLabel}
        agentStatus={agentStatus}
        plan={plan}
        subtasks={subtasks}
        tools={tools}
          loading={loading}
        />
      </div>
    </div>,

    <div key="page-3" className={pageBody}>
      <div data-stagger>
        <PageHead title={t('pageTitle3')} hint={t('pageHint3')} status={runStatusLabel} />
      </div>
      <div className="launch-star-panel">
        <AgentDag t={t} agentLabel={agentLabel} statusLabel={statusLabel} agentStatus={agentStatus} />
      </div>
      <div data-stagger>
        <Experts
        t={t}
        agentLabel={agentLabel}
        statusLabel={statusLabel}
        agentStatus={agentStatus}
        doneCount={doneAgentCount}
        activeCount={activeAgentCount}
        overallPercent={overallPercent}
        onRetryExpert={canRetryExpert ? retryExpert : undefined}
        retryCounts={run?.retryCounts}
          retryingAgent={retryingAgent}
        />
      </div>
    </div>,

    <div key="page-4" className={pageBody}>
      <div data-stagger>
        <PageHead title={t('pageTitle4')} hint={t('pageHint4')} status={selectedHistory ? undefined : runStatusLabel} />
      </div>
      <div className="launch-reading-panel">
        <QualityPanel
        t={t}
        hasResult={hasResult}
        loading={loading}
        isHistoryView={Boolean(selectedHistory)}
        score={shownScore}
        scorePass={shownScorePass}
        qcHistory={selectedHistory ? [] : (run?.qcHistory ?? [])}
        revisions={shownRevisions}
        finalFailed={finalFailed}
        draft={selectedHistory ? '' : run?.draft ?? ''}
        revised={selectedHistory ? '' : run?.revised ?? ''}
        />
      </div>
    </div>,

    <div key="page-5" className={pageBody}>
      <div data-stagger>
        <PageHead title={t('pageTitle5')} hint={t('pageHint5')} status={selectedHistory ? undefined : runStatusLabel} />
      </div>
      <div className="launch-reading-panel min-h-0 flex-1">
        {selectedHistory && run && (
          <button type="button" className="btn-ghost mb-3" onClick={() => setSelectedHistory(null)}>
            {lang === 'zh' ? '返回当前运行' : 'Back to current run'}
          </button>
        )}
        <Results
        t={t}
        hasResult={hasResult}
        loading={loading}
        isHistoryView={Boolean(selectedHistory)}
        task={selectedHistory ? selectedHistory.task : resultTask}
        final={shownFinal}
        copiedFinal={copiedFinal}
        onCopy={() => void handleCopyFinal()}
        onExport={handleExport}
        exportEnabled={pluginState['markdown-export']}
        onShare={() => void handleShare()}
        shareNotice={shareNotice}
        shareLink={shareLink}
        results={selectedHistory ? [] : results}
        agentLabel={agentLabel}
        statusLabel={statusLabel}
        onStart={() => goToSection(1)}
        compareOpen={compareOpen}
        onToggleCompare={() => setCompareOpen((value) => !value)}
        resultStatus={resultStatus}
        interruptionLabel={!selectedHistory && stopped ? [runStatusLabel, lastCompletedLabel].filter(Boolean).join(' · ') : undefined}
        onRetryRun={!selectedHistory && canRetryRun ? retryRun : undefined}
        onResumeQuality={!selectedHistory && canResumeQuality ? resumeQuality : undefined}
      />

      {compareOpen && <RunCompare t={t} previous={previousRun} current={lastRun} />}
      </div>
    </div>,

    <div key="page-6" className={pageBody}>
      <div data-stagger>
        <PageHead title={t('pageTitle6')} hint={t('pageHint6')} />
      </div>
      <div data-stagger className={hasResult ? undefined : 'hidden'}>
        <ResultMeta
          t={t}
          isHistoryView={Boolean(selectedHistory)}
          elapsed={shownElapsed}
          characters={shownFinalChars}
          researchWriterChars={researchWriterChars}
          revisions={shownRevisions}
          usage={selectedHistory ? undefined : quality?.usage}
          sources={sources}
          sourcesState={sourcesState}
        />
      </div>
      <div className="launch-reading-panel mt-6 min-h-0 flex-1">
        <HistoryTimeline
          t={t}
          lang={lang}
          history={history}
          onSelect={selectHistory}
          onDelete={deleteHistory}
          onClear={clearHistory}
        />

        <div>
        <PluginCenter
          t={t}
          lang={lang}
          state={pluginState}
          onToggle={(id: BuiltinPluginId, next: boolean) =>
            setPluginState((prev) => ({ ...prev, [id]: next }))
          }
          imported={importedManifests}
          importError={pluginImportError}
          onImport={(file) => void handleImportManifest(file)}
          onRemoveImported={(id) =>
            setImportedManifests((prev) => prev.filter((item) => item.id !== id))
          }
        />
        </div>

        <SiteFooter t={t} labels={pageLabels} onNavigate={goToSection} />
      </div>
    </div>,
  ];

  return (
    <>
      <SiteNav
        t={t}
        langLabel={t('langToggle')}
        onToggleLang={toggleLang}
        page={page}
        attentionPage={attentionPage}
        onNavigate={goToSection}
        labels={pageLabels}
      />
      <main id="main" className="launch-site relative z-10">
        {pages.map((node, index) => (
          <section
            key={index}
            id={SECTION_IDS[index]}
            aria-label={pageLabels[index]}
            className={`launch-section relative w-full ${index === 0 ? 'launch-intro' : ''}`}
          >
            <div className="mx-auto w-full max-w-6xl">{node}</div>
          </section>
        ))}
      </main>
    </>
  );
}

function PageHead({ title, hint, status }: { title: string; hint: string; status?: string }) {
  return (
    <div className="launch-chapter-head">
      <div className="flex flex-wrap items-center gap-3 sm:gap-5">
        <h2 className="text-ink">{title}</h2>
        {status && <p className="launch-run-status">{status}</p>}
      </div>
      <p className="mt-2 max-w-2xl text-pretty text-ink-2">{hint}</p>
    </div>
  );
}
