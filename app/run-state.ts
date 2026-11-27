import type { AgentId, AgentName, AgentStatus, Lang } from './copy';
import type { ExpertResult, QcResult, QualityOutcome, SourcesState, Subtask, ToolTrace, WebSource } from './types';

export const RUN_STORAGE_KEY = 'cz-active-run-v1';

export type RunStatus = 'running' | 'completed' | 'interrupted' | 'cancelled';

type AgentStates = Record<AgentId, { status: AgentStatus; detail: string }>;

export interface RunConfig {
  task: string;
  reference: string;
  experts: AgentName[];
  lang: Lang;
  search: boolean;
  historyRef: string;
}

export interface WorkRun extends RunConfig {
  version: 1;
  runId: string;
  status: RunStatus;
  elapsedMs: number;
  lastCompleted: AgentId | null;
  agentStatus: AgentStates;
  plan: string;
  subtasks: Subtask[];
  results: ExpertResult[];
  draft: string;
  draftMatchesResults: boolean;
  revised: string;
  qcHistory: QcResult[];
  revisions: number;
  usage?: QualityOutcome['usage'];
  quality: QualityOutcome | null;
  sources: WebSource[];
  sourcesState: SourcesState;
  tools: ToolTrace[];
  retryCounts: Record<string, number>;
  error: string;
}

export function initialAgentStatus(): AgentStates {
  const waiting = { status: 'waiting', detail: '' } as const;
  return {
    dispatcher: waiting,
    research: waiting,
    writer: waiting,
    coder: waiting,
    summarizer: waiting,
    qc: waiting,
    reviser: waiting,
  };
}

export function createRun(runId: string, config: RunConfig): WorkRun {
  return {
    ...config,
    version: 1,
    runId,
    status: 'running',
    elapsedMs: 0,
    lastCompleted: null,
    agentStatus: initialAgentStatus(),
    plan: '',
    subtasks: [],
    results: [],
    draft: '',
    draftMatchesResults: true,
    revised: '',
    qcHistory: [],
    revisions: 0,
    quality: null,
    sources: [],
    sourcesState: { enabled: config.search, configured: true },
    tools: [],
    retryCounts: {},
    error: '',
  };
}

export function stopRun(
  run: WorkRun, status: 'interrupted' | 'cancelled', elapsedMs: number, error = '',
): WorkRun {
  if (run.status !== 'running') return run;
  const agentStatus = { ...run.agentStatus };
  for (const agent of Object.keys(agentStatus) as AgentId[]) {
    if (agentStatus[agent].status === 'running') agentStatus[agent] = { status, detail: '' };
  }
  return { ...run, status, elapsedMs, error, agentStatus };
}

export function restoreRun(raw: string | null): WorkRun | null {
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw) as WorkRun | null;
    if (!saved || saved.version !== 1 || typeof saved.runId !== 'string' ||
        typeof saved.task !== 'string' || typeof saved.reference !== 'string' ||
        !Array.isArray(saved.experts) || !Array.isArray(saved.results) ||
        typeof saved.draft !== 'string' || !Array.isArray(saved.qcHistory) ||
        typeof saved.revisions !== 'number' || !saved.agentStatus ||
        !['running', 'completed', 'interrupted', 'cancelled'].includes(saved.status)) return null;
    return stopRun({ ...saved, draftMatchesResults: saved.draftMatchesResults !== false }, 'interrupted', saved.elapsedMs);
  } catch {
    return null;
  }
}

export interface RunEvent extends Record<string, unknown> {
  runId: string;
  type: string;
}

export function applyRunEvent(run: WorkRun, event: RunEvent): WorkRun {
  if (event.runId !== run.runId || run.status !== 'running') return run;
  switch (event.type) {
    case 'stage': {
      const agent = event.agent as AgentId;
      if (!Object.hasOwn(run.agentStatus, agent)) return run;
      const status = event.status as AgentStatus;
      const detail = typeof event.detail === 'string' ? event.detail : '';
      return {
        ...run,
        agentStatus: { ...run.agentStatus, [agent]: { status, detail } },
        lastCompleted: status === 'done' ? agent : run.lastCompleted,
      };
    }
    case 'plan': {
      const plan = event.plan as { plan?: string; subtasks?: Subtask[] } | undefined;
      if (!plan || typeof plan.plan !== 'string' || !Array.isArray(plan.subtasks)) return run;
      return { ...run, plan: plan.plan, subtasks: plan.subtasks };
    }
    case 'expert': {
      const result = event.result as ExpertResult | undefined;
      if (!result) return run;
      return {
        ...run,
        results: [...run.results.filter((item) => item.subtaskId !== result.subtaskId), result],
        draftMatchesResults: run.draftMatchesResults && !(run.draft && result.status === 'done'),
      };
    }
    case 'tool': {
      const trace: ToolTrace = {
        name: typeof event.name === 'string' ? event.name : 'tool',
        via: event.via === 'mcp' || event.via === 'local' ? event.via : 'none',
        ok: event.ok === true,
        count: typeof event.count === 'number' ? event.count : 0,
        detail: typeof event.detail === 'string' ? event.detail : '',
        error: typeof event.error === 'string' ? event.error : undefined,
      };
      return { ...run, tools: [...run.tools, trace] };
    }
    case 'sources':
      return {
        ...run,
        sources: Array.isArray(event.sources) ? event.sources as WebSource[] : [],
        sourcesState: { enabled: event.enabled !== false, configured: event.configured !== false },
      };
    case 'checkpoint': {
      const { draft, revised, revisions, qcHistory, results } = event;
      if (typeof draft !== 'string' || typeof revised !== 'string' || typeof revisions !== 'number' ||
          !Array.isArray(qcHistory) || !Array.isArray(results)) return run;
      const completedAgent = draft && (!run.draft || !run.draftMatchesResults) ? 'summarizer'
        : revisions > run.revisions ? 'reviser'
          : qcHistory.length > run.qcHistory.length ? 'qc' : null;
      const agentStatus = completedAgent ? {
        ...run.agentStatus,
        [completedAgent]: { status: 'done' as const, detail: '' },
      } : run.agentStatus;
      return {
        ...run,
        draft,
        draftMatchesResults: true,
        revised,
        qcHistory,
        revisions,
        results,
        usage: (event.usage as WorkRun['usage']) ?? run.usage,
        lastCompleted: completedAgent ?? run.lastCompleted,
        agentStatus,
      };
    }
    case 'done': {
      const quality = event.quality as QualityOutcome | undefined;
      if (!quality || typeof quality.final !== 'string' || !quality.final.trim() ||
          typeof quality.draft !== 'string' || !Array.isArray(quality.qcHistory) ||
          typeof quality.revisions !== 'number') return run;
      const plan = event.plan as { plan: string; subtasks: Subtask[] } | undefined;
      return {
        ...run,
        status: 'completed',
        plan: plan?.plan || run.plan,
        subtasks: plan?.subtasks?.length ? plan.subtasks : run.subtasks,
        results: (event.results as ExpertResult[] | undefined) ?? run.results,
        draft: quality.draft,
        draftMatchesResults: true,
        revised: quality.revised ?? '',
        qcHistory: quality.qcHistory,
        revisions: quality.revisions,
        usage: quality.usage ?? run.usage,
        quality,
      };
    }
    default:
      return run;
  }
}

export async function readRunEvents(response: Response, onEvent: (event: RunEvent) => void): Promise<void> {
  if (!response.body) throw new Error('Empty response');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let reachedEnd = false;
  function emit(line: string) {
    if (!line.trim()) return;
    const event: unknown = JSON.parse(line);
    if (event && typeof event === 'object' && 'runId' in event && typeof event.runId === 'string' &&
        'type' in event && typeof event.type === 'string') onEvent(event as RunEvent);
  }
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        reachedEnd = true;
        emit(buffer + decoder.decode());
        return;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) emit(line);
    }
  } finally {
    if (!reachedEnd) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
