import { dispatchTask, type Plan, type Subtask } from '../../../lib/dispatcher';
import { runExpert, type ExpertResult } from '../../../lib/experts';
import { DeepSeekHttpError, getTokenUsage, withChatContext, type ChatUsage } from '../../../lib/deepseek';
import { MAX_REVISIONS, reviewDraft, summarize, type QcResult, type QualityCheckpoint } from '../../../lib/quality';
import { normalizeLang, serverText, type OutputLang } from '../../../lib/language';
import { searchWeb, formatSearchContext, type WebResult } from '../../../lib/search';
import { callMcpTool, readMcpPayload } from '../../../lib/mcp-client';

const TASK_MAX_CHARS = 2000;
const REFERENCE_MAX_CHARS = 10000;
const DRAFT_MAX_CHARS = 100_000;
const HEARTBEAT_MS = 12_000;
const ALLOWED_EXPERTS = ['research', 'writer', 'coder'] as const;
type SelectedExpert = (typeof ALLOWED_EXPERTS)[number];

const FOOTER_ZH = '\n\n——多智能体协作台完成（调度·调研·文案·代码）';
const FOOTER_EN = '\n\n— Completed by the multi-agent workspace (dispatch, research, copy, code)';

function stripCodeBlocks(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function isSubtask(value: unknown): value is Subtask {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === 'string' &&
    typeof item.agent === 'string' &&
    ALLOWED_EXPERTS.includes(item.agent as SelectedExpert) &&
    typeof item.goal === 'string'
  );
}

function normalizeResults(value: unknown): ExpertResult[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is ExpertResult => {
      if (!item || typeof item !== 'object') return false;
      const record = item as Record<string, unknown>;
      return (
        typeof record.subtaskId === 'string' &&
        typeof record.agent === 'string' &&
        ALLOWED_EXPERTS.includes(record.agent as SelectedExpert) &&
        typeof record.goal === 'string' &&
        typeof record.output === 'string' &&
        (record.status === 'done' || record.status === 'failed')
      );
    })
    .slice(0, 8);
}

/** 联网检索：先走 MCP 的 web_search，失败再本地直调；两步都失败就退回模型知识。 */
async function resolveSources(query: string) {
  const trace: { via: 'mcp' | 'local' | 'none'; ok: boolean; count: number; error?: string } = {
    via: 'none',
    ok: false,
    count: 0,
  };
  let sources: WebResult[] = [];
  let configured = true;

  const mcp = await callMcpTool('web_search', { query, count: 5 });
  if (mcp.ok) {
    const payload = readMcpPayload(mcp.result) as { results?: WebResult[] } | null;
    const results = Array.isArray(payload?.results) ? payload!.results : [];
    if (results.length > 0) {
      trace.via = 'mcp';
      trace.ok = true;
      trace.count = results.length;
      return { trace, sources: results, configured: true };
    }
    trace.error = 'mcp returned no results';
  } else {
    trace.error = mcp.error;
  }

  const local = await searchWeb(query, 5);
  configured = local.configured;
  sources = local.results;
  trace.via = 'local';
  trace.ok = sources.length > 0;
  trace.count = sources.length;
  if (!trace.ok) trace.error = local.error ?? trace.error;
  return { trace, sources, configured };
}


function isReview(value: unknown): value is QcResult {
  if (!value || typeof value !== 'object') return false;
  const review = value as Partial<QcResult>;
  return typeof review.score === 'number' && Number.isFinite(review.score) &&
    review.score >= 0 && review.score <= 100 &&
    typeof review.feedback === 'string' &&
    (review.verdict === 'pass' || review.verdict === 'fail');
}

function normalizeQualityCheckpoint(body: Record<string, unknown>): QualityCheckpoint | null {
  const { draft, revised, qcHistory, revisions } = body;
  if (typeof draft !== 'string' || !draft.trim() || draft.length > DRAFT_MAX_CHARS ||
      typeof revisions !== 'number' || !Number.isInteger(revisions) || revisions < 0 || revisions > MAX_REVISIONS ||
      !Array.isArray(qcHistory) || (qcHistory.length !== revisions && qcHistory.length !== revisions + 1) ||
      !qcHistory.every(isReview)) {
    return null;
  }
  const latest = typeof revised === 'string' && revised.trim() ? revised : revisions === 0 ? draft : '';
  if (!latest || latest.length > DRAFT_MAX_CHARS) return null;
  return { draft, revised: latest, qcHistory, revisions };
}

function normalizeUsage(value: unknown): ChatUsage {
  const usage = value && typeof value === 'object' ? value as Partial<ChatUsage> : {};
  const read = (amount: unknown) =>
    typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= 0 ? amount : 0;
  return { prompt: read(usage.prompt), completion: read(usage.completion) };
}

function normalizePlan(value: unknown): Plan {
  const plan = value && typeof value === 'object' ? value as Partial<Plan> : {};
  return {
    plan: typeof plan.plan === 'string' ? plan.plan : '',
    subtasks: Array.isArray(plan.subtasks) ? plan.subtasks.filter(isSubtask).slice(0, 8) : [],
  };
}

type Event = { type: string; [key: string]: unknown };

function isRunId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,96}$/.test(value);
}

export async function POST(req: Request) {
  const parsed: unknown = await req.json().catch(() => null);
  const body = parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  const lang = normalizeLang(body.lang);
  const suppliedRunId = body.runId;
  if (suppliedRunId !== undefined && !isRunId(suppliedRunId)) {
    return Response.json({ error: serverText(lang, '运行编号无效', 'Invalid run identifier') }, { status: 400 });
  }
  const runId = suppliedRunId ?? crypto.randomUUID();
  const previousRunId = isRunId(body.previousRunId) ? body.previousRunId : undefined;
  const reject = (error: string) => Response.json({ error, runId }, { status: 400 });
  const mode = body.mode === 'resume-quality' ? 'resume-quality'
    : body.mode === 'resume' || body.mode === 'retry-expert' ? 'resume' : 'run';
  const task = typeof body.task === 'string' ? body.task.trim() : '';
  if (!task) return reject(serverText(lang, '请先输入任务', 'Enter a task first'));
  if (Array.from(task).length > TASK_MAX_CHARS) {
    return reject(serverText(
      lang,
      `任务过长，请控制在 ${TASK_MAX_CHARS} 字以内`,
      `Task is too long, keep it under ${TASK_MAX_CHARS} characters`,
    ));
  }
  const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
  if (Array.from(reference).length > REFERENCE_MAX_CHARS) {
    return reject(serverText(
      lang,
      `参考资料过长，请控制在 ${REFERENCE_MAX_CHARS} 字以内`,
      `Reference is too long, keep it under ${REFERENCE_MAX_CHARS} characters`,
    ));
  }
  const historyRef = typeof body.historyRef === 'string' ? body.historyRef.slice(0, 2000) : '';
  const requestedExperts = body.experts;
  const selectedExperts = Array.isArray(requestedExperts)
    ? ALLOWED_EXPERTS.filter((agent) => requestedExperts.includes(agent))
    : [...ALLOWED_EXPERTS];
  if (selectedExperts.length === 0) {
    return reject(serverText(lang, '请至少选择一个专家', 'Select at least one expert'));
  }
  const resumeQuality = mode === 'resume-quality' ? normalizeQualityCheckpoint(body) : null;
  if (mode === 'resume-quality' && !resumeQuality) {
    return reject(serverText(lang, '无法读取质检存档', 'The QA checkpoint is invalid'));
  }
  const retrySubtask = mode === 'resume' && isSubtask(body.retrySubtask) ? body.retrySubtask : null;
  if (mode === 'resume' && (!retrySubtask || body.retryAgent !== retrySubtask.agent || !selectedExperts.includes(retrySubtask.agent))) {
    return reject(serverText(lang, '重试专家或子任务不匹配', 'The retry expert or subtask does not match'));
  }

  const encoder = new TextEncoder();
  const started = Date.now();
  const cancellation = new AbortController();
  const signal = cancellation.signal;
  let phase = 'start';
  let terminal: 'done' | 'error' | undefined;
  let disconnected: 'request_abort' | 'response_cancel' | undefined;
  const log = (event: string, data: Record<string, unknown> = {}) =>
    console.info('[api/run]', JSON.stringify({ runId, previousRunId, mode, event, phase, elapsedMs: Date.now() - started, ...data }));
  const disconnect = (reason: typeof disconnected) => {
    if (signal.aborted || terminal) return;
    disconnected = reason;
    log('disconnect', { reason });
    cancellation.abort();
  };
  const onAbort = () => disconnect('request_abort');
  req.signal.addEventListener('abort', onAbort, { once: true });
  if (req.signal.aborted) onAbort();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: Event) => {
        if (signal.aborted) return false;
        const chunk = encoder.encode(JSON.stringify({ ...event, runId }) + '\n');
        try {
          controller.enqueue(chunk);
        } catch {
          disconnect('response_cancel');
          return false;
        }
        if (event.type === 'done' || event.type === 'error') terminal = event.type;
        return true;
      };
      const stage = (agent: string, status: string, detail?: string) => {
        if (status === 'running' && !signal.aborted) {
          phase = agent;
          log('stage');
        }
        send({ type: 'stage', agent, status, detail });
      };
      const error = (message: string) => send({ type: 'error', error: message, phase });
      const prepareDraft = selectedExperts.includes('coder') ? (value: string) => value.trim() : stripCodeBlocks;
      const storedResults = normalizeResults(body.results);
      const storedPlan = normalizePlan(body.plan);

      const runQuality = async (results: ExpertResult[], plan: Plan, saved: QualityCheckpoint | null = null) => {
        const missing = selectedExperts.filter((agent) =>
          results.some((result) => result.agent === agent && result.status === 'failed'),
        );
        const workingTask = taskWithMissing(task, missing, lang);
        const checkpoint = (next: QualityCheckpoint) => {
          if (send({ type: 'checkpoint', ...next, results, missing, usage: getTokenUsage() })) {
            log('checkpoint', { chars: next.revised.length, reviews: next.qcHistory.length, revisions: next.revisions });
          }
        };
        let initial = saved;
        if (!initial) {
          const doneResults = results.filter((item) => item.status === 'done' && item.output);
          stage('summarizer', 'running');
          const synthesized = await summarize(workingTask, doneResults, lang, reference);
          signal.throwIfAborted();
          const draft = prepareDraft(synthesized) || prepareDraft(doneResults.map((item) => item.output).join('\n\n'));
          if (!draft) {
            stage('summarizer', 'failed');
            error(serverText(lang, '没有可用的汇总内容', 'No usable draft was produced'));
            return;
          }
          initial = { draft, revised: draft, qcHistory: [], revisions: 0 };
          checkpoint(initial);
          stage('summarizer', 'done', serverText(lang, `汇总 ${draft.length} 字`, `Synthesised ${draft.length} chars`));
        }

        const reviewComplete = (review: QcResult) => {
          const hardCheckFailed = review.checks?.some((check) => check.status !== 'pass');
          const verdict = review.verdict === 'pass'
            ? serverText(lang, '通过', 'passed')
            : review.score >= 80 && hardCheckFailed
              ? serverText(lang, '关键要求未通过', 'key requirements not met')
              : serverText(lang, '不通过', 'did not pass');
          stage('qc', 'done', serverText(lang, `${review.score} 分 · ${verdict}`, `Score ${review.score} · ${verdict}`));
        };
        phase = 'qc';
        const priorReview = initial.qcHistory.length === initial.revisions + 1;
        const outcome = await reviewDraft(initial, { task: workingTask, requirementTask: task, reference, lang, signal, prepareDraft }, {
          onCheckStart: (round) => stage('qc', 'running', serverText(lang, `第 ${round} 次质检`, `QA pass ${round}`)),
          onCheckComplete: reviewComplete,
          onRevisionStart: () => stage('reviser', 'running'),
          onRevisionComplete: (round) =>
            stage('reviser', 'done', serverText(lang, `第 ${round} 轮修订完成`, `Revision ${round} done`)),
          onCheckpoint: checkpoint,
        });
        const finalReview = outcome.qcHistory.at(-1)!;
        if (priorReview && initial.qcHistory.length === outcome.qcHistory.length) reviewComplete(finalReview);
        if (outcome.revisions === 0) stage('reviser', 'inactive');
        const quality = {
          ...outcome,
          final: outcome.revised + (lang === 'en' ? FOOTER_EN : FOOTER_ZH),
          finalVerdict: finalReview.verdict,
          usage: getTokenUsage(),
          missing,
        };
        send({ type: 'done', plan, results, quality });
      };

      const exerciseExpert = async (subtask: Subtask, researchContext: string, sourceReference: string) => {
        const raw = await runExpert(subtask, researchContext, sourceReference, historyRef, lang);
        signal.throwIfAborted();
        const result = { ...raw, output: prepareDraft(raw.output) };
        send({ type: 'expert', result });
        return result;
      };

      const finishExpert = (agent: SelectedExpert, results: ExpertResult[]) => {
        const failure = results.find((result) => result.status === 'failed');
        if (failure) {
          stage(agent, 'failed', failure.error || serverText(lang, '执行失败', 'Failed'));
          return;
        }
        const chars = results.reduce((total, result) => total + result.output.length, 0);
        stage(agent, 'done', serverText(lang, `输出 ${chars} 字`, `${chars} chars`));
      };

      log('start');
      const heartbeat = setInterval(() => send({ type: 'heartbeat' }), HEARTBEAT_MS);
      void withChatContext(signal, mode === 'run' ? normalizeUsage(null) : normalizeUsage(body.usage), async () => {
        try {
          signal.throwIfAborted();

          if (resumeQuality) {
            await runQuality(storedResults, storedPlan, resumeQuality);
            return;
          }

          if (retrySubtask) {
            stage(retrySubtask.agent, 'running', serverText(lang, '单独重试中', 'Retrying this expert'));
            const researchContext = storedResults
              .filter((item) => item.agent === 'research' && item.status === 'done')
              .map((item) => item.output)
              .join('\n\n');
            const result = await exerciseExpert(retrySubtask, researchContext, reference);
            const results = [...storedResults.filter((item) => item.subtaskId !== result.subtaskId), result];
            finishExpert(retrySubtask.agent, results.filter((item) => item.agent === retrySubtask.agent));
            if (result.status !== 'done') {
              error(result.error || serverText(lang, '重试仍失败', 'Retry failed'));
              return;
            }
            await runQuality(results, storedPlan);
            return;
          }

          stage('dispatcher', 'running');
          const dispatched = await dispatchTask(task, lang);
          signal.throwIfAborted();
          const plan = {
            ...dispatched,
            subtasks: dispatched.subtasks.filter((subtask) => selectedExperts.includes(subtask.agent)),
          };
          send({ type: 'plan', plan });
          stage('dispatcher', 'done', serverText(lang, `拆出 ${plan.subtasks.length} 个子任务`, `Split into ${plan.subtasks.length} subtasks`));

          phase = 'tools';
          let timeContext = '';
          const clock = await callMcpTool('get_current_time', { timezone: 'Asia/Shanghai' });
          signal.throwIfAborted();
          if (clock.ok) {
            const payload = readMcpPayload(clock.result) as { iso?: string; local?: string } | null;
            if (payload?.iso) {
              const clockTime = payload.local ?? payload.iso;
              timeContext = `\n\n当前时间：${clockTime}（${payload.iso}）`;
              send({
                type: 'tool', name: 'get_current_time', via: 'mcp', ok: true, count: 1,
                detail: serverText(lang, `调用了 get_current_time，返回 ${clockTime}`, `Called get_current_time, ${clockTime}`),
              });
            }
          }

          let searchContext = '';
          if (body.search !== false) {
            const { trace, sources, configured } = await resolveSources(task.slice(0, 160));
            signal.throwIfAborted();
            send({
              type: 'tool', name: 'web_search', ...trace,
              detail: trace.ok
                ? serverText(lang, `调用了 web_search，返回 ${trace.count} 条`, `Called web_search, ${trace.count} results`)
                : serverText(lang, '联网检索不可用，改用模型知识', 'Web search unavailable, using model knowledge'),
            });
            send({ type: 'sources', sources, configured, enabled: true });
            searchContext = formatSearchContext(sources, lang);
          } else {
            send({ type: 'sources', sources: [], configured: true, enabled: false });
          }
          const groundedReference = [reference, searchContext, timeContext].filter(Boolean).join('\n\n');
          const active = new Set(plan.subtasks.map((subtask) => subtask.agent));
          ALLOWED_EXPERTS.filter((agent) => !active.has(agent)).forEach((agent) => stage(agent, 'inactive'));
          if (plan.subtasks.length === 0) {
            error(serverText(
              lang,
              '调度结果中没有所选专家的子任务，请重试或调整专家选择',
              'No subtasks matched the selected experts. Retry or change the expert selection.',
            ));
            return;
          }

          const dispatchExperts = async (subtasks: Subtask[], context: string) => {
            const agents = new Set(subtasks.map((subtask) => subtask.agent));
            const groups = await Promise.all([...agents].map(async (agent) => {
              stage(agent, 'running');
              const group = subtasks.filter((subtask) => subtask.agent === agent);
              const results = await Promise.all(group.map((subtask) => exerciseExpert(subtask, context, groundedReference)));
              finishExpert(agent, results);
              return results;
            }));
            return groups.flat();
          };
          const researchResults = await dispatchExperts(plan.subtasks.filter((subtask) => subtask.agent === 'research'), '');
          const researchContext = researchResults.filter((result) => result.status === 'done').map((result) => result.output).join('\n\n');
          const otherResults = await dispatchExperts(plan.subtasks.filter((subtask) => subtask.agent !== 'research'), researchContext);
          const byId = new Map([...researchResults, ...otherResults].map((result) => [result.subtaskId, result]));
          const results = plan.subtasks.flatMap((subtask) => byId.get(subtask.id) ?? []);
          if (!results.some((result) => result.status === 'done' && result.output)) {
            stage('summarizer', 'failed', serverText(lang, '没有可用专家输出', 'No usable expert output'));
            stage('qc', 'inactive');
            stage('reviser', 'inactive');
            const detail = results.find((result) => result.status === 'failed')?.error;
            error(detail || serverText(lang, '所有专家执行失败，请重试', 'Every expert failed, try again'));
            return;
          }

          await runQuality(results, plan);
        } catch (exception) {
          if (!signal.aborted) {
            const failure = exception instanceof Error ? exception : undefined;
            const cause = failure?.cause;
            const causeCode = cause instanceof Error && 'code' in cause && typeof cause.code === 'string' &&
              /^[A-Z0-9_]+$/.test(cause.code) ? cause.code : undefined;
            log('failure', {
              errorName: failure?.name,
              causeName: cause instanceof Error ? cause.name : undefined,
              causeCode,
              upstreamStatus: failure instanceof DeepSeekHttpError ? failure.status : undefined,
            });
            error(failure?.message || serverText(lang, '执行失败', 'Execution failed'));
          }
        } finally {
          clearInterval(heartbeat);
          req.signal.removeEventListener('abort', onAbort);
          log('close', { terminal: terminal ?? 'interrupted', reason: disconnected });
          if (!signal.aborted || disconnected !== 'response_cancel') {
            try {
              controller.close();
            } catch {
              // The connection can close before the underlying request signals abort.
            }
          }
        }
      });
    },
    cancel() {
      disconnect('response_cancel');
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Content-Type-Options': 'nosniff',
      'X-Accel-Buffering': 'no',
      'X-Run-Id': runId,
    },
  });
}

/** 有专家失败时，在交给汇总/质检的任务里注明，避免把缺失当完整。 */
function taskWithMissing(task: string, missing: SelectedExpert[], lang: OutputLang): string {
  if (missing.length === 0) return task;
  const names = missing.join(', ');
  const note =
    lang === 'en'
      ? `Note: these experts failed and their sections are missing: ${names}. Say so in the output instead of inventing that part.`
      : `注意：以下专家执行失败，成果中该部分缺失：${names}。请在文中注明缺失，不要编造这部分内容。`;
  return `${task}\n\n${note}`;
}
