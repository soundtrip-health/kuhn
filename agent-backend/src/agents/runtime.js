// The agent-task boundary. The rest of the system depends only on
// runAgentTask(); model providers sit below it as AgentRuntime adapters.
//
// STH-1: the model-callable Kuhn tools are described once in provider-neutral
// form (agents/tools/); the Claude tool adapter (provider-runtime/
// claude-tools.js) is the only code that turns them into SDK/MCP form.
// STH-7: the Claude AgentRuntime adapter (provider-runtime/claude-runtime.js)
// is the production model-execution boundary — model execution, streaming,
// tool-loop mechanics, provider errors/identity, usage, canonical
// continuation, and cancellation all live there. This module owns the Kuhn
// product semantics: jobs, conversations, retries/backoff, budgets,
// questions/reconnect, sub-agent policy, storage/product effects, and event
// publication. Outside the Claude adapter, production code neither imports
// Claude SDK objects nor understands Claude message shapes.

import { config } from '../config.js';
import { getAgentWithTools } from '../db/agents.js';
import { createConversation, logMessage, getSessionTranscript } from '../db/conversation.js';
import { createJob, updateJob, getJob, requestJobCancel, getCancelRequest, getPriorRunStartedAt } from '../db/jobs.js';
import { remember as rememberMemory } from '../db/memory.js';
import { buildMemorySection } from './memory-context.js';
import { recordChatRun, startChatJob } from '../db/chats.js';
import { getProject } from '../db/projects.js';
import { getOrgAgentPrompt } from '../db/org-agent-prompts.js';
import { resolveDocType } from '../db/doc-types.js';
import { dataSourcesForDocType, dataSourcesPromptSection } from '../db/data-sources.js';
import { resolveProjectDir } from '../storage.js';
import { publishProjectEvent } from '../project-events.js';
import { log } from '../logger.js';
import { checkOrgAccess } from '../db/orgs.js';
import { EventChannel } from './events.js';
import { publishChatActivity } from './activity.js';
import { cancelQuestion, hasPendingQuestion, getPendingQuestion } from './questions.js';
import { registerRun, unregisterRun, WORKER_ID } from './runs.js';
import { createToolContext, listTools } from './tools/index.js';
import { createAgentRuntime } from './provider-runtime/factory.js';
import { PROVIDER_ERROR_CODES, normalizeProviderError, toolResultText } from './provider-runtime/contract.js';
import { renderSessionHandoff } from './session-handoff.js';
import { captureBudgetHandoff } from './handoff.js';
import { BUDGET_EXCEEDED_ERROR } from './budget-pause.js';
import { resolveBudgets } from '../db/org-budgets.js';
import { requirementFailure, resolveCredential, resolveRoute } from './model-routing.js';

const MAX_TURNS = parseInt(process.env.AGENT_MAX_TURNS || '50');
// Agents holding any of these tools look things up, so they get the curated
// data-source registry for the project's document type in their prompt.
const LOOKUP_TOOLS = new Set(['web_search', 'search_org_knowledge', 'pubmed_search', 'arxiv_search', 'patent_search', 'funding_search']);

/**
 * Run an agent task. The only contract the rest of the system sees.
 *
 * @param {object} task
 * @param {string} task.role - 'pm' | 'writer' | 'analyst' | 'advisor' | 'research'/'ra' | 'review'/'reviewer'
 * @param {number|string} task.projectId - Project whose workspace the task may touch
 * @param {string} task.input - User message or dispatch instruction
 * @param {number|null} [task.userId] - Session user for attribution (story
 *   007-001): stamped on the job, conversation, messages, and file events;
 *   sub-agent dispatches inherit it
 * @param {object} [task.context] - Optional editor context: { selection, cursor: {line},
 *   files, dir, activeDocument }. `activeDocument` (STH-43) is the path the user
 *   has open in the editor; when absent (and not seeding) it falls back to the
 *   project's persisted last-open document, and sub-agent dispatches inherit it.
 * @param {number} [task.difficulty] - How hard this task is, 0..1 (issue
 *   #107): the org's per-role model routing picks the cheapest profile
 *   trusted with it. Absent → 1 (the strongest configured profile).
 * @param {string} [task.profile] - A profile slug the user pinned for the
 *   agent they are addressing (issue #134). Must be on the agent's route
 *   list (the owner's allowlist) or the task is refused as route_invalid.
 *   Sub-agent dispatches never carry it — they route by difficulty.
 * @param {number} [task.chatId] - The chat this top-level run belongs to
 *   (issue #113 item 1): the job row is stamped with it, the chat's current
 *   job follows the run, and the session id / continuation the run leaves
 *   behind are recorded on the chat at each terminal. Sub-agent runs
 *   (depth > 0) never touch a chat; compose and seeding runs carry none.
 * @param {string} [task.sessionId] - Continue a prior provider session
 * @param {object} [task.continuation] - Canonical Kuhn continuation (STH-47)
 *   to resume from: the provider-neutral record of a prior run (a follow-up
 *   task). Runtimes without provider-side sessions (Pi) resume the model
 *   context from this record.
 * @param {boolean} [task.compose] - Compose mode (story 017): withhold file-mutating
 *   tools so the agent returns text only and emits no file_change (the /write contract)
 * @param {boolean} [task.seeding] - Seeding-pipeline bypass (story 008-001):
 *   suggestion mode normally turns agent writes to draft/** (and to existing
 *   files elsewhere, STH-44) into pending edits;
 *   the seeding stages write the first draft directly (nothing to protect yet).
 *   Sub-agent dispatches inherit it.
 * @param {object} [internal] - Used by dispatch_agent for sub-tasks; not part of the boundary
 * @returns {AsyncGenerator<AgentEvent>} Events:
 *   { type: 'text_delta', agent, content }   — token-level streaming (story 013)
 *   { type: 'text', agent, content }         — full text of the finished turn
 *   { type: 'file_change', agent, path, kind: 'create'|'update'|'delete'|'proposed' }
 *     — 'proposed' (story 008-001): a suggestion-mode write landed as a pending
 *       edit; the file's bytes are unchanged until the user accepts
 *   { type: 'citation', agent, key, bibtex, path } — add_citation upserted the bibliography (story 016)
 *   { type: 'question', agent, jobId, content } — ask_user is waiting; reply via POST /api/agent/jobs/:jobId/reply
 *   { type: 'question_expired', agent, jobId } — the pending question went unanswered at task teardown (no timeout); the agent proceeds with defaults (story 020)
 *   { type: 'notice', agent, jobId, reason: 'provider_overloaded', attempt, maxAttempts, nextRetryMs, message } — backing off on a transient provider error before retrying (story 029)
 *   { type: 'notice', agent, jobId, reason: 'session_reconstructed', message } — the provider no longer held the session this task asked to resume; the run continues in a fresh session carrying Kuhn's transcript of the old one as a hand-off (issue #109). The 'done' event carries the new sessionId.
 *   { type: 'notice', agent, jobId, reason: 'budget_reached', message } — the token budget stopped this top-level run; a hand-off note is being written before the terminal 'error' (issue #110)
 *   { type: 'model', agent, jobId, depth, model: { profile, provider, model, source, difficulty } } — the profile the org's
 *     route picked for this job (issue #107): source 'org' (a configured route) or 'deployment' (the seeded default);
 *     difficulty is the 0..1 value the dispatcher supplied (1 when omitted). Sub-agents emit their own, forwarded by dispatch.
 *   { type: 'context', agent, jobId, context: { tokens, window } } — per-turn context-window state (STH-52)
 *   { type: 'job', agent, jobId, depth, parentJobId, status: 'done'|'error'|'cancelled' } — a dispatched sub-agent's job
 *     ended (issue #137); emitted by dispatch_agent, since the child's own 'done' is not forwarded. The activity and
 *     model indicators follow the innermost running job.
 *   { type: 'cancelled', agent, jobId, depth, sessionId, continuation, budget, message } — the user stopped the run
 *     (issue #136, POST /api/agent/jobs/:jobId/cancel). Terminal. Carries the provider session and the canonical
 *     record so the next message resumes the conversation where it stopped. Dispatched sub-agents are stopped with
 *     the parent (each marked cancelled; no event of their own beyond the 'job' marker).
 *   { type: 'done', agent, jobId, sessionId, usage: { inputTokens, outputTokens }, context: { tokens, window }, continuation }
 *     — usage is cumulative task throughput (budget/cost); context is the LAST turn's prompt size (the meter's number, STH-52);
 *       continuation is the canonical record (STH-47) a follow-up task can resume
 *   { type: 'error', agent, jobId, message, reason? } — reason 'provider_overloaded' on a terminal transient failure (story 029); 'budget_exceeded' on budget cutoff,
 *     with sessionId, budget: { used, limit, scope }, handoff (the note written at the pause, or null), and for an org budget (scope 'user'|'project')
 *     period + resetsAt — resume via POST /api/agent/jobs/:jobId/resume (issue #110)
 *   { type: 'error', agent, message, reason: 'budget_exhausted', budget: { used, limit, scope }, period, resetsAt } — a user/project org budget is already
 *     used up, so no job was started (issue #110); resets at resetsAt or when an org owner resets it
 *   { type: 'error', agent, message, reason: 'concurrency_limit', runs: { scope: 'user'|'org', used, limit } } — the user (or the org) already has
 *     the configured number of runs open (issue #113 item 5, AGENT_MAX_CONCURRENT_RUNS_PER_USER / _PER_ORG); no job was started
 */
export async function* runAgentTask(task, internal = {}) {
  // Tee top-level runs into the per-project feed (story 005-001). Sub-agent
  // runs (depth > 0) are covered by dispatch_agent forwarding their events
  // into this (teed) parent channel — teeing both would double-publish.
  const topLevel = (internal.depth ?? 0) === 0;
  const state = {};
  const channel = new EventChannel(
    topLevel
      ? { onEvent: (event) => publishProjectEvent(task.projectId, event, { jobId: state.job?.id, userId: task.userId ?? null }) }
      : undefined,
  );
  Object.assign(state, {
    runtime: null,
    // The run's abort controller exists from the first moment (issue #136):
    // a stop request can arrive before the provider runtime is built, and
    // dispatched sub-agents take its signal as their consumer signal.
    controller: new AbortController(),
    finished: false,
    job: null,
    runHandle: null,
    // Opaque provider session handle (Claude session id): updated from the
    // runtime's provider events, used for retry-resume and terminal-error
    // handoff. Kuhn treats it as an opaque string.
    sessionId: task.sessionId ?? null,
    // Canonical Kuhn continuation threaded across attempts (STH-7).
    // Seeded from the caller for follow-up tasks (STH-47): a prior run's
    // provider-neutral record the adapters resume instead of starting cold.
    continuation: task.continuation ?? null,
    // Issue #150: tools with product-side effects this run executed (the
    // gate sees every one) and the run's final assistant text — a run that
    // changed something leaves a task_state entry in the project memory.
    mutations: 0,
    lastText: null,
    // 'budget' when the budget cutoff aborts the in-flight turn; 'disconnect'
    // when the consumer dropped; 'user' when the user pressed Stop (issue
    // #136); null while the run is healthy.
    cancelReason: null,
    // Detachable runs (the chat task path) survive a disconnect while parked
    // on a question, so a reconnect can resume them (story 027). Sub-agent and
    // seeding-pipeline runs are not detachable: they keep today's teardown.
    detachable: task.detachable === true,
    // A chat turn (issue #113 item 2) survives a disconnect at ANY point, not
    // only while parked: the chat is the durable thing the user comes back to
    // — after a project switch, a reload, or a closed tab — and the run keeps
    // accumulating on the server until they re-attach (GET /api/agent/live +
    // POST /jobs/:id/reconnect) or it ends. Compose (/write) runs, dispatch
    // re-runs and seeding stages have no chat and keep the old teardown.
    keepAlive: task.detachable === true && topLevel && task.chatId != null,
  });

  const pump = runTask(task, internal, channel, state)
    .catch(async (err) => {
      log.error('job_failed', { jobId: state.job?.id, agent: task.role, projectId: task.projectId, err });
      // Provider failures no longer throw — the runtime adapter surfaces
      // them as its terminal `error` event (with the retry/notice handling
      // in runTask). Anything that escapes here is a non-provider failure
      // (DB, unknown role, …) and is reported raw.
      channel.push({
        type: 'error',
        agent: task.role,
        jobId: state.job?.id,
        message: err.message,
      });
      if (state.job) {
        await updateJob(state.job.id, { status: 'error', error: err.message }).catch(() => {});
        await state.announceTerminal?.('idle');
      }
    })
    .finally(() => {
      state.finished = true;
      if (state.deadlineTimer) clearTimeout(state.deadlineTimer);
      channel.end();
      unregisterRun(state.job?.id);
    });
  state.pump = pump;

  try {
    yield* consume(channel, task.signal);
  } finally {
    // A sub-agent's consumer is its dispatcher: when that ends early the
    // parent run was stopped and the child goes with it (issue #136).
    await teardownOrDetach(state, (internal.depth ?? 0) > 0 ? 'parent' : 'disconnect');
  }
}

/**
 * Drain a channel, yielding events until it ends or the consumer's AbortSignal
 * fires. The signal is essential: when a run is parked on a question no events
 * arrive, so the for-await would block in channel.next() and a plain
 * generator.return() (from the SSE res 'close') could not run the teardown
 * finally until the await settled. Racing the signal ends the loop promptly so
 * teardownOrDetach runs at disconnect time (story 027).
 */
async function* consume(channel, signal) {
  while (true) {
    if (signal?.aborted) return;
    const r = await raceNext(channel, signal);
    if (r.aborted || r.done) return;
    yield r.value;
  }
}

function raceNext(channel, signal) {
  const next = channel.next();
  if (!signal) return next;
  if (signal.aborted) return Promise.resolve({ aborted: true });
  return new Promise((resolve) => {
    const onAbort = () => resolve({ aborted: true });
    signal.addEventListener('abort', onAbort, { once: true });
    next.then(
      (r) => { signal.removeEventListener('abort', onAbort); resolve(r); },
      () => { signal.removeEventListener('abort', onAbort); resolve({ done: true }); },
    );
  });
}

/**
 * Decide what happens when a run's SSE consumer stops. A detachable run that
 * is currently parked on an ask_user question — or any chat turn (keepAlive,
 * issue #113 item 2) — is left alive (its channel keeps buffering) so
 * POST /api/agent/jobs/:id/reconnect can resume it; every other case
 * interrupts the in-flight turn through the runtime adapter and marks the
 * job cancelled. A run that already finished just settles its pump.
 * (story 027)
 */
async function teardownOrDetach(state, reason = 'disconnect') {
  if (state.finished) {
    await state.pump;
    return;
  }
  const jobId = state.job?.id;
  if (state.detachable && jobId != null && state.runHandle && (state.keepAlive || hasPendingQuestion(jobId))) {
    // Drop the abandoned channel waiter so events pushed after the user replies
    // are buffered for the reconnecting consumer instead of lost to a dead one.
    state.runHandle.channel.detach();
    state.runHandle.consumerAttached = false;
    log.info('job_detached', { jobId, agent: state.job?.role ?? null, parked: hasPendingQuestion(jobId) });
    return; // leave the run alive; do NOT interrupt or await the pump
  }
  await cancelRun(state, { reason });
  await state.pump;
  unregisterRun(jobId);
}

/**
 * Stop a live run (issue #136). Unblocks a parked ask_user first (the
 * runtime loop may be inside its handler), aborts the in-flight turn through
 * the adapter, and marks the job cancelled so the status is right even if
 * the adapter never yields its terminal. Dispatched sub-agents consume the
 * same abort signal, so the whole tree stops. `reason` is kept on the state
 * for the terminal handling: a user stop emits a `cancelled` event carrying
 * the session so the next message resumes where the agent left off; a
 * disconnect has nobody listening; a sub-agent stopped with its parent
 * ('parent') reports through the parent's `job` marker; a budget cutoff
 * already has its own terminal. A reason already set (a budget cutoff in
 * progress) wins.
 * @param {object} state - the run state (RunHandle.state)
 * @returns {Promise<boolean>} false when the run had already finished
 */
export async function cancelRun(state, { reason = 'user' } = {}) {
  if (!state || state.finished) return false;
  const jobId = state.job?.id;
  if (jobId != null) cancelQuestion(jobId);
  if (!state.cancelReason) state.cancelReason = reason;
  state.controller?.abort(); // the adapter interrupts the provider query
  if (jobId != null) {
    log.info('job_cancel', { jobId, agent: state.job?.role ?? null, reason: state.cancelReason });
    // Persisted first (issue #118): the flag lands on every open row of the
    // tree so a sub-job this process cannot signal still stops at its next
    // control point, and the reason survives for the audit trail.
    await requestJobCancel(state.rootJobId ?? jobId, state.cancelReason).catch(() => {});
    await updateJob(jobId, { status: 'cancelled', cancelReason: state.cancelReason }).catch(() => {});
  }
  return true;
}

// How long a run gate's tenancy verdict is trusted before re-checking
// (issue #118 §8): a suspended tenant's run stops within this of the
// suspension plus one control point, not at its natural end.
const RUN_GATE_TTL_MS = 5000;
const ACCESS_REVOKED_REASONS = new Set(['suspended', 'removed', 'deleted']);
// Deliberately non-leaking: the same line whether the org was suspended,
// the member removed, or the project deleted.
const ACCESS_REVOKED_MESSAGE = 'This run was stopped because access to the project was revoked.';

/**
 * The run's control point (issue #118 §5, §8): consulted before each provider
 * turn, before every mutating tool (tools/registry.js) and when a parked
 * question wakes (ask_user). Checks, in order, the persisted cancel flag,
 * the wall-clock deadline, and — memoized for RUN_GATE_TTL_MS — the tenancy
 * gate: the project still exists and the requesting user still holds the
 * editor role in a non-suspended org (system runs with no user check the
 * project only). A tripped gate stops the run through cancelRun and
 * resolves the reason; a healthy one resolves null. A gate that cannot be
 * evaluated (DB error) logs and lets the run continue — a transient outage
 * must not cancel every run in flight.
 */
function createRunGate({ state, job, projectId, userId, depth, agent, deadlineAt }) {
  const deadline = deadlineAt ? Date.parse(deadlineAt) : NaN;
  let checkedAt = 0;
  let verdict = null;
  const tenancy = async () => {
    const now = Date.now();
    if (now - checkedAt < RUN_GATE_TTL_MS) return verdict;
    checkedAt = now;
    verdict = null;
    const live = await getProject(projectId);
    if (!live) {
      verdict = 'deleted';
    } else if (live.org_id != null && userId != null) {
      const access = await checkOrgAccess(userId, live.org_id, 'editor');
      if (!access.ok) verdict = access.reason === 'suspended' ? 'suspended' : 'removed';
    }
    return verdict;
  };
  return async function gate(where, tool = null) {
    if (state.controller?.signal.aborted) return state.cancelReason ?? 'cancelled';
    let reason = null;
    try {
      const flag = await getCancelRequest(job.id);
      if (flag) reason = flag.reason ?? 'user';
      if (!reason && Number.isFinite(deadline) && Date.now() > deadline) reason = 'deadline';
      if (!reason) reason = await tenancy();
    } catch (err) {
      log.warn('run_gate_failed', { jobId: job.id, agent: agent.slug, depth, where, tool, err });
      return null;
    }
    if (!reason) {
      if (where === 'tool') state.mutations = (state.mutations ?? 0) + 1;
      return null;
    }
    log.warn('run_gate_tripped', { jobId: job.id, agent: agent.slug, depth, where, tool, reason });
    await cancelRun(state, { reason });
    return state.cancelReason ?? reason;
  };
}

/**
 * Re-attach a fresh SSE consumer to a still-alive run (story 027). Re-emits
 * the currently-pending question so the reconnecting UI can re-render its card,
 * then forwards live events. Shares runAgentTask's detach-vs-teardown finally,
 * so a second disconnect while still parked detaches again.
 *
 * @param {import('./runs.js').RunHandle} run
 * @param {AbortSignal} [signal] - fires when the reconnected consumer drops,
 *   so a second disconnect while still parked detaches promptly (story 027)
 */
export async function* reattach(run, signal) {
  try {
    run.channel.attach();
    log.info('job_reattached', { jobId: run.jobId, agent: run.role, buffered: run.channel.buffer.length });
    const q = getPendingQuestion(run.jobId);
    if (q) yield { type: 'question', agent: q.agent ?? run.role, jobId: run.jobId, content: q.question };
    yield* consume(run.channel, signal);
  } finally {
    await teardownOrDetach(run.state);
  }
}

// Tools withheld in compose mode (story 017): `/write` asks the writer to
// return text only, so file mutation and bibliography upserts are removed from
// the allowlist. This is the runtime guarantee behind the "no file_change
// during /write" contract — the prompt asks, the tool filter enforces.
const COMPOSE_DENIED_TOOLS = new Set(['file_write', 'add_citation', 'add_reference', 'add_comment', 'manage_comments', 'project_config']);

// The story-029 terminal message for a transient provider failure that
// survived the retry budget: a clean, non-technical explanation plus a
// retry affordance, instead of a raw `API Error: 529` line.
const OVERLOADED_TERMINAL_MESSAGE =
  'The model provider is overloaded right now — a temporary upstream issue, not a problem with your project. Your work is saved; try again in a few seconds.';

async function runTask(task, internal, channel, state) {
  const { role, projectId, input, context = null, sessionId = null, compose = false, seeding = false, userId = null, difficulty = undefined, profile: requestedProfile = null } = task;
  const depth = internal.depth ?? 0;
  const parentJobId = internal.parentJobId ?? null;
  // Only a top-level run belongs to a chat (issue #113): a dispatched
  // sub-agent's session is the dispatch's, not the user's conversation.
  const chatId = depth === 0 && task.chatId != null ? task.chatId : null;
  const budget = internal.budget ?? { used: 0, limit: config.agent.tokenBudget };

  let agent = await getAgentWithTools(role);
  if (!agent) throw new Error(`Unknown agent role: ${role}`);
  if (compose) {
    agent = { ...agent, tools: agent.tools.filter((t) => !COMPOSE_DENIED_TOOLS.has(t)) };
  }

  const project = await getProject(projectId);

  // Model routing (issue #107): the org's ranked per-role route list picks
  // the profile for this task's difficulty; no route → the deployment
  // default (the seeded agents.model, exactly as before). A profile that
  // cannot run a Kuhn agent at all is refused HERE, before a job exists —
  // never after partial side effects (issue #112).
  const route = resolveRoute({ orgId: project?.org_id ?? null, agent, difficulty, profile: requestedProfile });
  const routeFailure = requirementFailure(route.profile);
  if (routeFailure) {
    log.warn('route_invalid', {
      agent: agent.slug, projectId: Number(projectId), userId, depth,
      profile: route.profile?.slug ?? null, source: route.source, requested: requestedProfile, reason: routeFailure,
    });
    channel.push({
      type: 'error',
      agent: agent.slug,
      reason: 'route_invalid',
      message: route.profile?.notAllowed
        ? `${routeFailure}. Pick another model for this conversation, or ask an organization owner to add it under Settings → Models.`
        : `This agent's model route cannot run: ${routeFailure}. An organization owner can fix it under Settings → Models.`,
      profile: route.profile?.slug ?? null,
    });
    return;
  }

  // Weighted budget accounting (story 020): the budget is denominated in
  // root-agent-tier tokens, so a cheap sub-agent (Haiku RA) burns it slower
  // than the premium root (Opus PM). The root task pins the base weight.
  const modelWeight = modelCostWeight(route.profile);
  budget.baseWeight ??= modelWeight;
  const costRatio = modelWeight / budget.baseWeight;
  // Spend-ledger weight (issue #110): this job's tokens relative to the top
  // model tier, the unit org budgets are denominated in (Opus 1, Haiku 1/5).
  const ledgerWeight = modelWeight / topModelWeight();

  // Org budgets (issue #110, parts 3–4): a user's / a project's spend across
  // runs. The tightest remaining allowance caps this task's budget, so the
  // cutoff below pauses the run at the org limit; an allowance already used
  // up refuses the run before a job exists. Sub-agents share the root's
  // budget object, so this is a top-level concern only.
  if (depth === 0 && project?.org_id) {
    const scoped = resolveBudgets({ orgId: project.org_id, userId, projectId: project.id });
    budget.scope ??= 'task';
    for (const bound of [scoped.user, scoped.project]) {
      if (!bound) continue;
      if (bound.remaining <= 0) {
        log.warn('budget_exhausted', {
          agent: agent.slug, projectId: Number(projectId), userId, scope: bound.scope,
          used: bound.used, limit: bound.limit, period: scoped.period, resetsAt: bound.resetsAt,
        });
        channel.push({
          type: 'error',
          agent: agent.slug,
          reason: 'budget_exhausted',
          message: budgetExhaustedMessage(bound, scoped.period),
          budget: { used: bound.used, limit: bound.limit, scope: bound.scope },
          period: scoped.period,
          resetsAt: bound.resetsAt,
        });
        return;
      }
      // The allowance is in ledger (top-tier) units; the task budget counts
      // root-tier tokens. Convert so the cutoff fires at the org limit.
      const remainingTaskTokens = bound.remaining / ledgerWeight;
      if (remainingTaskTokens < budget.limit) {
        Object.assign(budget, {
          limit: remainingTaskTokens, scope: bound.scope, period: scoped.period,
          resetsAt: bound.resetsAt, ledgerWeight,
        });
      }
    }
  }

  // Tree identity and wall-clock bound (issue #118 stage 1): a top-level job
  // is its own root and gets the deadline; a sub-job inherits both from its
  // parent row, so the whole tree shares one deadline and one budget row.
  let rootJobId = null;
  let deadlineAt = null;
  if (depth === 0) {
    const runMaxMs = config.agent.runMaxMs;
    deadlineAt = Number.isFinite(runMaxMs) && runMaxMs > 0 ? new Date(Date.now() + runMaxMs).toISOString() : null;
  } else if (parentJobId != null) {
    const parentRow = await getJob(parentJobId).catch(() => null);
    rootJobId = parentRow?.root_job_id ?? parentJobId;
    deadlineAt = parentRow?.deadline_at ?? null;
  }
  // Concurrency ceilings (issue #113 item 5, T-21): counted and inserted in
  // one transaction; a run past the cap is refused HERE, before any job row
  // or side effect exists. The client shows "N of M runs in use" from it.
  let job;
  try {
    job = await createJob(
      { role: agent.slug, projectId, input, context, parentJobId, userId, chatId, rootJobId, deadlineAt },
      { limits: depth === 0 && project?.org_id != null
        ? { orgId: project.org_id, perUser: config.agent.maxConcurrentRunsPerUser, perOrg: config.agent.maxConcurrentRunsPerOrg }
        : null },
    );
  } catch (err) {
    if (err?.code !== 'concurrency_limit') throw err;
    log.warn('run_cap_refused', { agent: agent.slug, projectId: Number(projectId), userId, scope: err.scope, used: err.used, limit: err.limit });
    channel.push({
      type: 'error', agent: agent.slug, reason: 'concurrency_limit', message: err.message,
      runs: { scope: err.scope, used: err.used, limit: err.limit },
    });
    return;
  }
  state.job = job;
  state.rootJobId = job.root_job_id ?? rootJobId ?? job.id;
  if (depth === 0 && deadlineAt) {
    // Belt and braces with the gate's own deadline check: a long provider
    // turn with no tool calls is still cut at the deadline.
    state.deadlineTimer = setTimeout(() => {
      cancelRun(state, { reason: 'deadline' }).catch(() => {});
    }, Math.max(0, Date.parse(deadlineAt) - Date.now()));
    state.deadlineTimer.unref?.();
  }
  if (chatId != null) {
    // The chat's current job follows the run (and its status projection
    // with it); the spliced hand-off note counts as delivered from here.
    await startChatJob(chatId, job.id);
  }
  // Chat activity (issue #113 item 3): the chat's status on the org feed at
  // every transition, from the same places that write the job row. A
  // sub-agent has no chat of its own — its ask_user announces on the root
  // job's chat (looked up once, lazily) — and only the root's terminals
  // change the chat's status.
  const orgId = project?.org_id ?? null;
  let activityChat = chatId != null ? { chatId, agent: agent.slug } : null;
  const announce = async (status, extra = {}) => {
    if (orgId == null) return;
    if (!activityChat && depth > 0 && state.rootJobId != null) {
      const root = await getJob(state.rootJobId).catch(() => null);
      activityChat = root?.chat_id != null ? { chatId: root.chat_id, agent: root.role } : { chatId: null };
    }
    if (activityChat?.chatId == null) return;
    publishChatActivity(orgId, {
      chatId: activityChat.chatId, projectId: Number(projectId), userId, agent: activityChat.agent,
      status, jobId: state.rootJobId ?? job.id, ...extra,
    });
  };
  const announceTerminal = (status) => (depth === 0 ? announce(status) : Promise.resolve());
  state.announceTerminal = announceTerminal;
  if (depth === 0) await announce('running');
  // ask_user's park / wake (tools/interaction.js): the job row says it is
  // waiting — so the chat projects 'waiting_for_user' after a reload — and
  // the feed carries the question text to the user's own tabs.
  const waiting = async (question) => {
    if (question != null) {
      await updateJob(job.id, { status: 'waiting_for_user', waitingSince: new Date().toISOString() }).catch(() => {});
      await announce('waiting_for_user', { question });
    } else {
      await updateJob(job.id, { status: 'running', waitingSince: null }).catch(() => {});
      await announce('running');
    }
  };
  // What this run leaves on its chat (issue #113): the provider session and
  // the canonical record a follow-up from ANY tab resumes. Best effort at
  // every terminal — the run's own outcome never fails because of it.
  const syncChat = () => (chatId != null
    ? recordChatRun(chatId, job.id, { sessionId: state.sessionId, continuation: state.continuation ?? null }).catch((err) => {
        log.warn('chat_sync_failed', { jobId: job.id, chatId, err });
      })
    : Promise.resolve());
  if (depth === 0) {
    // Top-level job-start marker for the project feed (story 005-001); the
    // matching terminal 'done'/'error' flows through the channel tee.
    publishProjectEvent(projectId, { type: 'job', status: 'started', jobId: job.id, agent: agent.slug });
  }

  // Register detachable runs (the chat task path) so a reconnect can find the
  // live channel if the browser drops while parked on a question (story 027).
  if (state.detachable) {
    const handle = {
      jobId: job.id, projectId, role: agent.slug, channel, state, consumerAttached: true,
      // Who may re-attach (issue #113 item 2): the run's user, on its chat.
      userId, chatId,
      // Tenancy hooks stop a live run through this without importing the runtime (issue #118).
      cancel: (reason) => cancelRun(state, { reason }),
    };
    registerRun(handle);
    state.runHandle = handle;
  }

  const conversation = await createConversation(agent.slug, projectId, userId);
  await updateJob(job.id, { status: 'running', conversationId: conversation.id, workerId: WORKER_ID, attempt: 1 });
  await logMessage({ conversationId: conversation.id, role: 'user', content: input, userId });

  const projectDir = await resolveProjectDir(projectId);

  // Org-wide prompt addition (issue #67): owner-set guardrail text appended
  // to this agent's system prompt. Resolved once per task; sub-agent
  // dispatches recurse through runTask with the same projectId, so the
  // addition reaches them without any plumbing.
  const orgAddition = project?.org_id
    ? getOrgAgentPrompt(project.org_id, agent.slug)?.addition ?? null
    : null;
  // Per-type guidance (issue #106): what this kind of document is, its
  // canonical structure and what reviewers look for — from the org's
  // effective document-type catalog. Resolved once per task, like the org
  // addition; a project whose type no longer resolves simply gets none.
  const docType = project?.project_type
    ? resolveDocType(project.org_id ?? null, project.project_type)
    : null;
  // The curated data-source registry for this type (db/data-sources.js),
  // only for agents that look things up. A registry failure must never
  // stop a run: it just goes without the section.
  let dataSources = [];
  if (Array.isArray(agent.tools) && agent.tools.some((t) => LOOKUP_TOOLS.has(t))) {
    try {
      dataSources = dataSourcesForDocType(docType?.slug ?? project?.project_type ?? null);
    } catch (err) {
      log.warn('data_sources_unavailable', { projectId: Number(projectId), error: err.message });
    }
  }

  // Which document the user is looking at (STH-43). The chat client sends it
  // with every turn; other callers (check scripts, the REST route without
  // context) fall back to the project's persisted last-open document, which
  // is the same thing the browser shows. Seeding runs are left alone — there
  // is no user looking at anything yet, and their prompts are fixed.
  const taskContext = seeding ? context : withActiveDocument(context, project);

  // Neutral Kuhn tool registry (STH-1): the model-callable surface, derived
  // server-side from the role's DB grants and the task context. The Claude
  // adapter below projects it into MCP form; no Claude name or type leaks
  // past provider-runtime/.
  // The run's control point (issue #118): before each provider turn (below),
  // before every mutating tool (registry.js) and on a question's wake.
  const gate = createRunGate({ state, job, projectId, userId, depth, agent, deadlineAt });
  const toolContext = createToolContext({
    agent, projectId, depth, budget, parentJob: job, channel, userId, seeding,
    context: taskContext,
    dispatch: (t, i) => runAgentTask(t, i),
    // Stopping this run stops what it dispatched (issue #136).
    signal: state.controller.signal,
    gate,
    waiting,
  });
  const neutralTools = listTools(toolContext);

  // The model-execution boundary (STH-7/STH-8): the provider adapter
  // selected by the deployment (STH-47: KUHN_AGENT_RUNTIME — claude
  // default, pi opt-in) owns model execution, streaming, tool-loop
  // mechanics, provider errors/identity, usage, canonical continuation,
  // and cancellation. This module consumes the normalized contract only.
  // The credential is resolved server-side at this moment and handed to
  // the adapter constructor only (issue #111): it is never attached to the
  // route, the job, a log line, or an event.
  const runtime = createAgentRuntime({
    // The routed profile (issue #107): with no org route this is the
    // deployment default — the role's DB-configured model (story 021; a
    // dispatched Haiku RA can serve an Opus PM) or the Pi preview.
    profile: route.profile,
    credential: resolveCredential(project?.org_id ?? null, route.profile),
    projectDir,
    tools: neutralTools,
    maxTurns: MAX_TURNS,
    initialSessionId: sessionId,
  });
  state.runtime = runtime;
  // Effective runtime identity (STH-47): the provider/model that actually
  // ran the job, stamped at the job terminal so a continuation or retry can
  // never silently switch mechanics.
  const jobIdentity = () => ({
    provider: runtime.identity?.provider ?? null,
    model: runtime.identity?.model ?? null,
    profile: route.profile.slug,
    endpoint: runtime.identity?.endpoint ?? route.profile.endpoint ?? null,
    // Why that profile (issue #107): queryable after the fact, and what the
    // status-bar chip shows again after a reload.
    difficulty: route.difficulty,
    routeSource: route.source,
  });
  // Audit (STH-51): the normalized runtime identity is the effective
  // provider/model of this job — the same value stamped on the job row at
  // the terminal (jobIdentity). resumeSession null at depth > 0 is the
  // receipt that a dispatched sub-agent starts a FRESH context: nothing
  // but the task text crosses the boundary; there is no shared chat history.
  log.info('job_start', {
    jobId: job.id, agent: agent.slug, projectId: Number(projectId), userId,
    depth, parentJobId,
    provider: runtime.identity?.provider ?? null,
    model: runtime.identity?.model ?? null,
    profile: route.profile.slug, routeSource: route.source, difficulty: route.difficulty,
    endpoint: runtime.identity?.endpoint ?? route.profile.endpoint ?? null,
    resumeSession: sessionId, seeding, compose,
    docType: docType?.slug ?? null, dataSources: dataSources.length,
  });
  // Routing diagnostics on the job row from the start (issue #112): a
  // running job already shows which profile/provider/model/endpoint it is
  // on; the terminal stamps the same identity again with the usage.
  await updateJob(job.id, jobIdentity());
  // Tell the UI which model this job runs on and why (status-bar chip): the
  // visible check on whether dispatchers pick sensible difficulties.
  channel.push({
    type: 'model', agent: agent.slug, jobId: job.id, depth,
    model: {
      profile: route.profile.slug,
      provider: runtime.identity?.provider ?? null,
      model: runtime.identity?.model ?? null,
      source: route.source,
      difficulty: route.difficulty,
    },
  });

  const systemPrompt = buildSystemPrompt(agent, projectDir, orgAddition, docType, dataSources);
  const prompt = await withProjectMemory(buildPrompt(input, taskContext), {
    agent, projectId, job, input, chatId, sessionId, continuation: state.continuation, seeding,
  });

  // Product-side usage in effective (budget/job) terms; the runtime's
  // canonical usage is disjoint-component and is converted per turn.
  const usage = { inputTokens: 0, outputTokens: 0 };
  // Last turn's prompt size (input + cache read/write) — what the session
  // actually carries forward. Distinct from usage.inputTokens, which sums
  // across turns (cache reads re-counted each turn) and only measures cost.
  let lastContextTokens = 0;

  // The org-budget ledger figure for this job so far (issue #110).
  const weightedTokens = (u = usage) => Math.round((u.inputTokens + u.outputTokens) * ledgerWeight);

  // Close out an aborted run (issue #136). Every abort keeps the partial
  // record (issue #109) and the usage so far; a stop the USER asked for also
  // gets a `cancelled` terminal carrying the provider session and the
  // record, so the user's next message resumes the conversation where it
  // stopped instead of starting cold. A disconnect has nobody listening and
  // a budget cutoff already pushed its own terminal.
  const finishCancelled = async (outcomeUsage) => {
    const jobTokens = outcomeUsage
      ? { inputTokens: effectiveInputTokens(outcomeUsage), outputTokens: outcomeUsage.outputTokens ?? usage.outputTokens }
      : { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens };
    const fields = {
      inputTokens: jobTokens.inputTokens,
      outputTokens: jobTokens.outputTokens,
      weightedTokens: weightedTokens(jobTokens),
      contextTokens: lastContextTokens,
      continuation: state.continuation ?? null,
    };
    const reason = state.cancelReason;
    if (reason === 'user') {
      // The stop request already marked the row; this stamps the identity
      // and usage on it (status again, in case a retry landed 'running').
      await updateJob(job.id, { status: 'cancelled', cancelReason: 'user', ...fields, ...jobIdentity() }).catch(() => {});
      await syncChat();
      await announceTerminal('idle');
      log.info('job_end', {
        jobId: job.id, agent: agent.slug, depth, status: 'cancelled', reason: 'user',
        contextTokens: lastContextTokens, inputTokens: jobTokens.inputTokens,
        outputTokens: jobTokens.outputTokens, budgetUsed: Math.round(budget.used),
      });
      channel.push({
        type: 'cancelled', agent: agent.slug, jobId: job.id, depth,
        sessionId: state.sessionId,
        continuation: state.continuation ?? null,
        budget: budgetSnapshot(budget),
        message: 'Stopped.',
      });
      return;
    }
    if (ACCESS_REVOKED_REASONS.has(reason) || reason === 'deadline') {
      // Stopped by the run gate (issue #118): the row carries the reason,
      // the client gets a terminal it can render, and a deadline — like a
      // budget pause — leaves a hand-off note so the user can continue.
      await updateJob(job.id, { status: 'cancelled', cancelReason: reason, ...fields, ...jobIdentity() }).catch(() => {});
      await syncChat();
      await announceTerminal('idle');
      log.info('job_end', {
        jobId: job.id, agent: agent.slug, depth, status: 'cancelled', reason,
        contextTokens: lastContextTokens, inputTokens: jobTokens.inputTokens,
        outputTokens: jobTokens.outputTokens, budgetUsed: Math.round(budget.used),
      });
      if (reason === 'deadline') {
        const handoff = depth === 0 ? await writeBudgetHandoff(job, agent, projectId) : null;
        channel.push({
          type: 'error', agent: agent.slug, jobId: job.id, depth, reason: 'deadline_exceeded',
          sessionId: state.sessionId, handoff, continuation: state.continuation ?? null,
          message: deadlineExceededMessage(), budget: budgetSnapshot(budget),
        });
      } else {
        channel.push({
          type: 'error', agent: agent.slug, jobId: job.id, depth, reason: 'access_revoked',
          message: ACCESS_REVOKED_MESSAGE, budget: budgetSnapshot(budget),
        });
      }
      return;
    }
    await updateJob(job.id, { ...fields, ...(reason && reason !== 'budget' ? { cancelReason: reason } : {}) }).catch(() => {});
    await syncChat();
    // A budget cutoff already announced 'paused' with its own terminal.
    if (reason !== 'budget') await announceTerminal('idle');
    log.info('job_end', {
      jobId: job.id, agent: agent.slug, depth, status: reason === 'budget' ? 'error' : 'cancelled',
      reason: reason ?? 'cancelled', contextTokens: lastContextTokens,
      inputTokens: jobTokens.inputTokens, outputTokens: jobTokens.outputTokens, budgetUsed: Math.round(budget.used),
    });
  };

  // Transient provider failures (rate limit / overload / 5xx / network) are
  // upstream and stateless: retry the turn with exponential backoff before
  // giving up, resuming the session so completed turns aren't re-run
  // (story 029). The adapter normalizes provider errors; the retry policy,
  // the client-facing 'notice', and the session bookkeeping are Kuhn's.
  // (A turn that half-streamed before the failure re-streams on resume — a
  // rare cosmetic doubling; the common case is a failure before any output.)
  const retry = config.agent.retry;
  // The prompt the attempts send. The fresh-session fallback below (issue
  // #109) swaps in the hand-off-wrapped prompt for the rest of the task.
  let turnInput = prompt;
  // Transient-failure retries so far (story 029) — NOT the attempt count:
  // the session fallback restarts the request and resets it.
  let retries = 0;
  // The fallback is taken at most once per task: a fresh session has no
  // session to lose, so a second session_not_found is a real failure.
  let sessionRecovered = false;
  for (;;) {
    // Control point 1 (issue #118 §5): a cancel, revocation or deadline that
    // landed between attempts is honoured before the next provider call.
    if (await gate('turn')) {
      await finishCancelled(null);
      return;
    }
    const outcome = await runTurnLoop(runtime, {
      input: turnInput,
      systemPrompt,
      signal: state.controller.signal,
      resume: state.sessionId,
      continuation: state.continuation,
      // The product's explicit retry flag (STH-47): attempts after the
      // first retry the same logical request over the failed attempt's
      // canonical record — the adapters must not re-append its input.
      retry: retries > 0,
    }, { agent, job, conversation, channel, budget, costRatio, usage, userId, state, gate });

    if (outcome.kind === 'done') {
      if (outcome.continuation) state.continuation = outcome.continuation;
      if (state.controller?.signal.aborted) {
        // The product aborted this turn (budget cutoff, consumer disconnect,
        // or a user stop) and the adapter's done terminal raced the abort
        // (the final message completed before the abort landed). The
        // abort wins: the job already carries the abort status and the
        // client already got the abort event — a done terminal would
        // overwrite both. A user stop still gets its own terminal.
        await finishCancelled(outcome.usage ?? null);
        return;
      }
      const doneUsage = outcome.usage ?? {};
      const productUsage = {
        inputTokens: effectiveInputTokens(doneUsage),
        outputTokens: doneUsage.outputTokens ?? usage.outputTokens,
      };
      await updateJob(job.id, {
        status: 'done',
        inputTokens: productUsage.inputTokens,
        outputTokens: productUsage.outputTokens,
        weightedTokens: weightedTokens(productUsage),
        contextTokens: lastContextTokens,
        ...jobIdentity(),
        // Persist the canonical record so a follow-up (and a rollback to
        // another runtime) can resume provider-neutrally (STH-47).
        continuation: state.continuation ?? null,
      });
      await syncChat();
      await announceTerminal('idle');
      recordRunOutcome({ job, agent, projectId, userId, depth, state });
      log.info('job_end', {
        jobId: job.id, agent: agent.slug, depth, status: 'done',
        contextTokens: lastContextTokens, inputTokens: productUsage.inputTokens,
        outputTokens: productUsage.outputTokens,
        budgetUsed: Math.round(budget.used),
      });
      channel.push({
        type: 'done', agent: agent.slug, jobId: job.id, sessionId: state.sessionId,
        usage: productUsage,
        context: { tokens: lastContextTokens, window: state.contextWindow ?? config.agent.contextWindow },
        budget: budgetSnapshot(budget),
        continuation: state.continuation ?? null,
      });
      return;
    }

    const perr = outcome.error;

    // The provider no longer holds the session this attempt asked to resume
    // (issue #109) — typically one the budget cutoff interrupted (the
    // client hands the same id back with the user's next message). Never
    // hand a dead id to the provider again: continue in a FRESH session
    // that receives Kuhn's own transcript of the dead one as a hand-off.
    // The failed attempt's record is discarded — it is just this input.
    if (perr.code === 'session_not_found' && state.sessionId && !sessionRecovered && !state.controller.signal.aborted) {
      const deadSession = state.sessionId;
      sessionRecovered = true;
      const caps = config.agent.sessionHandoff;
      let transcript = null;
      try {
        transcript = await getSessionTranscript(deadSession, { limit: caps.maxMessages });
      } catch (err) {
        // A transcript lookup failure degrades the hand-off to a bare
        // note; it must not turn a recoverable resume into a failed job.
        log.warn('session_transcript_failed', { jobId: job.id, agent: agent.slug, deadSession, err });
      }
      turnInput = renderSessionHandoff({ transcript, input: prompt, ...caps });
      state.sessionId = null;
      state.continuation = null;
      // The dead id must not be handed back by ANOTHER tab either.
      await syncChat();
      retries = 0;
      log.warn('session_fallback', {
        jobId: job.id, agent: agent.slug, depth, deadSession,
        transcriptMessages: transcript?.messages?.length ?? 0,
        priorJobId: transcript?.job?.id ?? null, priorError: transcript?.job?.error ?? null,
        err: perr,
      });
      channel.push({
        type: 'notice',
        agent: agent.slug,
        jobId: job.id,
        reason: 'session_reconstructed',
        message: transcript?.messages?.length
          ? 'The previous session could not be resumed; continuing in a fresh session from Kuhn\'s transcript of it.'
          : 'The previous session could not be resumed and no transcript was found; continuing in a fresh session.',
      });
      continue;
    }

    if (outcome.continuation) state.continuation = outcome.continuation;

    if (perr.code === 'cancelled') {
      // The budget cutoff already pushed its own error event; the disconnect
      // teardown marked the job cancelled; a user stop (issue #136) gets the
      // `cancelled` terminal below. The run is over — but the partial record
      // is kept (issue #109), like every other terminal: it is what a
      // provider-neutral follow-up resumes from.
      await finishCancelled(outcome.usage ?? null);
      return;
    }

    if (perr.retryable && retries < retry.maxAttempts) {
      retries += 1;
      const delay = backoffDelay(retries, retry);
      log.warn('provider_retry', {
        jobId: job.id, agent: agent.slug, attempt: retries,
        maxAttempts: retry.maxAttempts, nextRetryMs: delay, err: perr,
      });
      channel.push({
        type: 'notice',
        agent: agent.slug,
        jobId: job.id,
        reason: 'provider_overloaded',
        attempt: retries,
        maxAttempts: retry.maxAttempts,
        nextRetryMs: delay,
        message: `Model provider is busy (attempt ${retries}/${retry.maxAttempts}); retrying in ${Math.round(delay / 1000)}s…`,
      });
      await sleep(delay);
      continue; // next attempt resumes state.sessionId
    }

    // Terminal failure. Provider failures (the PROVIDER_ERROR_CODES
    // vocabulary) keep the provider's own message; the retryable ones that
    // exhausted the budget get the story-029 friendly explanation. Turn
    // terminations (max_turns, …) render as "Agent task stopped: <reason>".
    const providerFailure = PROVIDER_ERROR_CODES.has(perr.code);
    const reason = providerFailure ? perr.message : perr.code.replaceAll('_', ' ');
    const message = perr.retryable
      ? OVERLOADED_TERMINAL_MESSAGE
      : (providerFailure ? perr.message : `Agent task stopped: ${reason}`);
    const jobTokens = outcome.usage
      ? {
          inputTokens: effectiveInputTokens(outcome.usage),
          outputTokens: outcome.usage.outputTokens ?? usage.outputTokens,
        }
      : { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens };
    await updateJob(job.id, {
      status: 'error',
      error: reason,
      inputTokens: jobTokens.inputTokens,
      outputTokens: jobTokens.outputTokens,
      weightedTokens: weightedTokens(jobTokens),
      contextTokens: lastContextTokens,
      ...jobIdentity(),
      // The partial record too (STH-47): a chat retry after a terminal
      // failure resumes provider-neutrally instead of starting cold.
      continuation: state.continuation ?? null,
    });
    await syncChat();
    await announceTerminal('idle');
    log.error('job_end', {
      jobId: job.id, agent: agent.slug, depth, status: 'error', reason,
      contextTokens: lastContextTokens, inputTokens: jobTokens.inputTokens,
      outputTokens: jobTokens.outputTokens,
      budgetUsed: Math.round(budget.used),
    });
    channel.push({
      type: 'error', agent: agent.slug, jobId: job.id, message,
      ...(perr.retryable ? { reason: 'provider_overloaded', sessionId: state.sessionId } : {}),
      budget: budgetSnapshot(budget),
    });
    return;
  }

  /**
   * Consume one runtime turn, mapping the normalized runtime events onto the
   * product surface: the event channel (text_delta/text), the conversation
   * log (assistant rows + tool rows), and budget enforcement.
   *
   * @returns {Promise<{kind: 'done', usage: object} | {kind: 'error', error: object, usage: object|null, continuation: object|null}>}
   */
  async function runTurnLoop(runtime, turn, refs) {
    const { agent, job, conversation, channel, budget, costRatio, usage, userId, state } = refs;

    // Assistant-turn state for the conversation log. The assistant row is
    // written when the turn's usage event arrives — by then the full
    // assistant message (text + tool calls) is known — which preserves the
    // pre-seam DB row order (the assistant row before its tool rows). A turn
    // without a usage event is closed at the terminal.
    const turnLog = { open: false, text: null, calls: [], tokenCount: null };
    // Assistant logging is awaited at every close site: a DB/logging
    // failure must not silently coexist with a successfully completed job
    // (STH-47 review). It still lands in the historical row order — the
    // assistant row is written before its tool rows.
    const closeTurn = async () => {
      if (!turnLog.open) return;
      await logMessage({
        conversationId: conversation.id,
        role: 'assistant',
        content: turnLog.text,
        toolCalls: turnLog.calls.length > 0 ? turnLog.calls : null,
        tokenCount: turnLog.tokenCount,
        userId,
      });
      turnLog.open = false;
      turnLog.text = null;
      turnLog.calls = [];
      turnLog.tokenCount = null;
    };

    for await (const event of runtime.runTurn(turn)) {
      switch (event.type) {
        case 'provider': {
          if (event.sessionId && event.sessionId !== state.sessionId) {
            const priorSession = state.sessionId;
            state.sessionId = event.sessionId;
            // Record the session so a retry resumes it and a terminal
            // transient error can hand it back to a chat retry (story 029)
            // — on the chat too, so a crash mid-run loses nothing.
            await updateJob(job.id, { sessionId: event.sessionId });
            await syncChat();
            // Audit (STH-51): session initialization, sourced from the
            // normalized identity event — never provider message parsing.
            // Logged once per session id (#128 item 1): a retry or resume
            // that continues the same provider session is not a new
            // session, so it writes no second row. Runtimes without
            // provider sessions (Pi) simply emit no sessionId; their
            // identity is the job_start record.
            log.info('session_init', {
              jobId: job.id, agent: agent.slug, depth, sessionId: event.sessionId,
              freshContext: priorSession == null,
              provider: runtime.identity?.provider ?? null,
            });
          }
          // The adapter's declared model context window (e.g. Pi's model
          // metadata) is the live meter's denominator when present (STH-52);
          // otherwise the operator-configured default applies.
          const declaredWindow = event.capabilities?.contextWindow;
          if (typeof declaredWindow === 'number' && Number.isFinite(declaredWindow)) {
            state.contextWindow = declaredWindow;
          }
          break;
        }
        case 'text_delta':
          channel.push({ type: 'text_delta', agent: agent.slug, content: event.content });
          break;
        case 'text':
          // The full turn still follows the token-level deltas as a single
          // 'text' event (the chat UI replaces accumulated deltas with it).
          if (!turnLog.open) turnLog.open = true;
          turnLog.text = event.content;
          state.lastText = event.content;
          channel.push({ type: 'text', agent: agent.slug, content: event.content });
          break;
        case 'tool_call': {
          // File events for write_file/edit_file are pushed by the tool
          // executors themselves (STH-44) — they alone know whether a write
          // landed on disk or as a proposal, and a failed write emits nothing.
          turnLog.open = true;
          turnLog.calls.push({ id: event.id, name: event.name, input: event.arguments ?? {} });
          // Audit (STH-51): the neutral Kuhn tool name — MCP-qualified
          // names never leave the adapters (STH-47 review A).
          const callArgs = event.arguments ?? {};
          log.info('tool_use', {
            jobId: job.id, agent: agent.slug,
            tools: [{
              name: event.name,
              ...(callArgs.path ? { path: callArgs.path } : {}),
              ...(callArgs.agent_slug ? { agent_slug: callArgs.agent_slug } : {}),
            }],
          });
          break;
        }
        case 'usage': {
          const u = event.usage;
          const effectiveIn = effectiveInputTokens(u);
          const out = u.outputTokens ?? 0;
          budget.used += (effectiveIn + out) * costRatio;
          usage.inputTokens += effectiveIn;
          usage.outputTokens += out;
          lastContextTokens = effectiveIn;
          turnLog.tokenCount = u.outputTokens ?? null;
          await closeTurn();
          // Keep the spend ledger live per turn (issue #110): a concurrent
          // run by the same user sees this one's spend, and a crash keeps it.
          await updateJob(job.id, {
            inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, weightedTokens: weightedTokens(),
            // The tree's budget lives on the root row (issue #118 §10).
            ...(depth === 0 ? { budgetUsed: Math.round(budget.used) } : {}),
          });
          if (depth > 0 && state.rootJobId != null) {
            await updateJob(state.rootJobId, { budgetUsed: Math.round(budget.used) }).catch(() => {});
          }
          // Per-agent context-window state (STH-51): what the model context
          // carried into this turn (the turn's effective input tokens) —
          // the same figure the UI meter receives on the channel below.
          log.info('context_state', {
            jobId: job.id, agent: agent.slug, sessionId: state.sessionId, depth,
            contextTokens: effectiveIn, turnOutputTokens: out,
            budgetUsed: Math.round(budget.used), budgetLimit: budget.limit,
          });
          // Live per-agent context meter (STH-52); sub-agent events reach the
          // client via dispatch forwarding, tagged with the child's slug.
          channel.push({
            type: 'context', agent: agent.slug, jobId: job.id,
            context: { tokens: effectiveIn, window: state.contextWindow ?? config.agent.contextWindow },
          });
          // A grace margin lets an in-flight task overshoot the per-task
          // budget so the current piece of work can finish instead of being
          // cut off abruptly. An org budget (scope user/project) is a limit:
          // no grace beyond the turn that crossed it.
          const grace = (budget.scope ?? 'task') === 'task' ? config.agent.budgetGrace : 1;
          if (budget.used > budget.limit * grace) {
            log.warn('budget_exceeded', {
              jobId: job.id, agent: agent.slug, depth, scope: budget.scope ?? 'task',
              budgetUsed: Math.round(budget.used), budgetLimit: budget.limit,
            });
            await updateJob(job.id, {
              status: 'error',
              error: BUDGET_EXCEEDED_ERROR,
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
              weightedTokens: weightedTokens(),
              contextTokens: lastContextTokens,
              // Whose budget and when it resets (#129 item 3): what the
              // live event carries, kept on the row so the pause card a
              // reload rebuilds says the same thing.
              pause: budget.scope && budget.scope !== 'task'
                ? { scope: budget.scope, period: budget.period, resetsAt: budget.resetsAt }
                : { scope: 'task' },
            });
            state.cancelReason = 'budget';
            state.controller.abort();
            // The paused session stays on the chat: a resume (or the user's
            // next message from any tab) continues this exact conversation.
            await syncChat();
            await announceTerminal('paused');
            // Hand-off before the pause (issue #110). The interrupted agent
            // cannot write its own note — its turn was just aborted — so one
            // is distilled from Kuhn's record of the conversation (the turn
            // above is already logged) and stored on the job for the resume.
            // Top-level runs only: a sub-agent's cutoff surfaces through the
            // parent's own cutoff on its next turn, and the note is about the
            // user's task, not the dispatched piece of it.
            let handoff = null;
            if (depth === 0) {
              channel.push({
                type: 'notice', agent: agent.slug, jobId: job.id, reason: 'budget_reached',
                message: 'Token budget reached — pausing and writing a hand-off note…',
              });
              handoff = await writeBudgetHandoff(job, agent, projectId);
            }
            channel.push({
              type: 'error',
              agent: agent.slug,
              jobId: job.id,
              reason: 'budget_exceeded',
              // The provider session is recorded so a resume continues this
              // exact conversation (with a fresh budget) instead of starting
              // over; the hand-off note is what the resume hands the agent.
              sessionId: state.sessionId,
              handoff,
              message: budgetExceededMessage(budget),
              budget: budgetSnapshot(budget),
              ...(budget.scope && budget.scope !== 'task' ? { period: budget.period, resetsAt: budget.resetsAt } : {}),
            });
          }
          // Control point 2 (issue #118 §5): each provider turn boundary. A
          // tripped gate aborts the controller; the adapter then closes the
          // turn with its cancelled terminal and finishCancelled reports it.
          if (!state.controller.signal.aborted) await refs.gate('turn');
          break;
        }
        case 'tool_result':
          // Tool results echoed back into the loop. The normalized content
          // is the complete block array — persisted in full (text blocks
          // joined; a result without text blocks as JSON), never reduced to
          // content[0].text.
          await logMessage({
            conversationId: conversation.id,
            role: 'tool',
            content: toolResultText(event.content),
            toolCallId: event.id,
            userId,
            isError: event.isError === true, // audit trail (issue #42)
          });
          if (event.isError === true) {
            // Audit (STH-51): the normalized tool_result event marks the
            // failure for both runtimes identically.
            log.warn('tool_error', { jobId: job.id, agent: agent.slug, toolUseId: event.id });
          }
          break;
        case 'done':
          await closeTurn();
          return { kind: 'done', usage: event.usage, continuation: event.continuation ?? null };
        case 'error':
          await closeTurn();
          return { kind: 'error', error: event.error, usage: event.usage ?? null, continuation: event.continuation ?? null };
        default:
          break;
      }
    }
    // The runtime is contractually obliged to end with exactly one terminal
    // event; a stream that ends without one is a contract violation.
    await closeTurn();
    return {
      kind: 'error',
      error: normalizeProviderError(new Error('agent runtime stream ended without a terminal event')),
      usage: null,
      continuation: state.continuation,
    };
  }
}

// Exponential backoff with full jitter, capped at retry.maxDelayMs (story 029).
function backoffDelay(attempt, { baseDelayMs, maxDelayMs }) {
  const ceil = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
  return Math.round(ceil * (0.5 + Math.random() * 0.5));
}

function sleep(ms) {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

const PERIOD_ADJECTIVE = { day: 'daily', week: 'weekly', month: 'monthly' };

/**
 * The budget figures a client sees. A per-task budget reports root-tier
 * tokens (story 020); a run capped by an org budget reports ledger units —
 * the ones the owner configured — by converting with the root's weight.
 */
function budgetSnapshot(budget) {
  const scope = budget.scope ?? 'task';
  const w = scope === 'task' ? 1 : (budget.ledgerWeight ?? 1);
  return { used: Math.round(budget.used * w), limit: Math.round(budget.limit * w), scope };
}

function budgetExceededMessage(budget) {
  const scope = budget.scope ?? 'task';
  if (scope === 'task') {
    return `Token budget exceeded (${Math.round(budget.used)} > ${budget.limit} ${budget.baseWeight}×-weighted tokens). Task paused.`;
  }
  const owner = scope === 'user' ? 'Your' : 'This project\'s';
  const { used, limit } = budgetSnapshot(budget);
  return `${owner} ${PERIOD_ADJECTIVE[budget.period] ?? budget.period} token budget is used up (${used} of the remaining ${limit} tokens); task paused. It resets ${resetPhrase(budget.resetsAt)}, or an organization owner can reset it.`;
}

function deadlineExceededMessage() {
  const hours = config.agent.runMaxMs / 3600000;
  const bound = Number.isFinite(hours) ? `${Number.isInteger(hours) ? hours : hours.toFixed(1)}-hour` : 'wall-clock';
  return `This run reached its ${bound} time limit and was paused. Your work is saved; say what to do next to continue from here.`;
}

function budgetExhaustedMessage(bound, period) {
  const owner = bound.scope === 'user' ? 'Your' : 'This project\'s';
  return `${owner} ${PERIOD_ADJECTIVE[period] ?? period} token budget is used up (${bound.used} of ${bound.limit} tokens), so the task was not started. It resets ${resetPhrase(bound.resetsAt)}, or an organization owner can reset it.`;
}

function resetPhrase(iso) {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? 'at the start of the next period' : `at ${at.toISOString().replace('T', ' ').slice(0, 16)} UTC`;
}

/**
 * Capture and persist the budget-pause hand-off note (issue #110). Best
 * effort: a failed or slow capture (the model call is bounded by
 * config.handoff.timeoutMs) degrades to no note — the pause itself must
 * never fail because the note did.
 * @returns {Promise<string|null>} the note, or null
 */
async function writeBudgetHandoff(job, agent, projectId) {
  const timeoutMs = config.handoff.timeoutMs;
  let timer = null;
  try {
    const { handoff } = await Promise.race([
      captureBudgetHandoff(projectId, agent.slug),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`hand-off capture timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
    if (handoff) await updateJob(job.id, { handoff });
    log.info('budget_handoff', { jobId: job.id, agent: agent.slug, captured: Boolean(handoff), chars: handoff?.length ?? 0 });
    if (handoff) recordHandoffMemory({ job, agent, projectId, handoff });
    return handoff ?? null;
  } catch (err) {
    log.warn('budget_handoff_failed', { jobId: job.id, agent: agent.slug, err });
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Approximate model price ratio for budget weighting (story 020). A model
// profile carries its own cost_weight (issue #107; deployment profiles derive
// theirs from AGENT_MODEL_WEIGHTS by model-id substring, "claude-haiku-4-5" →
// weights.haiku); anything else falls back to that substring match.
function modelCostWeight(profile) {
  if (typeof profile?.cost_weight === 'number' && profile.cost_weight > 0) return profile.cost_weight;
  const weights = config.agent.modelWeights;
  const id = (profile?.model_id ?? '').toLowerCase();
  for (const [key, weight] of Object.entries(weights)) {
    if (key !== 'default' && id.includes(key)) return weight;
  }
  return weights.default;
}

// The top model tier's weight — the unit of the org-budget ledger (issue #110).
function topModelWeight() {
  return Math.max(...Object.values(config.agent.modelWeights), 1);
}

// Product accounting (story 020): budgets and job figures count cached input
// as input. The canonical runtime usage keeps the cache components disjoint,
// so fold them in here.
function effectiveInputTokens(usage) {
  return (usage?.inputTokens ?? 0)
    + (usage?.cacheReadTokens ?? 0)
    + (usage?.cacheWriteTokens ?? 0);
}

/**
 * Append the project-memory section to a run's prompt (issue #150, spec §6).
 * Agents without the grant (help) and seeding runs (fixed prompts, empty
 * memory) get the prompt untouched. A run that resumes a session gets only
 * the entries created since the chat's previous run started. Never fails
 * the run: a memory error degrades to no section.
 */
async function withProjectMemory(prompt, { agent, projectId, job, input, chatId, sessionId, continuation, seeding }) {
  if (seeding || !Array.isArray(agent.tools) || !agent.tools.includes('project_memory')) return prompt;
  try {
    const resumed = Boolean(sessionId || continuation);
    const since = resumed ? await getPriorRunStartedAt({ jobId: job.id, chatId, sessionId }) : null;
    const section = buildMemorySection(projectId, { taskText: input, since, agent: agent.slug, jobId: job.id });
    log.info('memory_inject', {
      jobId: job.id, agent: agent.slug, projectId: Number(projectId), delta: resumed, since,
      chars: section?.length ?? 0,
    });
    return section ? `${prompt}\n\n${section}` : prompt;
  } catch (err) {
    log.warn('memory_inject_failed', { jobId: job.id, agent: agent.slug, err });
    return prompt;
  }
}

/**
 * Deterministic write 2 (issue #150, spec §5): a top-level run that executed
 * at least one tool with product-side effects leaves its final text as a
 * task_state entry. Read-only turns leave nothing. Dispatched children are
 * recorded by the dispatcher (tools/interaction.js), with the child's job.
 */
function recordRunOutcome({ job, agent, projectId, userId, depth, state }) {
  if (depth !== 0 || !(state.mutations > 0) || !state.lastText?.trim()) return;
  try {
    rememberMemory(projectId, {
      kind: 'task_state', key: `run:${job.id}`, body: state.lastText, tags: [agent.slug, 'run'],
      sourceAgent: agent.slug, userId, jobId: job.id, auto: true, truncate: true,
    });
  } catch (err) {
    log.warn('memory_write_failed', { jobId: job.id, agent: agent.slug, where: 'run_outcome', err });
  }
}

/** Deterministic write 5 (issue #150, spec §5): the pause hand-off, findable by any agent that resumes the project. */
function recordHandoffMemory({ job, agent, projectId, handoff }) {
  try {
    rememberMemory(projectId, {
      kind: 'task_state', key: `handoff:${job.id}`, body: handoff, tags: [agent.slug, 'handoff'],
      sourceAgent: agent.slug, userId: job.user_id ?? null, jobId: job.id, auto: true, truncate: true,
    });
  } catch (err) {
    log.warn('memory_write_failed', { jobId: job.id, agent: agent.slug, where: 'handoff', err });
  }
}

function buildSystemPrompt(agent, projectDir, orgAddition = null, docType = null, dataSources = []) {
  const parts = [
    agent.system_prompt,
    '',
    '## Runtime environment',
    `You are running as the "${agent.slug}" agent inside the Kuhn writing tool.`,
    `Your project workspace is ${projectDir}.`,
  ];
  // Agents without file grants (the help agent, issue #170) get no file-tool
  // instructions — naming tools they do not have only invites hallucinated calls.
  if (!Array.isArray(agent.tools) || agent.tools.includes('file_read')) {
    parts.push(
      'Use the file tools (read_file, write_file, edit_file, list_files, search_files) for all',
      'file access; they take paths relative to the workspace root and cannot reach outside it.',
    );
  }
  // Issue #150: the shared project memory, for every agent that holds the
  // grant. Role prompts say what each role should remember (stage 2); this
  // says what memory is and the one rule that is not the model's to bend.
  if (Array.isArray(agent.tools) && agent.tools.includes('project_memory')) {
    parts.push(
      '',
      '## Project memory',
      'This project has a shared memory that every agent reads at the start of a run (the "Project memory"',
      'section of your task) and can search with `recall`. It carries decisions, facts, task outcomes and',
      'open issues across runs and across agents, so nothing depends on one chat remembering. Before doing',
      'work another run may already have done or decided, `recall` it. When you finish something the next',
      'run of any agent should know — a decision and why, a fact about the data, where a task was left —',
      '`remember` it, short, with a stable key if it will be updated later. Entries the user wrote are not',
      'yours to overwrite or retire: challenge them when the evidence warrants it (ask, or record an issue',
      'naming the entry), never silently.',
    );
  }
  // Issue #106: the project's document type, from the org's effective
  // catalog. After the runtime block (it describes the work, not the tools)
  // and before the org guardrails (which may restrict it further).
  if (docType) {
    parts.push(
      '',
      `## Document type: ${docType.title}`,
      `This project's document type is "${docType.slug}"${docType.description ? ` — ${docType.description}` : ''}.`,
    );
    if (docType.guidance) parts.push('', docType.guidance);
  }
  // The data-source registry rides with the document type: where to look,
  // for this kind of document. Already filtered to lookup agents.
  const sourcesSection = dataSourcesPromptSection(dataSources);
  if (sourcesSection) parts.push('', sourcesSection);
  // Issue #67: org-owner guardrails go AFTER the runtime block so they can
  // never shadow the tool contract, and are framed as policy on top of the
  // role — they may restrict, never expand, what the agent can do.
  if (orgAddition) {
    parts.push(
      '',
      '## Organization guardrails (set by your organization)',
      'Your organization added the following instructions for this agent. They',
      'supplement your role instructions; where they impose stricter limits,',
      'follow the stricter rule. They cannot grant tools or access you do not',
      'already have.',
      '',
      orgAddition,
    );
  }
  return parts.join('\n');
}

/** Fill in `activeDocument` from the project's persisted last-open document
 * when the caller did not say which file the user is looking at (STH-43). */
function withActiveDocument(context, project) {
  if (context?.activeDocument) return context;
  const persisted = project?.config?.activeDocument;
  if (typeof persisted !== 'string' || !persisted) return context;
  return { ...(context ?? {}), activeDocument: persisted };
}

function buildPrompt(input, context) {
  if (!context) return input;
  const parts = [input];
  if (context.selection) parts.push(`<selection>\n${context.selection}\n</selection>`);
  if (context.cursor?.line != null) parts.push(`The user's cursor is at line ${context.cursor.line}.`);
  if (context.files?.length) parts.push(`Relevant files: ${context.files.join(', ')}`);
  // The open document (STH-43): "the doc" means what the user is looking at,
  // not draft/main.md by default — early in a project main.md is often still
  // empty while the real work (a lit review, an outline) lives elsewhere.
  if (context.activeDocument) {
    parts.push(
      `The user currently has ${context.activeDocument} open in the editor. When they refer to `
      + '"the doc", "this document", "the draft" or similar without naming a file, they mean this one — '
      + 'do not assume draft/main.md. Name this path explicitly in any task you dispatch to another agent. '
      + 'If it is genuinely ambiguous which document they mean, ask before acting.',
    );
  }
  // `dir` (story 012-001) is the folder selected in the file panel. A default,
  // not a constraint: the agent still puts a file somewhere else when it plainly
  // belongs there. The client only ever sends a folder inside draft/ — see
  // webapp/src/chat.ts `draftTargetContext` for why that restriction exists.
  if (context.dir) parts.push(`Unless a file clearly belongs elsewhere, create new files in ${context.dir}/.`);
  return parts.join('\n\n');
}
