import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { createContinuation, validateContinuation } from './provider-runtime/continuation.js';

// --- Mocks -----------------------------------------------------------------

// sdkState.generator (when set) replaces the canned message playback — used
// to simulate the SDK executing a blocking tool call mid-stream.
const sdkState = { messages: [], generator: null, interrupt: vi.fn(async () => {}) };

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: vi.fn(() => {
    const iterator = sdkState.generator
      ? sdkState.generator()
      : (async function* () {
          for (const m of sdkState.messages) yield m;
        })();
    iterator.interrupt = sdkState.interrupt;
    return iterator;
  }),
  tool: (name, description, schema, handler) => ({ name, description, schema, handler }),
  createSdkMcpServer: vi.fn((cfg) => ({ type: 'sdk', name: cfg.name })),
}));

// Strict seam tests drive the product seam with a scripted AgentRuntime that
// emits the normalized contract directly (no provider adapter in between);
// every other test falls through to the real factory (the real Claude
// adapter on the mocked SDK above).
const mockSeam = { runtime: null };
vi.mock('./provider-runtime/factory.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    createAgentRuntime: (options) =>
      mockSeam.runtime ?? actual.createAgentRuntime(options),
  };
});

// Model routing (issue #107): the route store is covered in
// db/model-profiles.test.js and the selection rule in model-routing.test.js;
// here every task resolves to the deployment default for its agent's model
// (pre-#107 behavior) unless a test scripts a route.
const routeState = { profile: null, credential: null };
vi.mock('./model-routing.js', async (importOriginal) => {
  const actual = await importOriginal();
  const weights = { haiku: 1, sonnet: 3, opus: 5, default: 5 };
  const weightFor = (model) => {
    const id = (model ?? '').toLowerCase();
    for (const [key, weight] of Object.entries(weights)) if (key !== 'default' && id.includes(key)) return weight;
    return weights.default;
  };
  return {
    ...actual,
    resolveRoute: vi.fn(({ agent, difficulty }) => ({
      profile: routeState.profile ?? {
        slug: `deployment-${agent.model ?? 'default'}`, provider: 'anthropic', model_id: agent.model ?? null,
        endpoint: 'https://api.anthropic.com', capabilities: { tools: true, input: ['text'] },
        credential: { kind: 'deployment', secret: null }, cost_weight: weightFor(agent.model), enabled: true, managed: true,
      },
      source: routeState.profile ? 'org' : 'deployment',
      difficulty: actual.normalizeDifficulty(difficulty),
      routes: [],
    })),
    resolveCredential: vi.fn(() => routeState.credential ?? {}),
  };
});

// Org budgets (issue #110, parts 3–4): the ledger SQL is covered in
// db/org-budgets.test.js; here the resolution is scripted per test.
const orgBudgetState = { user: null, project: null };
vi.mock('../db/org-budgets.js', () => ({
  resolveBudgets: vi.fn(() => ({
    period: 'month',
    window: { start: '2026-09-01T00:00:00.000Z', end: '2026-10-01T00:00:00.000Z' },
    user: orgBudgetState.user,
    project: orgBudgetState.project,
  })),
}));

// Budget-pause hand-off (issue #110): the model call lives in handoff.js and
// is covered there; here it is scripted per test.
const handoffState = { note: 'Was drafting §2; next: cite Smith 2024.', fail: false };
vi.mock('./handoff.js', () => ({
  captureBudgetHandoff: vi.fn(async () => {
    if (handoffState.fail) throw new Error('capture boom');
    return { handoff: handoffState.note };
  }),
}));

// Pin the agent config so tests don't depend on .env / defaults drifting
vi.mock('../config.js', () => ({
  config: {
    // db.js loads at import via the history module (story 008-002); keep it
    // in-memory and history itself inert in these tests.
    db: { path: ':memory:' },
    history: { enabled: false },
    agent: {
      tokenBudget: 250000,
      budgetGrace: 1.1,
      maxDispatchDepth: 2,
      contextWindow: 200000,
      questionTimeoutMs: 15 * 60 * 1000,
      // Concurrency caps (issue #113 item 5): passed to createJob, which is mocked.
      maxConcurrentRunsPerUser: 4,
      maxConcurrentRunsPerOrg: 16,
      model: undefined,
      modelWeights: { haiku: 1, sonnet: 3, opus: 5, default: 5 },
      // Zero delays so the backoff retry path (story 029) runs instantly in tests.
      retry: { maxAttempts: 3, baseDelayMs: 0, maxDelayMs: 0 },
      // Fresh-session hand-off caps (issue #109).
      sessionHandoff: { maxMessages: 400, maxChars: 60000, maxCharsPerMessage: 2000 },
    },
    // Budget-pause hand-off capture timeout (issue #110); the capture itself
    // is mocked below.
    handoff: { timeoutMs: 1000 },
    // read_file's PDF preamble names the extraction page cap (STH-54).
    ingest: { maxPdfPages: 200 },
    // The real project-events hub runs in these tests (the channel tee
    // publishes into it); subscribing to it needs this cap (story 012-002).
    projectEvents: { maxSubscribers: 25 },
  },
}));

vi.mock('../storage.js', () => ({
  resolveProjectDir: vi.fn(async (projectId) => `/projects/${projectId}`),
  readProjectFile: vi.fn(async () => Buffer.from('file body')),
  writeProjectFile: vi.fn(async () => ({ created: true })),
  listProjectTree: vi.fn(async () => []),
  searchProjectFiles: vi.fn(async () => []),
  moveProjectEntry: vi.fn(async () => ({})),
}));
// STH-54: read_file routes PDFs through sandboxed extraction; the sandbox
// substance is covered in ingest.test.js.
vi.mock('../ingest.js', () => ({ extractProjectPdfText: vi.fn(async () => 'extracted pdf text') }));
vi.mock('../db/agents.js', () => ({ getAgentWithTools: vi.fn() }));
vi.mock('../db/conversation.js', () => ({
  createConversation: vi.fn(async () => ({ id: 7 })),
  logMessage: vi.fn(async () => ({})),
  getSessionTranscript: vi.fn(async () => ({ messages: [], job: null })),
}));
// Issue #113: the chat store's SQL is covered in db/chats.test.js; here the
// runtime's calls into it are the contract.
vi.mock('../db/chats.js', () => ({
  startChatJob: vi.fn(async () => {}),
  recordChatRun: vi.fn(async () => {}),
}));
vi.mock('../db/jobs.js', () => ({
  createJob: vi.fn(async () => ({ id: 42 })),
  updateJob: vi.fn(async () => ({})),
  // Issue #118 stage 1: the run gate's persisted flag and the tree columns.
  getJob: vi.fn(async () => null),
  requestJobCancel: vi.fn(async () => 0),
  getCancelRequest: vi.fn(async () => null),
}));
// Issue #118 §8: the tenancy gate. Access holds unless a test revokes it.
vi.mock('../db/orgs.js', () => ({
  checkOrgAccess: vi.fn(async () => ({ ok: true, role: 'editor' })),
}));
vi.mock('../db/projects.js', () => ({
  updateProjectConfig: vi.fn(async () => ({})),
  getProject: vi.fn(async (id) => ({ id, org_id: 3 })),
}));
// Issue #106: per-type prompt guidance + save_project_config validation. By
// default every slug resolves (a bare catalog row); the default project row
// carries no project_type, so no "Document type" section appears unless a
// test says so.
vi.mock('../db/doc-types.js', () => ({
  resolveDocType: vi.fn((_org, slug) => (slug ? { slug, title: slug, description: null, guidance: '', source: 'catalog' } : null)),
  effectiveDocTypes: vi.fn(() => [{ slug: 'manuscript', title: 'Manuscript', description: null, source: 'catalog' }]),
}));
vi.mock('../db/data-sources.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, dataSourcesForDocType: vi.fn(() => []) };
});
vi.mock('../db/typst-templates.js', () => ({
  listCatalogTemplates: vi.fn(() => []),
  listOrgTemplates: vi.fn(() => []),
}));
// STH-61: theme discovery — the SQL substance lives in db/slide-themes.test.js.
vi.mock('../db/slide-themes.js', () => ({
  MARP_BUILTIN_THEMES: ['default', 'gaia', 'uncover'],
  listCatalogThemes: vi.fn(() => [
    { name: 'kuhn', title: 'Kuhn', description: 'clean academic', available: 1 },
    { name: 'gone', title: 'Gone', description: null, available: 0 },
  ]),
  listOrgThemes: vi.fn(() => [
    { name: 'acme', title: 'Acme', status: 'active' },
    { name: 'old', title: 'Old', status: 'disabled' },
  ]),
}));
// Same reason as file-activity.js: the real module imports db.js. The SQL
// substance is covered in db/org-agent-prompts.test.js.
vi.mock('../db/org-agent-prompts.js', () => ({ getOrgAgentPrompt: vi.fn(() => null) }));
// Issue #68b: the script library SQL is covered in db/org-scripts.test.js /
// db/script-runs.test.js; the sandbox mechanics in sandbox-script.test.js.
vi.mock('../db/org-scripts.js', () => ({
  getOrgScript: vi.fn(() => null),
  getScriptVersion: vi.fn(() => null),
  listOrgScripts: vi.fn(() => []),
}));
vi.mock('../db/script-runs.js', () => ({ recordScriptRun: vi.fn() }));
vi.mock('../db/org-secrets.js', () => ({
  getSecretValueForProject: vi.fn(() => null),
  listSecretNamesForProject: vi.fn(() => []),
  secretEnvName: (name) => `KUHN_SECRET_${name.toUpperCase().replace(/-/g, '_')}`,
}));
vi.mock('../sandbox.js', () => {
  class SandboxError extends Error {
    constructor(code, message) {
      super(message);
      this.name = 'SandboxError';
      this.code = code;
    }
  }
  return { SandboxError, RUNNABLE_LANGUAGES: ['r'], runScriptSandboxed: vi.fn() };
});
// Like file-activity.js above: the real module imports db.js, which needs a
// real config.db.path at import time (story 006-003).
vi.mock('../db/org-documents.js', () => ({
  searchOrgKnowledge: vi.fn(() => []),
  hasReadyOrgDocuments: vi.fn(() => true),
}));
vi.mock('../citations.js', () => ({
  DEFAULT_BIB_PATH: 'draft/references.bib',
  upsertCitation: vi.fn(async () => ({ key: 'k', created: true, bibtex: '@article{k}', path: 'draft/references.bib' })),
  addArxivReference: vi.fn(async () => ({ key: 'k', created: true, bibtex: '@misc{k}', path: 'draft/references.bib' })),
  addDoiReference: vi.fn(async () => ({ key: 'k', created: true, bibtex: '@article{k}', path: 'draft/references.bib' })),
  addManualReference: vi.fn(async () => ({ key: 'k', created: true, bibtex: '@misc{k}', path: 'draft/references.bib' })),
  verifyProjectReferences: vi.fn(async () => ({ total: 0, verified: 0, mismatches: 0, unverifiable: 0, results: [] })),
  updateReference: vi.fn(async () => ({ key: 'k', bibtex: '@article{k, year = {2024}}', path: 'draft/references.bib' })),
  removeReference: vi.fn(async () => ({ key: 'k', path: 'draft/references.bib' })),
  isDerivedBibPath: vi.fn(async () => false),
}));
// Keeps db.js (which needs a real config.db.path at import) out of this
// mocked-config suite; the SQL is covered in db/file-activity.test.js.
vi.mock('../db/file-activity.js', () => ({ migrateSeenPaths: vi.fn(), recordFileEvent: vi.fn() }));
// Same reason: the move seam's transactional rewrite is real SQL, covered in
// db/move-paths.test.js. project-events.js (deliberately NOT mocked here) is
// the module that calls applyMove (story 012-002).
vi.mock('../db/move-paths.js', () => ({
  applyMove: vi.fn((_projectId, from, to) => ({ from, to })),
  findPendingEditConflicts: vi.fn(() => []),
}));
// Suggestion-mode service (story 008-001): the real scope rule, mocked IO —
// the diff/apply/orchestration substance is covered in ../pending-edits.test.js.
vi.mock('../pending-edits.js', () => ({
  isSuggestionPath: (p) => typeof p === 'string' && p.split('/')[0] === 'draft',
  // STH-44: the real rule also proposes for EXISTING files outside draft/;
  // here it defaults to draft-only and tests widen it per case.
  isProposable: vi.fn(async (_projectId, p) => typeof p === 'string' && p.split('/')[0] === 'draft'),
  proposeEdit: vi.fn(async (_projectId, { path }) => ({ id: 1, path })),
  effectiveContent: vi.fn(async () => 'file body'),
  pendingProposalContent: vi.fn(() => null),
}));
// Same reason as file-activity.js: the real module imports db.js. The SQL
// substance (threads, replies, resolve) is covered in db/comments.test.js.
vi.mock('../db/comments.js', () => ({
  resolveQuote: vi.fn(() => null),
  createThread: vi.fn(),
  listThreads: vi.fn(() => []),
  addReply: vi.fn((_projectId, rootId, { body }) => ({ id: 90, path: 'draft/main.md', parentId: rootId, body })),
  setResolved: vi.fn(() => ({ id: 5, path: 'draft/main.md', resolvedAt: '2026-08-07T00:00:00Z' })),
}));

import { query as sdkQuery, createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk';
import { isProposable, proposeEdit, effectiveContent, pendingProposalContent } from '../pending-edits.js';
import { isDerivedBibPath, updateReference, removeReference } from '../citations.js';
import { searchOrgKnowledge, hasReadyOrgDocuments } from '../db/org-documents.js';
import { readProjectFile, writeProjectFile, moveProjectEntry } from '../storage.js';
import { extractProjectPdfText } from '../ingest.js';
import { recordFileEvent } from '../db/file-activity.js';
import { applyMove, findPendingEditConflicts } from '../db/move-paths.js';
import { listThreads, addReply, setResolved } from '../db/comments.js';
import { subscribeOrgEvents, subscribeProjectEvents } from '../project-events.js';
import { getAgentWithTools } from '../db/agents.js';
import { getOrgAgentPrompt } from '../db/org-agent-prompts.js';
import { resolveDocType } from '../db/doc-types.js';
import { getOrgScript, getScriptVersion, listOrgScripts } from '../db/org-scripts.js';
import { recordScriptRun } from '../db/script-runs.js';
import { SandboxError, runScriptSandboxed } from '../sandbox.js';
import { createConversation, logMessage, getSessionTranscript } from '../db/conversation.js';
import { createJob, updateJob, getCancelRequest, requestJobCancel, getJob } from '../db/jobs.js';
import { recordChatRun, startChatJob } from '../db/chats.js';
import { resolveRoute } from './model-routing.js';
import { getProject, updateProjectConfig } from '../db/projects.js';
import { deliverReply, hasPendingQuestion } from './questions.js';
import { getRun } from './runs.js';
import { runAgentTask, reattach, cancelRun } from './runtime.js';
import { captureBudgetHandoff } from './handoff.js';
import { checkOrgAccess } from '../db/orgs.js';
import { config as testConfig } from '../config.js';
import { resolveBudgets } from '../db/org-budgets.js';

const RA_AGENT = {
  slug: 'ra',
  name: 'Research Assistant',
  system_prompt: 'You are the research assistant.',
  tools: ['file_read', 'pubmed_search'],
};

async function collect(task, internal = undefined) {
  const events = [];
  for await (const ev of runAgentTask(task, internal)) events.push(ev);
  return events;
}

beforeEach(() => {
  vi.clearAllMocks();
  sdkState.messages = [];
  sdkState.generator = null;
  mockSeam.runtime = null;
  getAgentWithTools.mockResolvedValue(RA_AGENT);
});

// --- Tests -------------------------------------------------------------------

describe('runAgentTask', () => {
  it('maps SDK messages to AgentEvents and finishes with done + usage', async () => {
    sdkState.messages = [
      { type: 'system', subtype: 'init', session_id: 'sess-1' },
      {
        type: 'assistant',
        message: {
          content: [
            { type: 'text', text: 'Drafting now.' },
            { type: 'tool_use', id: 't1', name: 'mcp__kuhn__read_file', input: { path: 'draft.md' } },
            { type: 'tool_use', id: 't2', name: 'mcp__kuhn__pubmed_search', input: { query: 'introduction' } },
          ],
          usage: { input_tokens: 10, output_tokens: 5 },
        },
      },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
      { type: 'result', subtype: 'success', session_id: 'sess-1', usage: { input_tokens: 100, output_tokens: 50 } },
    ];

    const events = await collect({ role: 'research', projectId: 1, input: 'write the intro' });

    // No file_change from the bare tool_use blocks: the handlers emit those
    // when a write actually happens (STH-44), and none ran here.
    expect(events).toEqual([
      // The routed model, announced at job start for the status-bar chip (issue #107)
      {
        type: 'model', agent: 'ra', jobId: 42, depth: 0,
        model: { profile: 'deployment-default', provider: 'anthropic', model: null, source: 'deployment', difficulty: 1 },
      },
      { type: 'text', agent: 'ra', content: 'Drafting now.' },
      // Per-turn context-window state for the UI meter (STH-52)
      { type: 'context', agent: 'ra', jobId: 42, context: { tokens: 10, window: 200000 } },
      {
        type: 'done',
        agent: 'ra',
        jobId: 42,
        sessionId: 'sess-1',
        usage: { inputTokens: 100, outputTokens: 50 },
        context: { tokens: 10, window: 200000 },
        budget: { used: 15, limit: 250000, scope: 'task' },
        continuation: expect.objectContaining({ version: 1 }),
      },
    ]);
    // Canonical continuation (STH-47): a provider-neutral record carrying
    // the stable Kuhn tool names — the MCP-qualified names never leave the
    // Claude adapter, so this record can be resumed by any adapter.
    const continuation = events[3].continuation;
    expect(validateContinuation(continuation)).toEqual([]);
    expect(continuation.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool_result', 'tool_result']);
    expect(continuation.messages[1].content.filter((b) => b.type === 'tool_call')).toEqual([
      { type: 'tool_call', id: 't1', name: 'read_file', arguments: { path: 'draft.md' } },
      { type: 'tool_call', id: 't2', name: 'pubmed_search', arguments: { query: 'introduction' } },
    ]);
    expect(continuation.messages[2]).toMatchObject({ role: 'tool_result', toolCallId: 't1', toolName: 'read_file', isError: false });
    expect(continuation.messages[3]).toMatchObject({ role: 'tool_result', toolCallId: 't2', toolName: 'pubmed_search', isError: true });

    // Job lifecycle: running with conversation -> session recorded -> done with usage
    expect(updateJob).toHaveBeenCalledWith(42, { status: 'running', conversationId: 7, workerId: expect.any(String), attempt: 1 });
    expect(updateJob).toHaveBeenCalledWith(42, { sessionId: 'sess-1' });
    expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'done', inputTokens: 100, outputTokens: 50, contextTokens: 10 }));
    // The job terminal stamps the effective runtime identity and the
    // canonical continuation (STH-47): a follow-up or retry can never
    // silently switch provider mechanics.
    const terminal = updateJob.mock.calls.map((c) => c[1]).at(-1);
    expect(terminal.provider).toBe('anthropic');
    expect(terminal.continuation).toEqual(events[3].continuation);

    // Conversation logging: user input, assistant turn, the t1 tool result,
    // and the synthetic error result closing t2 (the fixture stream never
    // resolved it) — the adapter emits that closure on the event stream so
    // the seam persists it, exactly as the continuation records it.
    const roles = logMessage.mock.calls.map(([m]) => m.role);
    expect(roles).toEqual(['user', 'assistant', 'tool', 'tool']);
    expect(logMessage.mock.calls.at(-1)[0]).toMatchObject({ role: 'tool', toolCallId: 't2', isError: true });
  });

  it('persists the complete multi-block tool result content (never content[0].text)', async () => {
    sdkState.messages = [
      { type: 'system', subtype: 'init', session_id: 'sess-1' },
      {
        type: 'assistant',
        message: {
          content: [
            { type: 'text', text: 'Checking the notes.' },
            { type: 'tool_use', id: 'seam-1', name: 'mcp__kuhn__pubmed_search', input: { query: 'notes' } },
          ],
          usage: { input_tokens: 10, output_tokens: 5 },
        },
      },
      {
        type: 'user',
        message: {
          content: [{
            type: 'tool_result',
            tool_use_id: 'seam-1',
            content: [
              { type: 'text', text: 'first block' },
              { type: 'text', text: 'second block' },
            ],
          }],
        },
      },
      { type: 'result', subtype: 'success', session_id: 'sess-1', usage: { input_tokens: 12, output_tokens: 8 } },
    ];

    await collect({ role: 'ra', projectId: 1, input: 'summarize the notes' });

    // The persisted tool row carries every text block, joined: end-to-end
    // through the real Claude adapter and the seam, a multi-block result
    // must never reduce to its first block.
    const toolRows = logMessage.mock.calls.map(([m]) => m).filter((m) => m.role === 'tool');
    expect(toolRows).toHaveLength(1);
    expect(toolRows[0]).toMatchObject({
      role: 'tool',
      content: 'first block\nsecond block',
      toolCallId: 'seam-1',
      isError: false,
    });
    // Row order at the seam: the assistant row (written on the usage event)
    // precedes its tool row.
    const roles = logMessage.mock.calls.map(([m]) => m.role);
    expect(roles).toEqual(['user', 'assistant', 'tool']);
  });

  it('persists a multi-block normalized tool_result in full (strict seam contract)', async () => {
    // The scripted runtime emits the normalized contract directly — no
    // provider adapter pre-flattening the content — so this pins the seam's
    // own obligation: the persisted tool row carries the complete block
    // array (text blocks joined; never content[0].text).
    const messages = [
      { role: 'user', content: [{ type: 'text', text: 'summarize the notes' }] },
      { role: 'assistant', content: [
        { type: 'text', text: 'Reading the notes.' },
        { type: 'tool_call', id: 'seam-1', name: 'read_file', arguments: { path: 'notes.md' } },
      ] },
      { role: 'tool_result', toolCallId: 'seam-1', toolName: 'read_file',
        content: [{ type: 'text', text: 'first block' }, { type: 'text', text: 'second block' }],
        isError: false },
      { role: 'assistant', content: [{ type: 'text', text: 'Notes summarized.' }] },
    ];
    mockSeam.runtime = {
      identity: { provider: 'seam-test', model: 'seam-test-1' },
      cancel: () => {},
      runTurn: async function* () {
        yield { type: 'provider', provider: 'seam-test', model: 'seam-test-1', api: 'seam-test' };
        yield { type: 'text', content: 'Reading the notes.' };
        yield { type: 'tool_call', id: 'seam-1', name: 'read_file', arguments: { path: 'notes.md' } };
        yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 15 } };
        yield { type: 'tool_result', id: 'seam-1', name: 'read_file', isError: false,
          content: [{ type: 'text', text: 'first block' }, { type: 'text', text: 'second block' }] };
        yield { type: 'text', content: 'Notes summarized.' };
        yield { type: 'usage', usage: { inputTokens: 12, outputTokens: 8, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 20 } };
        yield { type: 'done',
          usage: { inputTokens: 22, outputTokens: 13, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 35 },
          continuation: createContinuation(messages) };
      },
    };

    await collect({ role: 'ra', projectId: 1, input: 'summarize the notes' });

    const toolRows = logMessage.mock.calls.map(([m]) => m).filter((m) => m.role === 'tool');
    expect(toolRows).toHaveLength(1);
    expect(toolRows[0]).toMatchObject({
      role: 'tool',
      content: 'first block\nsecond block',
      toolCallId: 'seam-1',
      isError: false,
    });
    // The assistant row is written when the usage arrives and already
    // carries the call that message requested (normalized tool_call
    // precedes the usage); the following assistant row borrows none.
    const assistantRows = logMessage.mock.calls.map(([m]) => m).filter((m) => m.role === 'assistant');
    expect(assistantRows).toHaveLength(2);
    expect(assistantRows[0]).toMatchObject({
      content: 'Reading the notes.',
      toolCalls: [{ id: 'seam-1', name: 'read_file', input: { path: 'notes.md' } }],
    });
    expect(assistantRows[1]).toMatchObject({ content: 'Notes summarized.' });
    expect(assistantRows[1].toolCalls).toBeNull();
    const roles = logMessage.mock.calls.map(([m]) => m.role);
    expect(roles).toEqual(['user', 'assistant', 'tool', 'assistant']);
  });

  it('persists the unresolved-call closure when a cancelled turn ends before tool execution (strict seam contract)', async () => {
    // The exact normalized stream the Pi adapter emits when a turn is
    // cancelled after the assistant message finalized a tool call but
    // before the tool executed: the message's tool_call, its usage, one
    // synthetic error tool_result closing the unresolved call, and the
    // cancelled terminal. The seam must persist the audit in that order —
    // the assistant row (written on the usage event) already carries the
    // requested call, the error tool-result row follows it, and the job
    // lands cancelled — so the persisted conversation agrees with the
    // canonical continuation the terminal carries.
    const UNRESOLVED = '(unresolved: the turn ended before this tool call produced a result)';
    const messages = [
      { role: 'user', content: [{ type: 'text', text: 'check the workspace' }] },
      { role: 'assistant', content: [
        { type: 'text', text: 'Checking the workspace first.' },
        { type: 'tool_call', id: 'cancel-1', name: 'list_files', arguments: {} },
      ] },
      { role: 'tool_result', toolCallId: 'cancel-1', toolName: 'list_files',
        content: [{ type: 'text', text: UNRESOLVED }], isError: true },
    ];
    mockSeam.runtime = {
      identity: { provider: 'seam-test', model: 'seam-test-1' },
      cancel: () => {},
      runTurn: async function* () {
        yield { type: 'provider', provider: 'seam-test', model: 'seam-test-1', api: 'seam-test' };
        yield { type: 'text', content: 'Checking the workspace first.' };
        yield { type: 'tool_call', id: 'cancel-1', name: 'list_files', arguments: {} };
        yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 15 } };
        yield { type: 'tool_result', id: 'cancel-1', name: 'list_files', isError: true,
          content: [{ type: 'text', text: UNRESOLVED }] };
        yield { type: 'error',
          error: { code: 'cancelled', message: 'cancelled', retryable: false, status: null },
          usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 15 },
          continuation: createContinuation(messages) };
      },
    };

    const ac = new AbortController();
    const events = [];
    for await (const ev of runAgentTask({
      role: 'ra', projectId: 1, input: 'check the workspace', signal: ac.signal,
    })) {
      events.push(ev);
      // The consumer drops after the first text event — the product
      // teardown interrupts the turn and cancels the job.
      if (ev.type === 'text') ac.abort();
    }

    // The cancelled terminal returns without a domain terminal event: the
    // teardown stamped the job and the aborted consumer is the one who
    // stopped the stream.
    expect(events.filter((e) => e.type === 'done' || e.type === 'error')).toEqual([]);
    expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'cancelled' }));
    // The persisted conversation audit: assistant(requested call) ->
    // tool(error result), in row order — the assistant row written on the
    // usage event already carries the call the message requested.
    const roles = logMessage.mock.calls.map(([m]) => m.role);
    expect(roles).toEqual(['user', 'assistant', 'tool']);
    const assistantRows = logMessage.mock.calls.map(([m]) => m).filter((m) => m.role === 'assistant');
    expect(assistantRows).toHaveLength(1);
    expect(assistantRows[0]).toMatchObject({
      content: 'Checking the workspace first.',
      toolCalls: [{ id: 'cancel-1', name: 'list_files', input: {} }],
    });
    const toolRows = logMessage.mock.calls.map(([m]) => m).filter((m) => m.role === 'tool');
    expect(toolRows).toHaveLength(1);
    expect(toolRows[0]).toMatchObject({
      role: 'tool',
      content: UNRESOLVED,
      toolCallId: 'cancel-1',
      isError: true,
    });
  });

  it('confines the SDK to the role tool allowlist and project workspace', async () => {
    sdkState.messages = [
      { type: 'result', subtype: 'success', session_id: 's', usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    await collect({ role: 'ra', projectId: 1, input: 'go' });

    const options = sdkQuery.mock.calls[0][0].options;
    expect(options.settingSources).toEqual([]);
    expect(options.permissionMode).toBe('bypassPermissions');
    // No built-in file tools (story 018) — file access only via storage-backed MCP tools
    expect(options.tools).toEqual([]);
    expect(options.allowedTools).toContain('mcp__kuhn__read_file');
    expect(options.allowedTools).toContain('mcp__kuhn__search_files');
    expect(options.allowedTools).toContain('mcp__kuhn__pubmed_search');
    expect(options.allowedTools).not.toContain('mcp__kuhn__write_file');
    expect(options.allowedTools).not.toContain('mcp__kuhn__dispatch_agent');
    expect(options.systemPrompt).toContain('You are the research assistant.');
    expect(options.cwd).toContain('1');
    // No org addition configured (the mock returns null) → no guardrails block
    expect(options.systemPrompt).not.toContain('## Organization guardrails');
  });

  it('appends the org prompt addition after the runtime block (issue #67)', async () => {
    getOrgAgentPrompt.mockReturnValue({ addition: 'Never query the phi schema.' });
    sdkState.messages = [
      { type: 'result', subtype: 'success', session_id: 's', usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    await collect({ role: 'ra', projectId: 1, input: 'go' });

    expect(getOrgAgentPrompt).toHaveBeenCalledWith(3, 'ra'); // org resolved from the project
    const prompt = sdkQuery.mock.calls[0][0].options.systemPrompt;
    expect(prompt).toContain('## Organization guardrails (set by your organization)');
    expect(prompt).toContain('Never query the phi schema.');
    // Guardrails must not shadow the tool contract: runtime block comes first
    expect(prompt.indexOf('## Runtime environment'))
      .toBeLessThan(prompt.indexOf('## Organization guardrails'));
    getOrgAgentPrompt.mockReturnValue(null);
  });

  it('appends the document-type guidance between the runtime block and the org guardrails (issue #106)', async () => {
    getProject.mockResolvedValueOnce({ id: 1, org_id: 3, project_type: 'grant' });
    resolveDocType.mockReturnValueOnce({
      slug: 'grant', title: 'Grant', description: 'A funding application', guidance: 'Aims must be independent.', source: 'catalog',
    });
    getOrgAgentPrompt.mockReturnValue({ addition: 'Never query the phi schema.' });
    sdkState.messages = [
      { type: 'result', subtype: 'success', session_id: 's', usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    await collect({ role: 'ra', projectId: 1, input: 'go' });

    expect(resolveDocType).toHaveBeenCalledWith(3, 'grant'); // org + type from the project row
    const prompt = sdkQuery.mock.calls[0][0].options.systemPrompt;
    expect(prompt).toContain('## Document type: Grant');
    expect(prompt).toContain('This project\'s document type is "grant" — A funding application.');
    expect(prompt).toContain('Aims must be independent.');
    expect(prompt.indexOf('## Runtime environment')).toBeLessThan(prompt.indexOf('## Document type: Grant'));
    expect(prompt.indexOf('## Document type: Grant')).toBeLessThan(prompt.indexOf('## Organization guardrails'));
    getOrgAgentPrompt.mockReturnValue(null);
  });

  it('appends the data-source registry for the document type to lookup agents only', async () => {
    const { dataSourcesForDocType } = await import('../db/data-sources.js');
    const source = {
      id: 'nih-reporter', title: 'NIH RePORTER', publisher: 'NIH', url: 'https://reporter.nih.gov/',
      access: 'public', tool: null, notes: 'Funded NIH projects', doc_types: ['grant'], tags: [],
    };
    dataSourcesForDocType.mockReturnValue([source]);
    const grantProject = { id: 1, org_id: 3, project_type: 'grant' };
    const grantType = { slug: 'grant', title: 'Grant', description: null, guidance: 'G.', source: 'catalog' };
    getProject.mockResolvedValueOnce(grantProject).mockResolvedValueOnce(grantProject);
    resolveDocType.mockReturnValueOnce(grantType).mockReturnValueOnce(grantType);
    const ok = { type: 'result', subtype: 'success', session_id: 's', usage: { input_tokens: 1, output_tokens: 1 } };

    sdkState.messages = [ok];
    await collect({ role: 'ra', projectId: 1, input: 'go' }); // RA holds pubmed_search
    expect(dataSourcesForDocType).toHaveBeenCalledWith('grant');
    const prompt = sdkQuery.mock.calls.at(-1)[0].options.systemPrompt;
    expect(prompt).toContain('## Reputable data sources');
    expect(prompt).toContain('**NIH RePORTER** (NIH) — https://reporter.nih.gov/ — Funded NIH projects');
    expect(prompt.indexOf('## Document type: Grant')).toBeLessThan(prompt.indexOf('## Reputable data sources'));

    dataSourcesForDocType.mockClear();
    getAgentWithTools.mockResolvedValueOnce({ ...RA_AGENT, slug: 'writer', tools: ['file_read'] });
    sdkState.messages = [ok];
    await collect({ role: 'writer', projectId: 1, input: 'go' });
    expect(dataSourcesForDocType).not.toHaveBeenCalled();
    expect(sdkQuery.mock.calls.at(-1)[0].options.systemPrompt).not.toContain('## Reputable data sources');

    dataSourcesForDocType.mockReturnValue([]);
  });

  it('routes agent file writes through the storage service', async () => {
    getAgentWithTools.mockResolvedValue({ ...RA_AGENT, slug: 'writer', tools: ['file_write'] });
    sdkState.messages = [
      { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    await collect({ role: 'writer', projectId: 7, input: 'go' });

    const { tools } = createSdkMcpServer.mock.calls[0][0];
    const writeTool = tools.find((t) => t.name === 'write_file');
    // An agent-owned path (008-001: draft/** goes through suggestion mode instead)
    const result = await writeTool.handler({ path: 'research/notes.md', content: 'hello' });
    expect(writeProjectFile).toHaveBeenCalledWith(7, 'research/notes.md', 'hello');
    expect(result.isError).toBeUndefined();
  });

  it('forwards token-level text deltas and enables partial messages', async () => {
    sdkState.messages = [
      { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hel' } } },
      { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'lo' } } },
      { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: '{' } } },
      {
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Hello' }], usage: { input_tokens: 1, output_tokens: 1 } },
      },
      { type: 'result', subtype: 'success', session_id: 's', usage: { input_tokens: 1, output_tokens: 1 } },
    ];

    const events = await collect({ role: 'ra', projectId: 1, input: 'go' });
    expect(events.filter((e) => e.type === 'text_delta').map((e) => e.content)).toEqual(['Hel', 'lo']);
    expect(events.find((e) => e.type === 'text')).toMatchObject({ content: 'Hello' });
    expect(sdkQuery.mock.calls[0][0].options.includePartialMessages).toBe(true);
  });

  // A single turn large enough to trip the 250k test budget (× 1.1 grace).
  const overBudgetTurn = () => [
    {
      type: 'assistant',
      message: {
        content: [{ type: 'text', text: 'huge turn' }],
        usage: { input_tokens: 400000, output_tokens: 1000 },
      },
    },
    // Should never be reached
    { type: 'result', subtype: 'success', usage: {} },
  ];

  it('stops the task with an error event when the token budget is exceeded', async () => {
    sdkState.messages = overBudgetTurn();

    const events = await collect({ role: 'ra', projectId: 1, input: 'go' });

    const error = events.find((e) => e.type === 'error');
    expect(error.message).toMatch(/token budget exceeded/i);
    expect(error).toMatchObject({ reason: 'budget_exceeded', jobId: 42, budget: { limit: 250000 } });
    expect(events.find((e) => e.type === 'done')).toBeUndefined();
    expect(sdkState.interrupt).toHaveBeenCalled();
    expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'error', error: 'token budget exceeded', pause: { scope: 'task' } }));
  });

  describe('budget pause hand-off (issue #110)', () => {
    beforeEach(() => {
      handoffState.note = 'Was drafting §2; next: cite Smith 2024.';
      handoffState.fail = false;
    });

    it('writes a hand-off note before the terminal error and carries it on the event', async () => {
      sdkState.messages = overBudgetTurn();

      const events = await collect({ role: 'ra', projectId: 1, input: 'go' });

      const noticeAt = events.findIndex((e) => e.type === 'notice' && e.reason === 'budget_reached');
      const errorAt = events.findIndex((e) => e.type === 'error');
      expect(noticeAt).toBeGreaterThanOrEqual(0);
      expect(noticeAt).toBeLessThan(errorAt);
      expect(events[noticeAt]).toMatchObject({ jobId: 42, message: expect.stringMatching(/hand-off/i) });
      expect(events[errorAt]).toMatchObject({ reason: 'budget_exceeded', handoff: 'Was drafting §2; next: cite Smith 2024.' });
      // Distilled from the agent's own recorded conversation, after the
      // cutoff turn was logged; persisted on the paused job for the resume.
      expect(captureBudgetHandoff).toHaveBeenCalledWith(1, 'ra');
      const logOrder = logMessage.mock.invocationCallOrder.at(-1);
      expect(captureBudgetHandoff.mock.invocationCallOrder[0]).toBeGreaterThan(logOrder);
      expect(updateJob).toHaveBeenCalledWith(42, { handoff: 'Was drafting §2; next: cite Smith 2024.' });
    });

    it('still pauses cleanly when the note cannot be captured', async () => {
      handoffState.fail = true;
      sdkState.messages = overBudgetTurn();

      const events = await collect({ role: 'ra', projectId: 1, input: 'go' });

      const error = events.find((e) => e.type === 'error');
      expect(error).toMatchObject({ reason: 'budget_exceeded', handoff: null });
      expect(updateJob).not.toHaveBeenCalledWith(42, expect.objectContaining({ handoff: expect.anything() }));
      expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'error', error: 'token budget exceeded' }));
    });

    it('reports which budget the pause hit and when it resets (org scope)', async () => {
      orgBudgetState.user = { scope: 'user', limit: 1_000_000, used: 900_000, remaining: 100_000, resetsAt: '2026-10-01T00:00:00.000Z' };
      sdkState.messages = overBudgetTurn();
      const events = await collect({ role: 'ra', projectId: 1, input: 'go', userId: 7 });
      const error = events.find((e) => e.type === 'error');
      expect(error).toMatchObject({
        reason: 'budget_exceeded', period: 'month', resetsAt: '2026-10-01T00:00:00.000Z',
        budget: { limit: 100_000, scope: 'user' },
      });
      expect(error.message).toMatch(/Your monthly token budget is used up/);
      expect(error.message).toMatch(/resets at 2026-10-01 00:00 UTC/);
      // The row keeps the same scope and reset time (#129 item 3) for the reload path.
      expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({
        status: 'error', error: 'token budget exceeded',
        pause: { scope: 'user', period: 'month', resetsAt: '2026-10-01T00:00:00.000Z' },
      }));
    });

    it('does not write a note for a dispatched sub-agent\'s cutoff', async () => {
      sdkState.messages = overBudgetTurn();

      const events = await collect(
        { role: 'ra', projectId: 1, input: 'find papers' },
        { depth: 1, parentJobId: 9, budget: { used: 0, limit: 250000, baseWeight: 5 } },
      );

      expect(events.find((e) => e.type === 'error')).toMatchObject({ reason: 'budget_exceeded', handoff: null });
      expect(events.find((e) => e.type === 'notice' && e.reason === 'budget_reached')).toBeUndefined();
      expect(captureBudgetHandoff).not.toHaveBeenCalled();
    });
  });

  describe('org budgets (issue #110, parts 3–4)', () => {
    const success = (input, output) => [
      { type: 'assistant', message: { content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: input, output_tokens: output } } },
      { type: 'result', subtype: 'success', usage: { input_tokens: input, output_tokens: output } },
    ];
    beforeEach(() => {
      orgBudgetState.user = null;
      orgBudgetState.project = null;
    });

    it('caps the task budget at the tightest remaining allowance and pauses at it without grace', async () => {
      orgBudgetState.user = { scope: 'user', limit: 1_000_000, used: 0, remaining: 1_000_000, resetsAt: '2026-10-01T00:00:00.000Z' };
      orgBudgetState.project = { scope: 'project', limit: 50_000, used: 20_000, remaining: 30_000, resetsAt: '2026-10-01T00:00:00.000Z' };
      // 30_400 weighted tokens: over the 30_000 project remainder but under
      // 30_000 × 1.1 — the per-task grace must NOT apply to an org limit.
      sdkState.messages = [
        { type: 'assistant', message: { content: [{ type: 'text', text: 'turn' }], usage: { input_tokens: 30_000, output_tokens: 400 } } },
        { type: 'result', subtype: 'success', usage: {} },
      ];
      const events = await collect({ role: 'ra', projectId: 1, input: 'go', userId: 7 });
      expect(resolveBudgets).toHaveBeenCalledWith({ orgId: 3, userId: 7, projectId: 1 });
      const error = events.find((e) => e.type === 'error');
      expect(error).toMatchObject({ reason: 'budget_exceeded', budget: { used: 30_400, limit: 30_000, scope: 'project' } });
      expect(error.message).toMatch(/This project's monthly token budget is used up/);
      expect(events.find((e) => e.type === 'done')).toBeUndefined();
    });

    it('converts an allowance into the root model\'s units before capping', async () => {
      // Haiku root: weight 1 of a top tier of 5, so 1 000 ledger tokens are
      // 5 000 root-tier tokens. A 3 000-token turn stays under the cap and
      // the ledger records 600.
      getAgentWithTools.mockResolvedValue({ ...RA_AGENT, model: 'claude-haiku' });
      orgBudgetState.user = { scope: 'user', limit: 1_000, used: 0, remaining: 1_000, resetsAt: 'x' };
      sdkState.messages = success(2_500, 500);
      const events = await collect({ role: 'ra', projectId: 1, input: 'go', userId: 7 });
      const done = events.find((e) => e.type === 'done');
      // Reported in the owner's (ledger) units: 600 of the 1 000 allowance.
      expect(done).toMatchObject({ budget: { used: 600, limit: 1_000, scope: 'user' } });
      expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'done', weightedTokens: 600 }));
    });

    it('leaves the per-task budget (and its grace) alone when the allowances are larger', async () => {
      orgBudgetState.user = { scope: 'user', limit: 9_000_000, used: 0, remaining: 9_000_000, resetsAt: 'x' };
      sdkState.messages = success(10, 5);
      const events = await collect({ role: 'ra', projectId: 1, input: 'go', userId: 7 });
      expect(events.find((e) => e.type === 'done')).toMatchObject({ budget: { limit: 250000, scope: 'task' } });
    });

    it('refuses to start when an allowance is used up: error event, no job', async () => {
      orgBudgetState.user = { scope: 'user', limit: 1000, used: 1200, remaining: 0, resetsAt: '2026-10-01T00:00:00.000Z' };
      sdkState.messages = success(10, 5);
      const events = await collect({ role: 'ra', projectId: 1, input: 'go', userId: 7 });
      expect(events).toEqual([expect.objectContaining({
        type: 'error', agent: 'ra', reason: 'budget_exhausted', period: 'month',
        resetsAt: '2026-10-01T00:00:00.000Z', budget: { used: 1200, limit: 1000, scope: 'user' },
      })]);
      expect(events[0].message).toMatch(/Your monthly token budget is used up \(1200 of 1000 tokens\), so the task was not started/);
      expect(createJob).not.toHaveBeenCalled();
      expect(sdkQuery).not.toHaveBeenCalled();
    });

    it('does not consult org budgets for dispatched sub-agents', async () => {
      sdkState.messages = success(10, 5);
      await collect({ role: 'ra', projectId: 1, input: 'go' }, { depth: 1, parentJobId: 9, budget: { used: 0, limit: 1000, baseWeight: 5 } });
      expect(resolveBudgets).not.toHaveBeenCalled();
    });

    it('writes the cost-weighted ledger figure on the job, per turn and at the terminal', async () => {
      // RA_AGENT has no model → default weight 5 = top tier → ledger weight 1.
      sdkState.messages = success(1000, 200);
      await collect({ role: 'ra', projectId: 1, input: 'go' });
      expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ weightedTokens: 1200 }));
      expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'done', weightedTokens: 1200 }));

      vi.clearAllMocks();
      getAgentWithTools.mockResolvedValue({ ...RA_AGENT, model: 'claude-haiku' }); // weight 1 → 1/5
      sdkState.messages = success(1000, 200);
      await collect({ role: 'ra', projectId: 1, input: 'go' });
      expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'done', weightedTokens: 240 }));
    });
  });

  it('maps non-success results to error events and job status', async () => {
    sdkState.messages = [
      { type: 'result', subtype: 'error_max_turns', usage: { input_tokens: 5, output_tokens: 5 } },
    ];
    const events = await collect({ role: 'ra', projectId: 1, input: 'go' });
    expect(events.at(-1)).toMatchObject({ type: 'error', message: expect.stringContaining('max turns') });
    expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'error', error: 'max turns' }));
  });

  it('emits an error for unknown roles', async () => {
    getAgentWithTools.mockResolvedValue(null);
    const events = await collect({ role: 'nope', projectId: 1, input: 'go' });
    expect(events).toEqual([
      { type: 'error', agent: 'nope', jobId: undefined, message: 'Unknown agent role: nope' },
    ]);
  });

  it('runs each agent on its DB-configured model, falling back to the global default', async () => {
    // Per-agent model wins (story 021)
    getAgentWithTools.mockResolvedValue({ ...RA_AGENT, model: 'claude-haiku-4-5' });
    sdkState.messages = [
      { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    await collect({ role: 'ra', projectId: 1, input: 'go' });
    expect(sdkQuery.mock.calls[0][0].options.model).toBe('claude-haiku-4-5');

    // No per-agent model → global config fallback (undefined here → SDK default)
    getAgentWithTools.mockResolvedValue({ ...RA_AGENT, model: null });
    sdkState.messages = [
      { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    await collect({ role: 'ra', projectId: 1, input: 'go' });
    expect(sdkQuery.mock.calls[1][0].options.model).toBeUndefined();
  });

  it('exposes dispatch_agent only to roles with spawn_agent', async () => {
    getAgentWithTools.mockResolvedValue({ ...RA_AGENT, slug: 'writer', tools: ['file_write', 'spawn_agent'] });
    sdkState.messages = [
      { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    await collect({ role: 'writer', projectId: 1, input: 'go' });
    const options = sdkQuery.mock.calls[0][0].options;
    expect(options.tools).toEqual([]);
    expect(options.allowedTools).toContain('mcp__kuhn__write_file');
    expect(options.allowedTools).toContain('mcp__kuhn__edit_file');
    expect(options.allowedTools).toContain('mcp__kuhn__dispatch_agent');
  });
});

// --- Story 008-001: suggestion mode for agent edits ---------------------------

describe('suggestion mode (story 008-001)', () => {
  const WRITER = { ...RA_AGENT, slug: 'writer', tools: ['file_write', 'spawn_agent'] };
  const success = () => [
    { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } },
  ];

  async function fileTools(task) {
    getAgentWithTools.mockResolvedValue(WRITER);
    sdkState.messages = success();
    await collect(task);
    const { tools } = createSdkMcpServer.mock.calls.at(-1)[0];
    return {
      write: tools.find((t) => t.name === 'write_file'),
      edit: tools.find((t) => t.name === 'edit_file'),
      dispatch: tools.find((t) => t.name === 'dispatch_agent'),
    };
  }

  it('write_file to draft/** proposes a pending edit instead of writing', async () => {
    const { write } = await fileTools({ role: 'writer', projectId: 7, input: 'go' });
    const result = await write.handler({ path: 'draft/main.md', content: 'new draft' });
    expect(proposeEdit).toHaveBeenCalledWith(7, {
      path: 'draft/main.md', proposedContent: 'new draft', agentSlug: 'writer', jobId: 42,
    });
    expect(writeProjectFile).not.toHaveBeenCalled();
    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toMatch(/Successfully proposed update to draft\/main\.md/);
    expect(result.content[0].text).toMatch(/COMPLETE — do not retry/);
    expect(result.content[0].text).toMatch(/changes only when they accept/);
  });

  it('write_file outside the scope keeps direct writes (draft- prefix is not draft/)', async () => {
    const { write } = await fileTools({ role: 'writer', projectId: 7, input: 'go' });
    for (const path of ['research/summary.md', 'pm/status.md', 'draft-notes/x.md']) {
      const result = await write.handler({ path, content: 'x' });
      expect(result.content[0].text).toMatch(/^Created /);
    }
    expect(writeProjectFile).toHaveBeenCalledTimes(3);
    expect(proposeEdit).not.toHaveBeenCalled();
  });

  it('the seeding flag bypasses the gate — the pipeline writes draft/** directly', async () => {
    const { write } = await fileTools({ role: 'writer', projectId: 7, input: 'go', seeding: true });
    const result = await write.handler({ path: 'draft/main.md', content: 'skeleton' });
    expect(writeProjectFile).toHaveBeenCalledWith(7, 'draft/main.md', 'skeleton');
    expect(proposeEdit).not.toHaveBeenCalled();
    expect(result.content[0].text).toMatch(/^Created draft\/main\.md/);
  });

  it('edit_file on a scoped path edits the EFFECTIVE content and re-proposes', async () => {
    effectiveContent.mockResolvedValueOnce('pending proposal body');
    const { edit } = await fileTools({ role: 'writer', projectId: 7, input: 'go' });
    const result = await edit.handler({
      path: 'draft/main.md', old_string: 'proposal', new_string: 'draft', replace_all: false,
    });
    expect(effectiveContent).toHaveBeenCalledWith(7, 'draft/main.md');
    expect(proposeEdit).toHaveBeenCalledWith(7, {
      path: 'draft/main.md', proposedContent: 'pending draft body', agentSlug: 'writer', jobId: 42,
    });
    expect(writeProjectFile).not.toHaveBeenCalled();
    expect(result.content[0].text).toMatch(/Successfully proposed update/);
  });

  it('edit_file old_string misses are still validated against the effective content', async () => {
    effectiveContent.mockResolvedValueOnce('pending proposal body');
    const { edit } = await fileTools({ role: 'writer', projectId: 7, input: 'go' });
    const result = await edit.handler({
      path: 'draft/main.md', old_string: 'nope', new_string: 'x', replace_all: false,
    });
    expect(result.isError).toBe(true);
    expect(proposeEdit).not.toHaveBeenCalled();
  });

  it('edit_file outside the scope still reads the disk file and writes directly', async () => {
    const { edit } = await fileTools({ role: 'writer', projectId: 7, input: 'go' });
    const result = await edit.handler({
      path: 'research/notes.md', old_string: 'file', new_string: 'disk', replace_all: false,
    });
    expect(effectiveContent).not.toHaveBeenCalled();
    expect(writeProjectFile).toHaveBeenCalledWith(7, 'research/notes.md', 'disk body');
    expect(result.content[0].text).toMatch(/^Updated research\/notes\.md/);
  });

  it("write/edit handlers emit kind 'proposed' for scoped paths — 'create'/'update' while seeding", async () => {
    const run = async (task) => {
      sdkState.generator = async function* () {
        const { tools } = createSdkMcpServer.mock.calls.at(-1)[0];
        const write = tools.find((t) => t.name === 'write_file');
        const edit = tools.find((t) => t.name === 'edit_file');
        await write.handler({ path: 'draft/main.md', content: 'x' });
        await edit.handler({ path: 'draft/main.md', old_string: 'file', new_string: 'b', replace_all: false });
        await write.handler({ path: 'research/s.md', content: 'x' });
        yield { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } };
      };
      const events = [];
      for await (const ev of runAgentTask(task)) events.push(ev);
      return events.filter((e) => e.type === 'file_change').map((e) => [e.path, e.kind]);
    };
    getAgentWithTools.mockResolvedValue(WRITER);
    effectiveContent.mockResolvedValue('file body');
    expect(await run({ role: 'writer', projectId: 7, input: 'go' })).toEqual([
      ['draft/main.md', 'proposed'],
      ['draft/main.md', 'proposed'],
      ['research/s.md', 'create'],
    ]);
    expect(await run({ role: 'writer', projectId: 7, input: 'go', seeding: true })).toEqual([
      ['draft/main.md', 'create'],
      ['draft/main.md', 'update'],
      ['research/s.md', 'create'],
    ]);
    sdkState.generator = null;
  });

  it('an EXISTING file outside draft/ is proposed, not written (STH-44)', async () => {
    isProposable.mockImplementation(async (_p, path) => path === 'research/reviews/lit.md' || path.startsWith('draft/'));
    const { write, edit } = await fileTools({ role: 'writer', projectId: 7, input: 'go' });
    const result = await write.handler({ path: 'research/reviews/lit.md', content: 'rewritten' });
    expect(proposeEdit).toHaveBeenCalledWith(7, {
      path: 'research/reviews/lit.md', proposedContent: 'rewritten', agentSlug: 'writer', jobId: 42,
    });
    expect(result.content[0].text).toMatch(/Successfully proposed update to research\/reviews\/lit\.md/);
    // edit_file on it reads the EFFECTIVE content (a prior proposal), like draft/.
    effectiveContent.mockResolvedValueOnce('rewritten body');
    await edit.handler({ path: 'research/reviews/lit.md', old_string: 'body', new_string: 'text', replace_all: false });
    expect(proposeEdit).toHaveBeenLastCalledWith(7, expect.objectContaining({ proposedContent: 'rewritten text' }));
    // A NEW file outside draft/ still lands directly.
    const fresh = await write.handler({ path: 'research/reviews/new.md', content: 'x' });
    expect(fresh.content[0].text).toMatch(/^Created /);
    expect(writeProjectFile).toHaveBeenCalledWith(7, 'research/reviews/new.md', 'x');
  });

  it('read_file on a path with a pending proposal returns the PROPOSED content (issue #42)', async () => {
    pendingProposalContent.mockReturnValueOnce('proposed body');
    getAgentWithTools.mockResolvedValue({ ...RA_AGENT, tools: ['file_read'] });
    sdkState.messages = success();
    await collect({ role: 'ra', projectId: 7, input: 'go' });
    const tools = createSdkMcpServer.mock.calls.at(-1)[0].tools;
    const read = tools.find((t) => t.name === 'read_file');
    const result = await read.handler({ path: 'draft/main.md' });
    expect(result.content[0].text).toMatch(/pending proposed update awaiting user review/);
    expect(result.content[0].text).toMatch(/proposed body$/);
  });

  it('read_file without a pending proposal (or while seeding) reads the disk file', async () => {
    getAgentWithTools.mockResolvedValue({ ...RA_AGENT, tools: ['file_read'] });
    sdkState.messages = success();
    await collect({ role: 'ra', projectId: 7, input: 'go', seeding: true });
    const tools = createSdkMcpServer.mock.calls.at(-1)[0].tools;
    const read = tools.find((t) => t.name === 'read_file');
    const result = await read.handler({ path: 'draft/main.md' });
    expect(pendingProposalContent).not.toHaveBeenCalled();
    expect(result.content[0].text).toBe('file body');
  });

  it('read_file on a .pdf returns sandbox-extracted text, not raw bytes (STH-54)', async () => {
    getAgentWithTools.mockResolvedValue({ ...RA_AGENT, tools: ['file_read'] });
    sdkState.messages = success();
    await collect({ role: 'ra', projectId: 7, input: 'go' });
    const tools = createSdkMcpServer.mock.calls.at(-1)[0].tools;
    const read = tools.find((t) => t.name === 'read_file');
    const result = await read.handler({ path: 'papers/Study.PDF' });
    expect(extractProjectPdfText).toHaveBeenCalledWith(7, 'papers/Study.PDF');
    expect(readProjectFile).not.toHaveBeenCalled();
    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toMatch(/text extracted from PDF/);
    expect(result.content[0].text).toMatch(/extracted pdf text$/);
  });

  it('read_file on a textless PDF and on a non-PDF binary returns a readable error (STH-54)', async () => {
    getAgentWithTools.mockResolvedValue({ ...RA_AGENT, tools: ['file_read'] });
    sdkState.messages = success();
    await collect({ role: 'ra', projectId: 7, input: 'go' });
    const tools = createSdkMcpServer.mock.calls.at(-1)[0].tools;
    const read = tools.find((t) => t.name === 'read_file');

    extractProjectPdfText.mockResolvedValueOnce('  \n ');
    const scanned = await read.handler({ path: 'papers/scan.pdf' });
    expect(scanned.isError).toBe(true);
    expect(scanned.content[0].text).toMatch(/no extractable text/);

    readProjectFile.mockResolvedValueOnce(Buffer.from([0x50, 0x4b, 0x00, 0x01]));
    const bin = await read.handler({ path: 'figures/plot.png' });
    expect(bin.isError).toBe(true);
    expect(bin.content[0].text).toMatch(/binary file/);
  });

  it('list_slide_themes reports built-ins, available catalog, and active org themes (STH-61)', async () => {
    getAgentWithTools.mockResolvedValue({ ...RA_AGENT, tools: ['list_slide_themes'] });
    sdkState.messages = success();
    await collect({ role: 'ra', projectId: 7, input: 'go' });
    const tools = createSdkMcpServer.mock.calls.at(-1)[0].tools;
    const list = tools.find((t) => t.name === 'list_slide_themes');
    const text = (await list.handler({})).content[0].text;
    expect(text).toContain('- default (marp built-in)');
    expect(text).toContain('- kuhn — Kuhn: clean academic');
    expect(text).toContain('- acme — Acme (organization theme)');
    expect(text).not.toContain('gone'); // unavailable catalog rows hidden
    expect(text).not.toContain('- old'); // disabled org themes hidden
  });

  it('write_file and edit_file refuse a derived bibliography path (issue #42)', async () => {
    isDerivedBibPath.mockResolvedValue(true);
    const { write, edit } = await fileTools({ role: 'writer', projectId: 7, input: 'go' });
    const w = await write.handler({ path: 'draft/references.bib', content: '@article{x}' });
    expect(w.isError).toBe(true);
    expect(w.content[0].text).toMatch(/generated from the project reference store/);
    expect(w.content[0].text).toMatch(/add_citation/);
    const e = await edit.handler({ path: 'draft/references.bib', old_string: 'a', new_string: 'b', replace_all: false });
    expect(e.isError).toBe(true);
    expect(writeProjectFile).not.toHaveBeenCalled();
    expect(proposeEdit).not.toHaveBeenCalled();
    isDerivedBibPath.mockResolvedValue(false);
  });

  it('sub-agents dispatched by a seeding stage inherit the bypass', async () => {
    const { dispatch } = await fileTools({ role: 'writer', projectId: 7, input: 'go', seeding: true });
    sdkState.messages = success();
    await dispatch.handler({ agent_slug: 'writer', task: 'flesh out methods' });

    const childTools = createSdkMcpServer.mock.calls.at(-1)[0].tools;
    const write = childTools.find((t) => t.name === 'write_file');
    await write.handler({ path: 'draft/methods.md', content: 'methods' });
    expect(writeProjectFile).toHaveBeenCalledWith(7, 'draft/methods.md', 'methods');
    expect(proposeEdit).not.toHaveBeenCalled();
  });
});

// --- Issue #41: deterministic reference correction tools ----------------------

describe('manage_references tools (issue #41)', () => {
  const LIBRARIAN = { ...RA_AGENT, tools: ['manage_references'] };
  const success = () => [
    { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } },
  ];

  async function refTools() {
    getAgentWithTools.mockResolvedValue(LIBRARIAN);
    sdkState.messages = success();
    const events = [];
    for await (const ev of runAgentTask({ role: 'ra', projectId: 7, input: 'go' })) events.push(ev);
    const { tools } = createSdkMcpServer.mock.calls.at(-1)[0];
    return {
      update: tools.find((t) => t.name === 'update_reference'),
      remove: tools.find((t) => t.name === 'remove_reference'),
    };
  }

  it('is gated by the manage_references tool slug', async () => {
    getAgentWithTools.mockResolvedValue(RA_AGENT); // no manage_references
    sdkState.messages = success();
    for await (const _ of runAgentTask({ role: 'ra', projectId: 7, input: 'go' })) { /* drain */ }
    const names = createSdkMcpServer.mock.calls.at(-1)[0].tools.map((t) => t.name);
    expect(names).not.toContain('update_reference');
    expect(names).not.toContain('remove_reference');
  });

  it('update_reference passes the raw input through (registry resync, #147), emits citation + file_change, returns the entry', async () => {
    updateReference.mockResolvedValueOnce({
      key: 'k', bibtex: '@article{k, year = {2024}}', path: 'draft/references.bib',
      source: 'registry', verification: { cite_key: 'k', status: 'verified', checked_against: 'Crossref 10.1/x' },
    });
    const { update } = await refTools();
    const result = await update.handler({ cite_key: 'k', doi: '10.1/x', path: 'draft/references.bib' });
    expect(updateReference).toHaveBeenCalledWith(7, 'k', { doi: '10.1/x' }, 'draft/references.bib');
    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toMatch(/Updated reference "k"/);
    expect(result.content[0].text).toMatch(/Verified against Crossref 10.1\/x/);
    expect(result.content[0].text).toContain('@article{k, year = {2024}}');
  });

  it('remove_reference deletes by cite key and emits file_change', async () => {
    const { remove } = await refTools();
    const result = await remove.handler({ cite_key: 'k', path: 'draft/references.bib' });
    expect(removeReference).toHaveBeenCalledWith(7, 'k', 'draft/references.bib');
    expect(result.content[0].text).toMatch(/Removed reference "k"/);
  });

  it('maps service errors (unknown cite key) to isError tool results', async () => {
    updateReference.mockRejectedValueOnce(new Error('No reference with cite key "nope"'));
    const { update } = await refTools();
    const result = await update.handler({ cite_key: 'nope', year: 2020, path: 'draft/references.bib' });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/update_reference failed: No reference/);
  });
});

// --- Issue #58: agents read, answer, and resolve margin comments --------------

describe('manage_comments tools (issue #58)', () => {
  const TRIAGER = { ...RA_AGENT, slug: 'reviewer', tools: ['manage_comments'] };
  const success = () => [
    { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } },
  ];
  const THREAD = {
    id: 5, path: 'draft/main.md', agent: null, userName: 'Ada', reviewerName: null,
    body: 'Clarify the estimand.', resolvedAt: null, orphaned: false,
    anchor: { quote: 'the estimand', start: 1, end: 13 },
    replies: [{ id: 6, agent: 'writer', userName: null, reviewerName: null, body: 'Will do.' }],
  };

  async function commentTools() {
    getAgentWithTools.mockResolvedValue(TRIAGER);
    sdkState.messages = success();
    for await (const _ of runAgentTask({ role: 'reviewer', projectId: 7, input: 'go' })) { /* drain */ }
    const { tools } = createSdkMcpServer.mock.calls.at(-1)[0];
    return {
      list: tools.find((t) => t.name === 'list_comments'),
      reply: tools.find((t) => t.name === 'reply_comment'),
      resolve: tools.find((t) => t.name === 'resolve_comment'),
    };
  }

  it('is gated by the manage_comments tool slug', async () => {
    getAgentWithTools.mockResolvedValue(RA_AGENT); // no manage_comments
    sdkState.messages = success();
    for await (const _ of runAgentTask({ role: 'ra', projectId: 7, input: 'go' })) { /* drain */ }
    const names = createSdkMcpServer.mock.calls.at(-1)[0].tools.map((t) => t.name);
    expect(names).not.toContain('list_comments');
    expect(names).not.toContain('reply_comment');
    expect(names).not.toContain('resolve_comment');
  });

  it('is withheld in compose mode like the other mutating tools', async () => {
    // file_read keeps the tool server non-empty once manage_comments is filtered
    getAgentWithTools.mockResolvedValue({ ...TRIAGER, tools: ['manage_comments', 'file_read'] });
    sdkState.messages = success();
    for await (const _ of runAgentTask({ role: 'reviewer', projectId: 7, input: 'go', compose: true })) { /* drain */ }
    const names = createSdkMcpServer.mock.calls.at(-1)[0].tools.map((t) => t.name);
    expect(names).not.toContain('list_comments');
    expect(names).not.toContain('resolve_comment');
  });

  it('list_comments shows open threads with author, anchor, and replies; hides resolved by default', async () => {
    listThreads.mockReturnValue([
      THREAD,
      { ...THREAD, id: 9, resolvedAt: '2026-08-06T00:00:00Z', replies: [] },
    ]);
    const { list } = await commentTools();
    const result = await list.handler({ path: 'draft/main.md', include_resolved: false });
    expect(listThreads).toHaveBeenCalledWith(7, { path: 'draft/main.md' });
    const text = result.content[0].text;
    expect(text).toContain('Comment 5 on draft/main.md [open] by Ada');
    expect(text).toContain('anchored to: "the estimand"');
    expect(text).toContain('↳ writer (agent): Will do.');
    expect(text).not.toContain('Comment 9');

    const all = await list.handler({ include_resolved: true });
    expect(listThreads).toHaveBeenLastCalledWith(7, { path: null });
    expect(all.content[0].text).toContain('Comment 9 on draft/main.md [resolved]');
  });

  it('list_comments reports an empty queue without erroring', async () => {
    listThreads.mockReturnValue([]);
    const { list } = await commentTools();
    const result = await list.handler({ include_resolved: false });
    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toBe('No open comment threads in this project.');
  });

  it('reply_comment files an agent-attributed reply on the thread', async () => {
    const { reply } = await commentTools();
    const result = await reply.handler({ comment_id: 5, body: 'Answered inline.' });
    expect(addReply).toHaveBeenCalledWith(7, 5, {
      body: 'Answered inline.', userId: null, agentSlug: 'reviewer', jobId: 42,
    });
    expect(result.content[0].text).toBe('Reply added to comment 5 on draft/main.md.');
  });

  it('resolve_comment files the note as a reply, then resolves stamping the task user', async () => {
    getAgentWithTools.mockResolvedValue(TRIAGER);
    sdkState.messages = success();
    for await (const _ of runAgentTask({ role: 'reviewer', projectId: 7, input: 'go', userId: 11 })) { /* drain */ }
    const { tools } = createSdkMcpServer.mock.calls.at(-1)[0];
    const resolve = tools.find((t) => t.name === 'resolve_comment');
    const result = await resolve.handler({ comment_id: 5, note: 'Fixed in the revision.' });
    expect(addReply).toHaveBeenCalledWith(7, 5, {
      body: 'Fixed in the revision.', userId: 11, agentSlug: 'reviewer', jobId: 42,
    });
    expect(setResolved).toHaveBeenCalledWith(7, 5, true, { userId: 11 });
    expect(result.content[0].text).toBe('Resolved comment 5 on draft/main.md.');
  });

  it('resolve_comment without a note skips the reply', async () => {
    const { resolve } = await commentTools();
    await resolve.handler({ comment_id: 5 });
    expect(addReply).not.toHaveBeenCalled();
    expect(setResolved).toHaveBeenCalledWith(7, 5, true, { userId: null });
  });

  it('maps service errors (reply to a non-root) to isError tool results', async () => {
    addReply.mockImplementationOnce(() => { throw new Error('Replies attach to the thread root'); });
    const { reply } = await commentTools();
    const result = await reply.handler({ comment_id: 6, body: 'x' });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/reply_comment failed: Replies attach/);
  });
});

// --- Story 007-001: user attribution on jobs/conversations/messages ----------

describe('user attribution (story 007-001)', () => {
  const successMessages = () => [
    { type: 'system', subtype: 'init', session_id: 'sess-1' },
    {
      type: 'assistant',
      message: {
        content: [
          { type: 'text', text: 'ok' },
          { type: 'tool_use', id: 't1', name: 'mcp__kuhn__read_file', input: { path: 'a.md' } },
        ],
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
    { type: 'result', subtype: 'success', session_id: 'sess-1', usage: { input_tokens: 1, output_tokens: 1 } },
  ];

  it('stamps each run\'s user on its job, conversation, and every message row — including a second user resuming the shared per-role session', async () => {
    sdkState.messages = successMessages();
    await collect({ role: 'ra', projectId: 1, input: 'question from A', userId: 1 });
    // User B continues the same project/agent stream (today's shared-session
    // behavior, story-013 known issue): B's rows still carry B, not A.
    sdkState.messages = successMessages();
    await collect({ role: 'ra', projectId: 1, input: 'question from B', sessionId: 'sess-1', userId: 2 });

    expect(createJob.mock.calls.map(([j]) => j.userId)).toEqual([1, 2]);
    expect(createConversation.mock.calls.map((c) => c[2])).toEqual([1, 2]);
    // user + assistant + tool rows all carry the run's user (007-001 AC)
    const byRun = logMessage.mock.calls.map(([m]) => [m.role, m.userId]);
    expect(byRun.slice(0, 3)).toEqual([['user', 1], ['assistant', 1], ['tool', 1]]);
    expect(byRun.slice(3)).toEqual([['user', 2], ['assistant', 2], ['tool', 2]]);
  });

  it('leaves user_id NULL when no session user is supplied', async () => {
    sdkState.messages = [
      { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    await collect({ role: 'ra', projectId: 1, input: 'go' });
    expect(createJob.mock.calls[0][0].userId).toBeNull();
    expect(logMessage.mock.calls[0][0].userId).toBeNull();
  });

  it('sub-agent dispatches inherit the dispatching user', async () => {
    getAgentWithTools.mockResolvedValue({ ...RA_AGENT, slug: 'pm', tools: ['spawn_agent'] });
    sdkState.messages = [
      { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    await collect({ role: 'pm', projectId: 1, input: 'go', userId: 5 });

    // Invoke the dispatch_agent handler the run registered with the MCP server.
    const dispatch = createSdkMcpServer.mock.calls[0][0].tools.find((t) => t.name === 'dispatch_agent');
    getAgentWithTools.mockResolvedValue(RA_AGENT);
    sdkState.messages = [
      { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    await dispatch.handler({ agent_slug: 'ra', task: 'find papers' });

    expect(createJob.mock.calls.map(([j]) => [j.role, j.userId])).toEqual([['pm', 5], ['ra', 5]]);
    expect(createJob.mock.calls.map(([j]) => j.parentJobId)).toEqual([null, 42]);
  });
});

describe('dispatch_agent product contract', () => {
  const success = (input = 1, output = 1) => [
    { type: 'assistant', message: { content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: input, output_tokens: output } } },
    { type: 'result', subtype: 'success', usage: { input_tokens: input, output_tokens: output } },
  ];

  it('shares one budget object between parent and child jobs', async () => {
    const budget = { used: 0, limit: 10_000, baseWeight: 5 };
    getAgentWithTools.mockResolvedValue({ ...RA_AGENT, slug: 'pm', model: 'claude-opus', tools: ['spawn_agent'] });
    sdkState.messages = success(10, 5);
    for await (const _event of runAgentTask(
      { role: 'pm', projectId: 1, input: 'delegate' },
      { budget },
    )) { /* drain */ }
    const parentUsage = budget.used;

    const dispatch = createSdkMcpServer.mock.calls[0][0].tools.find((t) => t.name === 'dispatch_agent');
    getAgentWithTools.mockResolvedValue({ ...RA_AGENT, model: 'claude-haiku' });
    sdkState.messages = success(20, 10);
    await dispatch.handler({ agent_slug: 'ra', task: 'find papers' });

    expect(budget.used).toBeGreaterThan(parentUsage);
    expect(createJob.mock.calls[1][0]).toMatchObject({ role: 'ra', parentJobId: 42 });
  });

  it('removes dispatch_agent at the configured maximum depth', async () => {
    getAgentWithTools.mockResolvedValue({ ...RA_AGENT, slug: 'writer', tools: ['spawn_agent'] });
    sdkState.messages = [{ type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } }];

    for await (const _event of runAgentTask(
      { role: 'writer', projectId: 1, input: 'go' },
      { depth: 2, parentJobId: 9, budget: { used: 0, limit: 100, baseWeight: 5 } },
    )) { /* drain */ }

    const options = sdkQuery.mock.calls[0][0].options;
    expect(options.allowedTools).not.toContain('mcp__kuhn__dispatch_agent');
    expect(options.mcpServers).toBeUndefined();
  });
});

// --- Story 029: transient model-provider error resilience --------------------

describe('transient API error retry (story 029)', () => {
  const overloaded = () => Object.assign(new Error('API Error: 529 Overloaded'), { status: 529 });

  it('retries on a 529, emitting a notice, then succeeds without a terminal error', async () => {
    let calls = 0;
    sdkState.generator = () => (async function* () {
      calls += 1;
      if (calls === 1) throw overloaded(); // first attempt fails before any output
      yield { type: 'result', subtype: 'success', session_id: 's', usage: { input_tokens: 1, output_tokens: 1 } };
    })();

    const events = await collect({ role: 'ra', projectId: 1, input: 'go' });

    expect(calls).toBe(2);
    const notice = events.find((e) => e.type === 'notice');
    expect(notice).toMatchObject({ type: 'notice', reason: 'provider_overloaded', attempt: 1, maxAttempts: 3 });
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
    expect(events.at(-1)).toMatchObject({ type: 'done' });
  });

  it('surfaces a terminal provider_overloaded error after exhausting retries', async () => {
    sdkState.generator = () => (async function* () {
      throw overloaded();
      // eslint-disable-next-line no-unreachable
      yield {};
    })();

    const events = await collect({ role: 'ra', projectId: 1, input: 'go' });

    // maxAttempts 3 → 3 notices, then a terminal tagged error
    expect(events.filter((e) => e.type === 'notice')).toHaveLength(3);
    const error = events.find((e) => e.type === 'error');
    expect(error).toMatchObject({ type: 'error', reason: 'provider_overloaded' });
    expect(error.message).toMatch(/overloaded/i);
    expect(events.find((e) => e.type === 'done')).toBeUndefined();
  });

  it('does not retry a non-transient error — surfaces it once, untagged', async () => {
    let calls = 0;
    sdkState.generator = () => (async function* () {
      calls += 1;
      throw new Error('schema validation failed');
      // eslint-disable-next-line no-unreachable
      yield {};
    })();

    const events = await collect({ role: 'ra', projectId: 1, input: 'go' });

    expect(calls).toBe(1);
    expect(events.find((e) => e.type === 'notice')).toBeUndefined();
    expect(events.at(-1)).toMatchObject({ type: 'error', message: 'schema validation failed' });
    expect(events.at(-1).reason).toBeUndefined();
  });

  it('hands back the session id on a terminal transient error so a chat retry can resume', async () => {
    sdkState.generator = () => (async function* () {
      yield { type: 'system', subtype: 'init', session_id: 'sess-resume' };
      throw overloaded();
    })();

    const events = await collect({ role: 'ra', projectId: 1, input: 'go' });
    const error = events.find((e) => e.type === 'error');
    expect(error).toMatchObject({ reason: 'provider_overloaded', sessionId: 'sess-resume' });
  });
});

describe('resume after a dead session (issue #109)', () => {
  const deadResult = (id) => ({
    type: 'result', subtype: 'error_during_execution', is_error: true,
    errors: [`No conversation found with session ID: ${id}`], usage: { input_tokens: 0, output_tokens: 0 },
  });

  it('continues in a fresh session seeded from the transcript when the provider no longer holds the resumed one', async () => {
    getSessionTranscript.mockResolvedValueOnce({
      job: { id: 41, status: 'error', error: 'token budget exceeded' },
      messages: [
        { role: 'user', content: 'Draft the intro' },
        { role: 'assistant', content: 'Drafted section 1.', tool_calls: [{ id: 't1', name: 'write_file', input: { path: 'draft/main.md' } }] },
        { role: 'tool', content: 'Saved draft/main.md', tool_call_id: 't1', is_error: 0 },
      ],
    });
    let calls = 0;
    sdkState.generator = () => (async function* () {
      calls += 1;
      if (calls === 1) {
        yield { type: 'system', subtype: 'init', session_id: 'dead' };
        yield deadResult('dead');
        return;
      }
      yield { type: 'system', subtype: 'init', session_id: 'fresh' };
      yield { type: 'assistant', message: { content: [{ type: 'text', text: 'Continuing from section 2.' }], usage: { input_tokens: 10, output_tokens: 5 } } };
      yield { type: 'result', subtype: 'success', session_id: 'fresh', usage: { input_tokens: 10, output_tokens: 5 } };
    })();

    const events = await collect({ role: 'ra', projectId: 1, input: 'keep going', sessionId: 'dead' });

    expect(calls).toBe(2);
    expect(getSessionTranscript).toHaveBeenCalledWith('dead', expect.objectContaining({ limit: expect.any(Number) }));
    // First attempt resumed the dead id; the fallback never hands it back.
    const [first, second] = sdkQuery.mock.calls.map((c) => c[0]);
    expect(first.options.resume).toBe('dead');
    expect(first.prompt).toBe('keep going');
    expect(second.options.resume).toBeUndefined();
    expect(second.prompt).toContain('<session_handoff>');
    expect(second.prompt).toContain('It stopped with: token budget exceeded.');
    expect(second.prompt).toContain('[USER]\nDraft the intro');
    expect(second.prompt).toContain('[write_file result]\nSaved draft/main.md');
    expect(second.prompt.endsWith('keep going')).toBe(true);
    // The client is told, no error surfaces, and done carries the NEW session.
    expect(events.find((e) => e.type === 'notice')).toMatchObject({ reason: 'session_reconstructed', jobId: 42 });
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
    expect(events.at(-1)).toMatchObject({ type: 'done', sessionId: 'fresh' });
    expect(updateJob).toHaveBeenCalledWith(42, { sessionId: 'fresh' });
    expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'done' }));
  });

  it('still falls back (with a bare note) when the transcript lookup fails', async () => {
    getSessionTranscript.mockRejectedValueOnce(new Error('db down'));
    let calls = 0;
    sdkState.generator = () => (async function* () {
      calls += 1;
      if (calls === 1) { yield deadResult('dead'); return; }
      yield { type: 'system', subtype: 'init', session_id: 'fresh' };
      yield { type: 'result', subtype: 'success', session_id: 'fresh', usage: { input_tokens: 1, output_tokens: 1 } };
    })();

    const events = await collect({ role: 'ra', projectId: 1, input: 'go', sessionId: 'dead' });

    expect(calls).toBe(2);
    expect(sdkQuery.mock.calls[1][0].prompt).toContain('Kuhn has no record of that session either');
    expect(events.at(-1)).toMatchObject({ type: 'done', sessionId: 'fresh' });
  });

  it('takes the fallback once: a second dead-session failure is terminal', async () => {
    let calls = 0;
    sdkState.generator = () => (async function* () {
      calls += 1;
      yield deadResult(calls === 1 ? 'dead' : 'none');
    })();

    const events = await collect({ role: 'ra', projectId: 1, input: 'go', sessionId: 'dead' });

    expect(calls).toBe(2);
    const error = events.find((e) => e.type === 'error');
    expect(error.message).toContain('No conversation found');
    expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'error' }));
  });

  it('does not fall back on a task that never asked to resume', async () => {
    sdkState.messages = [deadResult('x')];
    const events = await collect({ role: 'ra', projectId: 1, input: 'go' });
    expect(sdkQuery).toHaveBeenCalledTimes(1);
    expect(getSessionTranscript).not.toHaveBeenCalled();
    expect(events.find((e) => e.type === 'error')).toBeDefined();
  });

  it('persists the partial record when the budget cutoff stops the run', async () => {
    sdkState.messages = [
      { type: 'assistant', message: { content: [{ type: 'text', text: 'huge turn' }], usage: { input_tokens: 400000, output_tokens: 1000 } } },
      { type: 'result', subtype: 'success', usage: {} },
    ];
    await collect({ role: 'ra', projectId: 1, input: 'go' });
    const call = updateJob.mock.calls.find(([, fields]) => fields.continuation);
    expect(call).toBeDefined();
    expect(call[1].continuation.messages[0]).toMatchObject({ role: 'user' });
  });
});

describe('normalizeProviderError (story 029, STH-7)', () => {
   // The retryable set is story 029's historical transient classification,
   // now owned by the provider-neutral contract (the runtime adapter
   // surfaces these as its terminal `error` events; the product layer keeps
   // the retry/backoff policy).
   it('classifies overload / rate-limit / 5xx / network as retryable provider failures', async () => {
     const { normalizeProviderError } = await import('./provider-runtime/contract.js');
     expect(normalizeProviderError(Object.assign(new Error('x'), { status: 529 }))).toMatchObject({ code: 'overloaded', retryable: true });
     expect(normalizeProviderError(Object.assign(new Error('x'), { status: 503 }))).toMatchObject({ code: 'server', retryable: true });
     expect(normalizeProviderError(new Error('API Error: 429 rate limit'))).toMatchObject({ code: 'rate_limit', retryable: true });
     expect(normalizeProviderError(new Error('Overloaded'))).toMatchObject({ code: 'overloaded', retryable: true });
     expect(normalizeProviderError(new Error('read ECONNRESET'))).toMatchObject({ code: 'network', retryable: true });
     expect(normalizeProviderError(new Error('getaddrinfo EAI_AGAIN'))).toMatchObject({ code: 'network', retryable: true });
     expect(normalizeProviderError(new Error('read ETIMEDOUT'))).toMatchObject({ code: 'timeout', retryable: true });
   });

   it('classifies non-retryable failures and unknown shapes', async () => {
     const { normalizeProviderError } = await import('./provider-runtime/contract.js');
     expect(normalizeProviderError(Object.assign(new Error('x'), { status: 400 }))).toMatchObject({ code: 'invalid_request', retryable: false });
     expect(normalizeProviderError(Object.assign(new Error('x'), { status: 401 }))).toMatchObject({ code: 'auth', retryable: false });
     expect(normalizeProviderError(new Error('content policy violation'))).toMatchObject({ code: 'safety', retryable: false });
     expect(normalizeProviderError(new Error('maximum context length exceeded'))).toMatchObject({ code: 'context_overflow', retryable: false });
     expect(normalizeProviderError(new Error('Unknown agent role: nope'))).toMatchObject({ code: 'provider_error', retryable: false });
     expect(normalizeProviderError(null)).toMatchObject({ code: 'provider_error', retryable: false });
   });

   it('classifies cancellation only on strong signals, never on wording', async () => {
     const { normalizeProviderError } = await import('./provider-runtime/contract.js');
     expect(normalizeProviderError(new Error('request cancelled due to rate limit'), { stopReason: 'aborted' })).toMatchObject({ code: 'cancelled', retryable: false });
     const abortErr = new Error('aborted');
     abortErr.name = 'AbortError';
     expect(normalizeProviderError(abortErr)).toMatchObject({ code: 'cancelled', retryable: false });
     // A rate-limit notice that mentions cancellation keeps its retryable
     // category.
     expect(normalizeProviderError(new Error('cancelled due to rate limit'))).toMatchObject({ code: 'rate_limit', retryable: true });
   });
 });

// --- Story 020: model-cost-weighted budget accounting ------------------------

describe('weighted token budget (story 020)', () => {
  const turn = (inputTokens, outputTokens) => ({
    type: 'assistant',
    message: { content: [{ type: 'text', text: 'turn' }], usage: { input_tokens: inputTokens, output_tokens: outputTokens } },
  });
  const success = { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } };

  async function collectWithBudget(model, budget) {
    getAgentWithTools.mockResolvedValue({ ...RA_AGENT, model });
    sdkState.messages = [turn(3000, 1000), success];
    const events = [];
    for await (const ev of runAgentTask({ role: 'ra', projectId: 1, input: 'go' }, { budget })) {
      events.push(ev);
    }
    return events;
  }

  it('burns the budget slower for cheap models than for the root tier', async () => {
    // Opus-rooted budget (baseWeight 5): 4000 Haiku tokens count as 800
    const budget = { used: 0, limit: 1000, baseWeight: 5 };
    const events = await collectWithBudget('claude-haiku-4-5', budget);
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
    expect(budget.used).toBeCloseTo(800);
  });

  it('counts root-tier tokens at full weight', async () => {
    const budget = { used: 0, limit: 1000, baseWeight: 5 };
    const events = await collectWithBudget('claude-opus-4-8', budget);
    expect(events.find((e) => e.type === 'error')?.message).toMatch(/token budget exceeded/i);
    expect(budget.used).toBeCloseTo(4000);
  });

  it('pins the base weight to the root agent model', async () => {
    // Haiku root: its own tokens count 1:1 even though haiku weighs 1
    const budget = { used: 0, limit: 5000 };
    await collectWithBudget('claude-haiku-4-5', budget);
    expect(budget.baseWeight).toBe(1);
    expect(budget.used).toBeCloseTo(4000);
  });
});

// --- Story 012: PM agent interview tools ------------------------------------

const PM_AGENT = {
  slug: 'pm',
  name: 'Project Manager',
  system_prompt: 'You are the PM.',
  tools: ['file_read', 'file_list', 'spawn_agent', 'ask_user', 'project_config'],
};

describe('PM agent tools (story 012)', () => {
  beforeEach(() => {
    getAgentWithTools.mockResolvedValue(PM_AGENT);
  });

  it('exposes ask_user and save_project_config to the pm role', async () => {
    sdkState.messages = [
      { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    await collect({ role: 'pm', projectId: 1, input: 'go' });
    const options = sdkQuery.mock.calls[0][0].options;
    expect(options.allowedTools).toContain('mcp__kuhn__ask_user');
    expect(options.allowedTools).toContain('mcp__kuhn__save_project_config');
    expect(options.allowedTools).toContain('mcp__kuhn__dispatch_agent');
  });

  it('ask_user emits a question event and blocks until the reply is delivered', async () => {
    // Simulate the SDK executing the blocking ask_user tool mid-stream
    sdkState.generator = async function* () {
      const { tools } = createSdkMcpServer.mock.calls[0][0];
      const askUser = tools.find((t) => t.name === 'ask_user');
      const result = await askUser.handler({ question: 'What type of document?' });
      yield {
        type: 'assistant',
        message: {
          content: [{ type: 'text', text: `Answer: ${result.content[0].text}` }],
          usage: { input_tokens: 1, output_tokens: 1 },
        },
      };
      yield { type: 'result', subtype: 'success', session_id: 's', usage: { input_tokens: 1, output_tokens: 1 } };
    };

    const events = [];
    for await (const ev of runAgentTask({ role: 'pm', projectId: 1, input: 'start' })) {
      events.push(ev);
      if (ev.type === 'question') {
        // The reply route resolves the registry entry keyed by the job id
        expect(deliverReply(42, 'An NIH R01 grant')).toBe(true);
      }
    }

    expect(events.find((e) => e.type === 'question')).toEqual({
      type: 'question',
      agent: 'pm',
      jobId: 42,
      content: 'What type of document?',
    });
    expect(events.find((e) => e.type === 'text')).toMatchObject({ content: 'Answer: An NIH R01 grant' });
    expect(events.at(-1)).toMatchObject({ type: 'done', jobId: 42 });
  });

  it('emits question_expired and a defaults nudge when the question times out (story 020)', async () => {
    vi.useFakeTimers();
    try {
      sdkState.generator = async function* () {
        const { tools } = createSdkMcpServer.mock.calls[0][0];
        const askUser = tools.find((t) => t.name === 'ask_user');
        const result = await askUser.handler({ question: 'Anyone home?' });
        yield {
          type: 'assistant',
          message: {
            content: [{ type: 'text', text: result.content[0].text }],
            usage: { input_tokens: 1, output_tokens: 1 },
          },
        };
        yield { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } };
      };

      const events = [];
      for await (const ev of runAgentTask({ role: 'pm', projectId: 1, input: 'start' })) {
        events.push(ev);
        // Nobody answers: run the clock past the question timeout
        if (ev.type === 'question') await vi.advanceTimersByTimeAsync(15 * 60 * 1000 + 1);
      }

      expect(events.find((e) => e.type === 'question_expired')).toEqual({
        type: 'question_expired',
        agent: 'pm',
        jobId: 42,
      });
      expect(events.find((e) => e.type === 'text')?.content).toMatch(/No reply received/);
      expect(events.at(-1)).toMatchObject({ type: 'done' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancels a pending question when the consumer stops early', async () => {
    sdkState.generator = async function* () {
      const { tools } = createSdkMcpServer.mock.calls[0][0];
      const askUser = tools.find((t) => t.name === 'ask_user');
      await askUser.handler({ question: 'Still there?' });
      yield { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } };
    };

    for await (const ev of runAgentTask({ role: 'pm', projectId: 1, input: 'start' })) {
      if (ev.type === 'question') break; // browser disconnected
    }

    expect(hasPendingQuestion(42)).toBe(false);
    expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'cancelled' }));
  });

  it('save_project_config updates the project record and writes project.json', async () => {
    sdkState.messages = [
      { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    await collect({ role: 'pm', projectId: 5, input: 'go' });

    const { tools } = createSdkMcpServer.mock.calls[0][0];
    const save = tools.find((t) => t.name === 'save_project_config');
    const result = await save.handler({
      title: 'GLP-1 RWE Study',
      project_type: 'rwe-protocol',
      research_question: 'Does GLP-1 use reduce MACE in T2D?',
      deliverables: ['FDA RWE protocol'],
      timeline: 'Draft by 2026-08-01',
      source_materials: ['FDA RWE guidance 2023'],
    });

    expect(result.isError).toBeUndefined();
    // The project keeps the user's chosen name — only the type and config are
    // updated; the manuscript title lives in config.title (story: rename).
    expect(updateProjectConfig).toHaveBeenCalledWith(5, {
      projectType: 'rwe-protocol',
      config: expect.objectContaining({
        title: 'GLP-1 RWE Study',
        project_type: 'rwe-protocol',
        research_question: 'Does GLP-1 use reduce MACE in T2D?',
        deliverables: ['FDA RWE protocol'],
        timeline: 'Draft by 2026-08-01',
        source_materials: ['FDA RWE guidance 2023'],
      }),
    });
    expect(writeProjectFile).toHaveBeenCalledWith(5, 'project.json', expect.stringContaining('GLP-1 RWE Study'));
  });

  it('save_project_config surfaces failures as tool errors', async () => {
    sdkState.messages = [
      { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    await collect({ role: 'pm', projectId: 5, input: 'go' });
    updateProjectConfig.mockRejectedValueOnce(new Error('db down'));

    const { tools } = createSdkMcpServer.mock.calls[0][0];
    const save = tools.find((t) => t.name === 'save_project_config');
    const result = await save.handler({
      title: 't',
      project_type: 'manuscript',
      research_question: 'q',
      deliverables: ['d'],
      timeline: 'now',
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/db down/);
  });
});

// --- Story 027: survive a disconnect while parked on a question -------------

// --- Issue #113 item 5: concurrency caps ------------------------------------

describe('concurrency caps (issue #113 item 5)', () => {
  beforeEach(() => {
    getAgentWithTools.mockResolvedValue(PM_AGENT);
  });

  it('passes the org ceilings to createJob for a top-level run', async () => {
    sdkState.messages = [
      { type: 'result', subtype: 'success', session_id: 's', usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    await collect({ role: 'pm', projectId: 1, input: 'go', userId: 4 });
    expect(createJob).toHaveBeenLastCalledWith(
      expect.objectContaining({ role: 'pm', userId: 4 }),
      { limits: { orgId: 3, perUser: 4, perOrg: 16 } },
    );
  });

  it('turns a refusal into a concurrency_limit error before any job or provider call, and announces nothing', async () => {
    const refusal = Object.assign(new Error('You already have 2 of 2 runs in progress. Wait for one to finish, or stop it, before starting another.'), {
      code: 'concurrency_limit', scope: 'user', used: 2, limit: 2,
    });
    createJob.mockRejectedValueOnce(refusal);
    const seen = [];
    const off = subscribeOrgEvents(3, (e) => { if (e.type === 'chat') seen.push(e); });
    let events;
    try {
      events = await collect({ role: 'pm', projectId: 1, input: 'go', userId: 4, chatId: 9 });
    } finally {
      off();
    }
    expect(events).toEqual([{
      type: 'error', agent: 'pm', reason: 'concurrency_limit', message: refusal.message,
      runs: { scope: 'user', used: 2, limit: 2 },
    }]);
    expect(sdkQuery).not.toHaveBeenCalled();
    expect(updateJob).not.toHaveBeenCalled();
    expect(seen).toEqual([]);
  });
});

// --- Issue #113 item 3: chat activity on the org feed ----------------------

describe('chat activity announcements (issue #113 item 3)', () => {
  beforeEach(() => {
    getAgentWithTools.mockResolvedValue(PM_AGENT);
  });
  const chatEvents = () => {
    const seen = [];
    const off = subscribeOrgEvents(3, (e) => { if (e.type === 'chat') seen.push(e); });
    return { seen, off };
  };

  it('announces running at the start and idle at the done terminal of a chat run', async () => {
    sdkState.messages = [
      { type: 'result', subtype: 'success', session_id: 's', usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    const { seen, off } = chatEvents();
    try {
      await collect({ role: 'pm', projectId: 1, input: 'go', chatId: 9, userId: 4 });
    } finally {
      off();
    }
    expect(seen.map((e) => e.status)).toEqual(['running', 'idle']);
    expect(seen[0]).toMatchObject({ type: 'chat', chatId: 9, projectId: 1, userId: 4, agent: 'pm', jobId: 42, question: null });
  });

  it('announces nothing for a run without a chat (compose, seeding, dispatch)', async () => {
    sdkState.messages = [
      { type: 'result', subtype: 'success', session_id: 's', usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    const { seen, off } = chatEvents();
    try {
      await collect({ role: 'pm', projectId: 1, input: 'go' });
    } finally {
      off();
    }
    expect(seen).toEqual([]);
  });

  it('stamps waiting_for_user on the job and announces the question while ask_user is parked, running again on the reply', async () => {
    sdkState.generator = async function* () {
      const { tools } = createSdkMcpServer.mock.calls[0][0];
      const askUser = tools.find((t) => t.name === 'ask_user');
      const result = await askUser.handler({ question: 'Which journal?' });
      yield {
        type: 'assistant',
        message: { content: [{ type: 'text', text: `Answer: ${result.content[0].text}` }], usage: { input_tokens: 1, output_tokens: 1 } },
      };
      yield { type: 'result', subtype: 'success', session_id: 's', usage: { input_tokens: 1, output_tokens: 1 } };
    };
    const { seen, off } = chatEvents();
    try {
      for await (const ev of runAgentTask({ role: 'pm', projectId: 1, input: 'start', chatId: 9, detachable: true })) {
        if (ev.type === 'question') {
          // Let the park announcement land before answering.
          await new Promise((r) => setTimeout(r, 10));
          deliverReply(42, 'JAMA');
        }
      }
    } finally {
      off();
    }
    expect(seen.map((e) => [e.status, e.question])).toEqual([
      ['running', null], ['waiting_for_user', 'Which journal?'], ['running', null], ['idle', null],
    ]);
    expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'waiting_for_user', waitingSince: expect.any(String) }));
    expect(updateJob).toHaveBeenCalledWith(42, { status: 'running', waitingSince: null });
  });

  it('announces idle when the user stops a run parked on a question, without marking it running again', async () => {
    sdkState.generator = async function* () {
      const { tools } = createSdkMcpServer.mock.calls[0][0];
      const askUser = tools.find((t) => t.name === 'ask_user');
      await askUser.handler({ question: 'Still there?' });
      yield { type: 'result', subtype: 'success', session_id: 's', usage: { input_tokens: 1, output_tokens: 1 } };
    };
    const { seen, off } = chatEvents();
    try {
      for await (const ev of runAgentTask({ role: 'pm', projectId: 1, input: 'start', chatId: 9, detachable: true })) {
        if (ev.type === 'question') {
          await new Promise((r) => setTimeout(r, 10));
          await cancelRun(getRun(42).state, { reason: 'user' });
        }
      }
    } finally {
      off();
    }
    expect(seen.map((e) => e.status)).toEqual(['running', 'waiting_for_user', 'idle']);
    expect(updateJob).not.toHaveBeenCalledWith(42, { status: 'running', waitingSince: null });
  });
});

describe('ask_user reconnect (story 027)', () => {
  beforeEach(() => {
    getAgentWithTools.mockResolvedValue(PM_AGENT);
  });

  // SDK loop that parks in ask_user, then answers and finishes once unblocked.
  const askThenAnswer = () => async function* () {
    const { tools } = createSdkMcpServer.mock.calls[0][0];
    const askUser = tools.find((t) => t.name === 'ask_user');
    const result = await askUser.handler({ question: 'What type of document?' });
    yield {
      type: 'assistant',
      message: { content: [{ type: 'text', text: `Answer: ${result.content[0].text}` }], usage: { input_tokens: 1, output_tokens: 1 } },
    };
    yield { type: 'result', subtype: 'success', session_id: 's', usage: { input_tokens: 1, output_tokens: 1 } };
  };

  it('keeps a detachable run alive when the consumer drops mid-question, then reconnects to finish it', async () => {
    sdkState.generator = askThenAnswer();

    // First connection drops at the question (browser disconnected)
    for await (const ev of runAgentTask({ role: 'pm', projectId: 1, input: 'start', detachable: true })) {
      if (ev.type === 'question') break;
    }

    // The run is left alive and parked — NOT interrupted or cancelled
    expect(sdkState.interrupt).not.toHaveBeenCalled();
    expect(updateJob).not.toHaveBeenCalledWith(42, expect.objectContaining({ status: 'cancelled' }));
    expect(hasPendingQuestion(42)).toBe(true);
    const run = getRun(42);
    expect(run).toBeDefined();
    expect(run.consumerAttached).toBe(false);

    // Reconnect: the question is re-emitted, then the agent continues once answered
    const events = [];
    for await (const ev of reattach(run)) {
      events.push(ev);
      if (ev.type === 'question') deliverReply(42, 'An NIH R01 grant');
    }
    expect(events[0]).toEqual({ type: 'question', agent: 'pm', jobId: 42, content: 'What type of document?' });
    expect(events.find((e) => e.type === 'text')).toMatchObject({ content: 'Answer: An NIH R01 grant' });
    expect(events.at(-1)).toMatchObject({ type: 'done', jobId: 42 });
    // Terminal completion removes the run from the registry
    expect(getRun(42)).toBeUndefined();
  });

  it('still interrupts and cancels a NON-detachable run that drops mid-question', async () => {
    sdkState.generator = askThenAnswer();

    for await (const ev of runAgentTask({ role: 'pm', projectId: 1, input: 'start' })) {
      if (ev.type === 'question') break; // browser disconnected; not detachable
    }

    expect(hasPendingQuestion(42)).toBe(false);
    expect(sdkState.interrupt).toHaveBeenCalled();
    expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'cancelled' }));
    expect(getRun(42)).toBeUndefined();
  });

  // Issue #113 item 2: a chat turn (chatId set) is kept alive on ANY
  // disconnect — the user switched projects or reloaded — and re-attaches
  // to what buffered meanwhile.
  const sayThenWait = (gate) => async function* () {
    yield {
      type: 'assistant',
      message: { content: [{ type: 'text', text: 'first turn' }], usage: { input_tokens: 1, output_tokens: 1 } },
    };
    await gate.promise;
    yield {
      type: 'assistant',
      message: { content: [{ type: 'text', text: 'second turn' }], usage: { input_tokens: 1, output_tokens: 1 } },
    };
    yield { type: 'result', subtype: 'success', session_id: 's', usage: { input_tokens: 1, output_tokens: 1 } };
  };
  const makeGate = () => { const g = {}; g.promise = new Promise((r) => { g.release = r; }); return g; };

  it('keeps a chat run alive when its consumer drops mid-turn and replays the buffered turns on reconnect', async () => {
    const gate = makeGate();
    sdkState.generator = sayThenWait(gate);

    for await (const ev of runAgentTask({ role: 'pm', projectId: 1, input: 'start', chatId: 9, detachable: true })) {
      if (ev.type === 'text') break; // the browser went away mid-run
    }
    expect(sdkState.interrupt).not.toHaveBeenCalled();
    expect(updateJob).not.toHaveBeenCalledWith(42, expect.objectContaining({ status: 'cancelled' }));
    const run = getRun(42);
    expect(run).toBeDefined();
    expect(run.consumerAttached).toBe(false);
    expect(run.channel.detached).toBe(true);
    expect(run).toMatchObject({ userId: null, chatId: 9 });

    gate.release();
    // Let the second turn land in the buffer while nobody is attached.
    await new Promise((r) => setTimeout(r, 20));
    const events = [];
    for await (const ev of reattach(run)) events.push(ev);
    expect(events.map((e) => e.type)).toContain('text');
    expect(events.find((e) => e.type === 'text')).toMatchObject({ content: 'second turn' });
    expect(events.at(-1)).toMatchObject({ type: 'done', jobId: 42 });
    expect(getRun(42)).toBeUndefined();
  });

  it('still cancels a detachable run WITHOUT a chat that drops mid-turn (compose, dispatch)', async () => {
    const gate = makeGate();
    sdkState.generator = sayThenWait(gate);
    for await (const ev of runAgentTask({ role: 'pm', projectId: 1, input: 'start', detachable: true })) {
      if (ev.type === 'text') break;
    }
    expect(sdkState.interrupt).toHaveBeenCalled();
    expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'cancelled' }));
    expect(getRun(42)).toBeUndefined();
    gate.release();
  });

  it('does not register a run that finishes normally without disconnect', async () => {
    sdkState.messages = [
      { type: 'result', subtype: 'success', session_id: 's', usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    await collect({ role: 'pm', projectId: 1, input: 'go' }); // not detachable
    expect(getRun(42)).toBeUndefined();
  });
});

// --- Story 006-003: search_org_knowledge agent tool ---------------------------

describe('search_org_knowledge (story 006-003)', () => {
  // The suspension gate (011-001, fix I4) reads organizations.status from the
  // real (in-memory, otherwise schemaless) db.js. Give it just that table:
  // org 3 is what the mocked getProject reports for every project.
  beforeAll(async () => {
    const { exec, querySync } = await import('../db.js');
    exec(`CREATE TABLE IF NOT EXISTS organizations (
      id INTEGER PRIMARY KEY, name TEXT, slug TEXT,
      status TEXT NOT NULL DEFAULT 'active'
    )`);
    querySync("INSERT OR IGNORE INTO organizations (id, name, slug) VALUES (3, 'Org', 'org')");
  });

  const ADVISOR = {
    slug: 'advisor',
    name: 'Domain Expert (Advisor)',
    system_prompt: 'You are the advisor.',
    tools: ['file_read', 'search_org_knowledge'],
  };
  const success = [
    { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } },
  ];

  async function orgSearchTool(role = 'advisor', projectId = 5) {
    sdkState.messages = success;
    await collect({ role, projectId, input: 'go' });
    const { tools } = createSdkMcpServer.mock.calls[0][0];
    return tools.find((t) => t.name === 'search_org_knowledge');
  }

  it('is exposed only to roles with the agent_tools assignment', async () => {
    getAgentWithTools.mockResolvedValue(ADVISOR);
    sdkState.messages = success;
    await collect({ role: 'advisor', projectId: 1, input: 'go' });
    expect(sdkQuery.mock.calls[0][0].options.allowedTools).toContain('mcp__kuhn__search_org_knowledge');

    // An agent without the assignment (the default RA fixture) never sees it
    getAgentWithTools.mockResolvedValue(RA_AGENT);
    sdkState.messages = success;
    await collect({ role: 'ra', projectId: 1, input: 'go' });
    expect(sdkQuery.mock.calls[1][0].options.allowedTools).not.toContain('mcp__kuhn__search_org_knowledge');
    const { tools } = createSdkMcpServer.mock.calls[1][0];
    expect(tools.find((t) => t.name === 'search_org_knowledge')).toBeUndefined();
  });

  it("resolves the org from the task project's org_id and returns passages with provenance", async () => {
    getAgentWithTools.mockResolvedValue(ADVISOR);
    searchOrgKnowledge.mockReturnValueOnce([
      {
        docId: 9, title: 'rwe-protocol/framework', filename: 'framework.pdf',
        headingPath: 'Considerations > Data Quality', seq: 3,
        snippet: '…>>real-world data<< must be fit for use…', rank: -4.2,
      },
      {
        docId: 12, title: null, filename: 'heliotrope.txt',
        headingPath: null, seq: 0, snippet: '…>>heliotrope<< pigment…', rank: -3.1,
      },
    ]);

    const searchTool = await orgSearchTool('advisor', 5);
    const result = await searchTool.handler({ query: 'real-world data quality', limit: 8 });

    // Org derived server-side from project 5 (mocked getProject → org_id 3);
    // the tool schema has no org parameter for the agent to set.
    expect(searchOrgKnowledge).toHaveBeenCalledWith(3, 'real-world data quality', 8);
    expect(Object.keys(searchTool.schema)).toEqual(['query', 'limit']);

    expect(result.isError).toBeUndefined();
    const text = result.content[0].text;
    // Provenance line: document (title, falling back to filename) + section
    expect(text).toContain('Source: "rwe-protocol/framework" (framework.pdf) — section: Considerations > Data Quality');
    expect(text).toContain('real-world data');
    expect(text).toContain('Source: "heliotrope.txt" (heliotrope.txt)');
  });

  it('reports an empty library as a graceful no-retry result, not an error', async () => {
    getAgentWithTools.mockResolvedValue(ADVISOR);
    hasReadyOrgDocuments.mockReturnValueOnce(false);

    const searchTool = await orgSearchTool();
    const result = await searchTool.handler({ query: 'style guide', limit: 8 });

    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toMatch(/no library documents yet/i);
    expect(result.content[0].text).toMatch(/do not retry/i);
    expect(searchOrgKnowledge).not.toHaveBeenCalled();
  });

  it('distinguishes zero matches (in a populated library) from an empty library', async () => {
    getAgentWithTools.mockResolvedValue(ADVISOR);
    searchOrgKnowledge.mockReturnValueOnce([]);

    const searchTool = await orgSearchTool();
    const result = await searchTool.handler({ query: 'zeugma', limit: 8 });

    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toMatch(/No org library passages matched "zeugma"/);
  });

  it('surfaces backend failures as tool errors', async () => {
    getAgentWithTools.mockResolvedValue(ADVISOR);
    searchOrgKnowledge.mockImplementationOnce(() => { throw new Error('fts index corrupt'); });

    const searchTool = await orgSearchTool();
    const result = await searchTool.handler({ query: 'anything', limit: 8 });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/fts index corrupt/);
  });

  it('refuses with "organization suspended" instead of results when the org is suspended (011-001 I4)', async () => {
    const { querySync } = await import('../db.js');
    getAgentWithTools.mockResolvedValue(ADVISOR);
    searchOrgKnowledge.mockReturnValueOnce([{ docId: 1, title: 't', filename: 'f', headingPath: null, seq: 0, snippet: 'x', rank: -1 }]);
    querySync("UPDATE organizations SET status = 'suspended' WHERE id = 3");
    try {
      const searchTool = await orgSearchTool();
      const result = await searchTool.handler({ query: 'anything', limit: 8 });
      expect(result.isError).toBeUndefined();
      expect(result.content[0].text).toMatch(/organization suspended/i);
      expect(result.content[0].text).toMatch(/do not retry/i);
      expect(searchOrgKnowledge).not.toHaveBeenCalled();
    } finally {
      querySync("UPDATE organizations SET status = 'active' WHERE id = 3");
    }
  });
});

// --- Story 012-002: move_file emits one identity-preserving 'moved' event -----

describe('move_file tool (story 012-002)', () => {
  const ORGANIZER = { ...RA_AGENT, tools: ['file_move'] };

  // Drives the tool from INSIDE a live run: the channel is still open, so both
  // the agent event stream and the project feed see what the move emits.
  async function runMove(args) {
    getAgentWithTools.mockResolvedValue(ORGANIZER);
    let result;
    sdkState.generator = async function* () {
      const { tools } = createSdkMcpServer.mock.calls.at(-1)[0];
      const move = tools.find((t) => t.name === 'move_file');
      result = await move.handler(args);
      yield { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } };
    };
    const feed = [];
    const unsubscribe = subscribeProjectEvents(7, (e) => feed.push(e));
    const events = await collect({ role: 'ra', projectId: 7, input: 'organize' });
    unsubscribe();
    return {
      result,
      changes: events.filter((e) => e.type === 'file_change'),
      feedChanges: feed.filter((e) => e.type === 'file_change'),
    };
  }

  it('pushes ONE moved event with the canonical paths, never a delete+create pair', async () => {
    // The model's raw arguments are not canonical; storage reports what it
    // actually renamed, and that is what has to be published.
    moveProjectEntry.mockResolvedValueOnce({ from: 'sources/protocol.pdf', to: 'seed_docs/protocol.pdf' });

    const { result, changes, feedChanges } = await runMove({ from: './sources/protocol.pdf', to: 'seed_docs/protocol.pdf' });

    expect(moveProjectEntry).toHaveBeenCalledWith(7, './sources/protocol.pdf', 'seed_docs/protocol.pdf');
    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toBe('Moved sources/protocol.pdf → seed_docs/protocol.pdf');

    const moved = {
      type: 'file_change',
      agent: 'ra',
      path: 'seed_docs/protocol.pdf',
      kind: 'moved',
      meta: { from: 'sources/protocol.pdf' },
    };
    expect(changes).toEqual([moved]);
    // Deduped by the hub's WeakSet: the direct publish and the channel tee
    // offer the same object, and the feed still sees exactly one envelope.
    expect(feedChanges).toHaveLength(1);
    expect(feedChanges[0]).toMatchObject(moved);
  });

  it('routes the rewrite through applyMove with job/user attribution, not a bare activity row', async () => {
    moveProjectEntry.mockResolvedValueOnce({ from: 'a.md', to: 'dir/a.md' });

    await runMove({ from: 'a.md', to: 'dir/a.md' });

    expect(applyMove).toHaveBeenCalledTimes(1);
    expect(applyMove).toHaveBeenCalledWith(7, 'a.md', 'dir/a.md', {
      agentSlug: 'ra', jobId: 42, userId: null,
    });
    // No delete/create rows: applyMove owns the single 'moved' row.
    expect(recordFileEvent).not.toHaveBeenCalled();
  });

  it('refuses the move when a pending proposal already sits at the destination', async () => {
    findPendingEditConflicts.mockReturnValueOnce(['draft/methods.md']);

    const { result, changes } = await runMove({ from: 'draft/notes.md', to: 'draft/methods.md' });

    // Checked BEFORE the rename, so the file is still where it was.
    expect(moveProjectEntry).not.toHaveBeenCalled();
    expect(applyMove).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/pending proposed edit is already waiting at draft\/methods\.md/);
    expect(changes).toEqual([]);
  });

  it('compensates with a rename-back when the rewrite fails, and reports it as a tool error', async () => {
    moveProjectEntry.mockResolvedValueOnce({ from: 'a.md', to: 'dir/a.md' });
    applyMove.mockImplementationOnce(() => { throw new Error('database is locked'); });

    const { result, changes, feedChanges } = await runMove({ from: 'a.md', to: 'dir/a.md' });

    expect(moveProjectEntry).toHaveBeenNthCalledWith(1, 7, 'a.md', 'dir/a.md');
    expect(moveProjectEntry).toHaveBeenNthCalledWith(2, 7, 'dir/a.md', 'a.md');
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/Move failed: database is locked\. a\.md was left in place\./);
    // Nobody is told a move happened when the rewrite did not commit.
    expect(changes).toEqual([]);
    expect(feedChanges).toEqual([]);
  });

  it('says so when the compensating rename-back also fails', async () => {
    moveProjectEntry
      .mockResolvedValueOnce({ from: 'a.md', to: 'dir/a.md' })
      .mockRejectedValueOnce(new Error('EIO'));
    applyMove.mockImplementationOnce(() => { throw new Error('database is locked'); });

    const { result } = await runMove({ from: 'a.md', to: 'dir/a.md' });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/a\.md could NOT be restored and is now at dir\/a\.md/);
  });
});

describe('run_script tools (issue #68b)', () => {
  const ANALYST = {
    slug: 'analyst', name: 'Analyst',
    system_prompt: 'You are the analyst.',
    tools: ['file_read', 'file_write', 'run_script'],
  };

  async function scriptTools() {
    getAgentWithTools.mockResolvedValue(ANALYST);
    sdkState.messages = [{ type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } }];
    await collect({ role: 'analyst', projectId: 9, input: 'go' });
    const { tools } = createSdkMcpServer.mock.calls.at(-1)[0];
    return {
      list: tools.find((t) => t.name === 'list_scripts'),
      run: tools.find((t) => t.name === 'run_script'),
    };
  }

  it('is granted only through the run_script slug', async () => {
    getAgentWithTools.mockResolvedValue({ ...ANALYST, tools: ['file_read'] });
    sdkState.messages = [{ type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } }];
    await collect({ role: 'analyst', projectId: 9, input: 'go' });
    const { tools } = createSdkMcpServer.mock.calls.at(-1)[0];
    expect(tools.some((t) => t.name === 'run_script' || t.name === 'list_scripts')).toBe(false);
  });

  it('list_scripts renders the active org library with args contracts', async () => {
    listOrgScripts.mockReturnValue([{
      slug: 'gamm-fit', title: 'GAMM fit', language: 'r', current_version: 2,
      description: 'Smooth trends',
      args_json: JSON.stringify([{ name: '--input', required: true, description: 'CSV path' }]),
    }]);
    const { list } = await scriptTools();
    const result = await list.handler({});
    expect(listOrgScripts).toHaveBeenCalledWith(3, { status: 'active' }); // org from the project
    expect(result.content[0].text).toContain('gamm-fit (v2, r)');
    expect(result.content[0].text).toContain('--input (required) — CSV path');
    listOrgScripts.mockReturnValue([]);
  });

  it('runs an org script, copies outputs through storage, and records provenance', async () => {
    getOrgScript.mockReturnValue({ id: 5, slug: 'gamm-fit', status: 'active', language: 'r' });
    getScriptVersion.mockReturnValue({ version: 2, entrypoint: 'fit.R', content: 'library(mgcv)' });
    runScriptSandboxed.mockResolvedValue({
      exitCode: 0, stdout: 'fitted', stderr: '', truncated: false, durationMs: 1500,
      outputs: [{ path: 'summary.csv', buffer: Buffer.from('a,b') }],
      skippedOutputs: 0,
    });

    const { run } = await scriptTools();
    const result = await run.handler({ script: 'gamm-fit', args: ['--input', 'data.csv'] });

    expect(runScriptSandboxed).toHaveBeenCalledWith(9, {
      language: 'r', entrypoint: 'fit.R', scriptContent: 'library(mgcv)',
      args: ['--input', 'data.csv'], secretsEnv: null,
    });
    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toContain('exit code 0');
    expect(result.content[0].text).toContain('analyst/output/run-42-1/summary.csv');
    expect(writeProjectFile).toHaveBeenCalledWith(9, 'analyst/output/run-42-1/summary.csv', Buffer.from('a,b'));
    // Copied outputs land in the persisted activity log (real project-events hub)
    expect(recordFileEvent).toHaveBeenCalledWith(9, expect.objectContaining({
      path: 'analyst/output/run-42-1/summary.csv', kind: 'create', agentSlug: 'analyst',
    }));
    expect(recordScriptRun).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 9, jobId: 42, orgScriptId: 5, scriptVersion: 2, status: 'ok',
      exitCode: 0, outputDir: 'analyst/output/run-42-1',
    }));
    getOrgScript.mockReturnValue(null);
    getScriptVersion.mockReturnValue(null);
  });

  it('injects requested org secrets into the sandbox env; values stay out of the result (secrets store)', async () => {
    const { getSecretValueForProject } = await import('../db/org-secrets.js');
    getSecretValueForProject.mockReturnValue('postgresql://kuhn_analyst:hunter2@db:5432/nsduh');
    runScriptSandboxed.mockResolvedValue({
      exitCode: 0, stdout: '42 rows', stderr: '', truncated: false, durationMs: 100,
      outputs: [], skippedOutputs: 0,
    });

    const { run } = await scriptTools();
    const result = await run.handler({ path: 'analyst/query.R', args: [], secrets: ['nsduh-db'] });

    expect(getSecretValueForProject).toHaveBeenCalledWith(9, 'nsduh-db');
    expect(runScriptSandboxed).toHaveBeenCalledWith(9, expect.objectContaining({
      secretsEnv: { KUHN_SECRET_NSDUH_DB: 'postgresql://kuhn_analyst:hunter2@db:5432/nsduh' },
    }));
    expect(result.isError).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain('hunter2');
    getSecretValueForProject.mockReturnValue(null);
    runScriptSandboxed.mockReset();
  });

  it('refuses an unknown secret with available names only — never values', async () => {
    const { listSecretNamesForProject } = await import('../db/org-secrets.js');
    listSecretNamesForProject.mockReturnValue([{ name: 'other-db', description: 'x' }]);

    const { run } = await scriptTools();
    const result = await run.handler({ path: 'analyst/query.R', args: [], secrets: ['nsduh-db'] });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('No org secret "nsduh-db"');
    expect(result.content[0].text).toContain('other-db');
    expect(runScriptSandboxed).not.toHaveBeenCalled();
    listSecretNamesForProject.mockReturnValue([]);
  });

  it('list_secrets renders names and env vars, never values', async () => {
    const { listSecretNamesForProject } = await import('../db/org-secrets.js');
    listSecretNamesForProject.mockReturnValue([
      { name: 'nsduh-db', description: 'NSDUH warehouse (read-only)' },
    ]);
    getAgentWithTools.mockResolvedValue(ANALYST);
    sdkState.messages = [{ type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } }];
    await collect({ role: 'analyst', projectId: 9, input: 'go' });
    const { tools } = createSdkMcpServer.mock.calls.at(-1)[0];
    const list = tools.find((t) => t.name === 'list_secrets');
    const result = await list.handler({});
    expect(result.content[0].text).toContain('nsduh-db → env KUHN_SECRET_NSDUH_DB — NSDUH warehouse (read-only)');
    listSecretNamesForProject.mockReturnValue([]);
  });

  it('returns nonzero exits as isError with the stderr tail and records status error', async () => {
    runScriptSandboxed.mockResolvedValue({
      exitCode: 1, stdout: '', stderr: 'Error: object not found', truncated: false,
      durationMs: 300, outputs: [], skippedOutputs: 0,
    });
    const { run } = await scriptTools();
    const result = await run.handler({ path: 'analyst/fit.R', args: [] });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('exit code 1');
    expect(result.content[0].text).toContain('object not found');
    expect(recordScriptRun).toHaveBeenCalledWith(expect.objectContaining({
      status: 'error', scriptPath: 'analyst/fit.R', outputDir: null,
    }));
  });

  it('maps sandbox timeouts to a clean error and records status timeout', async () => {
    runScriptSandboxed.mockRejectedValue(new SandboxError('timeout', 'Sandbox timed out after 300000ms'));
    const { run } = await scriptTools();
    const result = await run.handler({ path: 'analyst/fit.R', args: [] });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('timeout');
    expect(recordScriptRun).toHaveBeenCalledWith(expect.objectContaining({ status: 'timeout' }));
    runScriptSandboxed.mockReset();
  });

  it('refuses python paths, unknown slugs, and ambiguous input', async () => {
    const { run } = await scriptTools();

    const py = await run.handler({ path: 'analyst/fit.py', args: [] });
    expect(py.isError).toBe(true);
    expect(py.content[0].text).toContain('R only');

    const unknown = await run.handler({ script: 'nope', args: [] });
    expect(unknown.isError).toBe(true);
    expect(unknown.content[0].text).toContain('list_scripts');

    const both = await run.handler({ script: 'a', path: 'b.R', args: [] });
    expect(both.isError).toBe(true);
    const neither = await run.handler({ args: [] });
    expect(neither.isError).toBe(true);
    expect(runScriptSandboxed).not.toHaveBeenCalled();
  });
});

// --- STH-43: the agent knows which document the user is looking at -----------

describe('open-document context (STH-43)', () => {
  const finish = () => [
    { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } },
  ];
  const promptOf = (call = 0) => sdkQuery.mock.calls[call][0].prompt;

  it('tells the agent which document is open and not to assume draft/main.md', async () => {
    sdkState.messages = finish();
    await collect({
      role: 'ra', projectId: 1, input: 'do a full pass on the doc',
      context: { activeDocument: 'research/reviews/lit.md' },
    });
    expect(promptOf()).toMatch(/^do a full pass on the doc\n\n/);
    expect(promptOf()).toContain('currently has research/reviews/lit.md open in the editor');
    expect(promptOf()).toContain('do not assume draft/main.md');
  });

  it("falls back to the project's persisted last-open document when the caller sent none", async () => {
    getProject.mockResolvedValueOnce({ id: 1, org_id: 3, config: { activeDocument: 'draft/outline.md' } });
    sdkState.messages = finish();
    await collect({ role: 'ra', projectId: 1, input: 'go' });
    expect(promptOf()).toContain('currently has draft/outline.md open in the editor');
  });

  it('prefers the context the client sent over the persisted document', async () => {
    getProject.mockResolvedValueOnce({ id: 1, org_id: 3, config: { activeDocument: 'draft/outline.md' } });
    sdkState.messages = finish();
    await collect({ role: 'ra', projectId: 1, input: 'go', context: { activeDocument: 'draft/spec.md' } });
    expect(promptOf()).toContain('draft/spec.md open');
    expect(promptOf()).not.toContain('draft/outline.md');
  });

  it('leaves seeding-pipeline prompts untouched', async () => {
    getProject.mockResolvedValueOnce({ id: 1, org_id: 3, config: { activeDocument: 'draft/main.md' } });
    sdkState.messages = finish();
    await collect({ role: 'ra', projectId: 1, input: 'seed', seeding: true, context: { seedStage: 'research' } });
    expect(promptOf()).toBe('seed');
  });

  it('sub-agent dispatches inherit the open document but not the selection', async () => {
    getAgentWithTools.mockResolvedValue({ ...RA_AGENT, slug: 'pm', tools: ['spawn_agent'] });
    sdkState.messages = finish();
    await collect({
      role: 'pm', projectId: 1, input: 'have the writer do a full pass on the doc',
      context: { activeDocument: 'research/reviews/lit.md', selection: 'quoted passage', dir: 'draft/specs' },
    });
    const dispatch = createSdkMcpServer.mock.calls[0][0].tools.find((t) => t.name === 'dispatch_agent');
    getAgentWithTools.mockResolvedValue(RA_AGENT);
    sdkState.messages = finish();
    await dispatch.handler({ agent_slug: 'writer', task: 'Full pass on research/reviews/lit.md' });

    const child = promptOf(1);
    expect(child).toMatch(/^Full pass on research\/reviews\/lit\.md/);
    expect(child).toContain('currently has research/reviews/lit.md open in the editor');
    expect(child).toContain('create new files in draft/specs/');
    expect(child).not.toContain('<selection>');
  });
});

describe('model routing at dispatch (issue #107)', () => {
  const success = () => [
    { type: 'assistant', message: { content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 10, output_tokens: 5 } } },
    { type: 'result', subtype: 'success', usage: { input_tokens: 10, output_tokens: 5 } },
  ];

  beforeEach(() => {
    routeState.profile = null;
    routeState.credential = null;
  });

  it('stamps the routed profile and endpoint on the job at start and at the terminal', async () => {
    getAgentWithTools.mockResolvedValue({ ...RA_AGENT, model: 'claude-haiku-4-5' });
    sdkState.messages = success();
    await collect({ role: 'ra', projectId: 1, input: 'go' });
    expect(updateJob).toHaveBeenCalledWith(42, {
      provider: 'anthropic', model: 'claude-haiku-4-5', profile: 'deployment-claude-haiku-4-5', endpoint: 'https://api.anthropic.com',
      difficulty: 1, routeSource: 'deployment',
    });
    expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'done', profile: 'deployment-claude-haiku-4-5', endpoint: 'https://api.anthropic.com' }));
  });

  it('refuses a profile that cannot run an agent before any job exists', async () => {
    routeState.profile = { slug: 'broken', provider: 'openai', model_id: 'x', endpoint: 'https://api.openai.com/v1', capabilities: { tools: false }, credential: { kind: 'none' }, cost_weight: 1, enabled: true };
    sdkState.messages = success();
    const events = await collect({ role: 'ra', projectId: 1, input: 'go', userId: 7 });
    expect(events).toEqual([expect.objectContaining({ type: 'error', agent: 'ra', reason: 'route_invalid', profile: 'broken' })]);
    expect(events[0].message).toMatch(/declares no tool support/);
    expect(createJob).not.toHaveBeenCalled();
    expect(sdkQuery).not.toHaveBeenCalled();
  });

  it('hands an org credential to the adapter only (SDK env), never to the job or events', async () => {
    routeState.profile = { slug: 'byok', provider: 'anthropic', model_id: 'claude-sonnet-4-6', endpoint: 'https://api.anthropic.com', capabilities: { tools: true, input: ['text'] }, credential: { kind: 'secret', secret: 'anthropic-key' }, cost_weight: 3, enabled: true };
    routeState.credential = { apiKey: 'sk-org-byok' };
    sdkState.messages = success();
    const events = await collect({ role: 'ra', projectId: 1, input: 'go' });
    expect(sdkQuery.mock.calls[0][0].options.env.ANTHROPIC_API_KEY).toBe('sk-org-byok');
    expect(JSON.stringify(events)).not.toContain('sk-org-byok');
    expect(JSON.stringify(updateJob.mock.calls)).not.toContain('sk-org-byok');
    expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'done', profile: 'byok', model: 'claude-sonnet-4-6' }));
  });

  it('meters the budget by the profile cost weight', async () => {
    routeState.profile = { slug: 'cheap', provider: 'anthropic', model_id: 'claude-opus-4-8', endpoint: 'https://api.anthropic.com', capabilities: { tools: true }, credential: { kind: 'deployment' }, cost_weight: 1, enabled: true };
    sdkState.messages = success();
    const budget = { used: 0, limit: 10_000, baseWeight: 5 };
    await collect({ role: 'ra', projectId: 1, input: 'go' }, { budget, depth: 1, parentJobId: 9 });
    // 15 tokens at weight 1 against a base of 5 → 3 budget units (not 15 as the opus id would imply).
    expect(budget.used).toBe(3);
  });

  it('threads the task difficulty to the router — top level and through dispatch_agent', async () => {
    getAgentWithTools.mockResolvedValue({ ...RA_AGENT, slug: 'pm', tools: ['spawn_agent'] });
    sdkState.messages = success();
    await collect({ role: 'pm', projectId: 1, input: 'go', difficulty: 0.6 });
    expect(resolveRoute.mock.calls.at(-1)[0]).toMatchObject({ orgId: 3, difficulty: 0.6, agent: expect.objectContaining({ slug: 'pm' }) });

    const dispatch = createSdkMcpServer.mock.calls[0][0].tools.find((t) => t.name === 'dispatch_agent');
    getAgentWithTools.mockResolvedValue(RA_AGENT);
    sdkState.messages = success();
    await dispatch.handler({ agent_slug: 'ra', task: 'find papers', difficulty: 0.2 });
    expect(resolveRoute.mock.calls.at(-1)[0]).toMatchObject({ difficulty: 0.2, agent: expect.objectContaining({ slug: 'ra' }) });

    sdkState.messages = success();
    await dispatch.handler({ agent_slug: 'ra', task: 'hard one' });
    expect(resolveRoute.mock.calls.at(-1)[0].difficulty).toBeUndefined();
  });
});

// --- Issue #134: the user's pinned profile reaches the router ------------------

describe('user-pinned profile (issue #134)', () => {
  it('threads task.profile to resolveRoute for the top-level job and refuses a disallowed pick before any job', async () => {
    getAgentWithTools.mockResolvedValue(PM_AGENT);
    sdkState.messages = [{ type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } }];
    await collect({ role: 'pm', projectId: 1, input: 'hi', profile: 'deployment-claude-opus-4-8' });
    expect(resolveRoute).toHaveBeenCalledWith(expect.objectContaining({ profile: 'deployment-claude-opus-4-8' }));

    routeState.profile = { slug: 'nope', notAllowed: true, enabled: false, capabilities: {}, credential: { kind: 'none' }, cost_weight: 5 };
    try {
      createJob.mockClear();
      const events = await collect({ role: 'pm', projectId: 1, input: 'hi', profile: 'nope' });
      expect(events).toEqual([expect.objectContaining({ type: 'error', reason: 'route_invalid', profile: 'nope' })]);
      expect(events[0].message).toMatch(/not one of the models configured for this agent.*Pick another model/);
      expect(createJob).not.toHaveBeenCalled();
    } finally {
      routeState.profile = null;
    }
  });
});

// --- Issue #113 item 1: durable chats -------------------------------------------

describe('durable chats (issue #113)', () => {
  const okRun = () => {
    sdkState.messages = [
      { type: 'system', subtype: 'init', session_id: 'sess-1' },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'Done.' }], usage: { input_tokens: 10, output_tokens: 5 } } },
      { type: 'result', subtype: 'success', session_id: 'sess-1', usage: { input_tokens: 10, output_tokens: 5 } },
    ];
  };

  it('a top-level run with a chatId stamps the job, moves the chat\'s current job, and records the session at done', async () => {
    okRun();
    const events = await collect({ role: 'ra', projectId: 1, input: 'hi', chatId: 9 });
    expect(events.at(-1)).toMatchObject({ type: 'done', sessionId: 'sess-1' });
    expect(createJob).toHaveBeenCalledWith(expect.objectContaining({ chatId: 9 }), expect.anything());
    expect(startChatJob).toHaveBeenCalledWith(9, 42);
    // Recorded when the provider session initialised, and again at the terminal with the record.
    expect(recordChatRun).toHaveBeenCalledWith(9, 42, { sessionId: 'sess-1', continuation: null });
    expect(recordChatRun).toHaveBeenLastCalledWith(9, 42, {
      sessionId: 'sess-1', continuation: expect.objectContaining({ version: 1 }),
    });
    // The event payloads are unchanged: old clients still get their session id.
    expect(events.at(-1).continuation).toEqual(recordChatRun.mock.calls.at(-1)[2].continuation);
  });

  it('without a chatId nothing touches a chat, and a sub-agent run never does', async () => {
    okRun();
    await collect({ role: 'ra', projectId: 1, input: 'hi' });
    expect(createJob).toHaveBeenCalledWith(expect.objectContaining({ chatId: null }), expect.anything());
    expect(startChatJob).not.toHaveBeenCalled();
    expect(recordChatRun).not.toHaveBeenCalled();

    okRun();
    await collect({ role: 'ra', projectId: 1, input: 'hi', chatId: 9 }, { depth: 1, parentJobId: 41 });
    expect(createJob).toHaveBeenLastCalledWith(expect.objectContaining({ chatId: null, parentJobId: 41 }), expect.anything());
    expect(startChatJob).not.toHaveBeenCalled();
    expect(recordChatRun).not.toHaveBeenCalled();
  });

  it('records the partial session at an error terminal, and a chat-sync failure never fails the run', async () => {
    sdkState.messages = [
      { type: 'system', subtype: 'init', session_id: 'sess-err' },
      { type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['boom'], usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    recordChatRun.mockRejectedValueOnce(new Error('db locked'));
    const events = await collect({ role: 'ra', projectId: 1, input: 'hi', chatId: 9 });
    expect(events.at(-1)).toMatchObject({ type: 'error' });
    expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'error' }));
    expect(recordChatRun).toHaveBeenLastCalledWith(9, 42, expect.objectContaining({ sessionId: 'sess-err' }));
  });

  it('a dead session leaves the chat too before the fresh-session fallback continues', async () => {
    getSessionTranscript.mockResolvedValueOnce({ job: { id: 41 }, messages: [{ role: 'user', content: 'earlier' }] });
    let calls = 0;
    sdkState.generator = () => (async function* () {
      calls += 1;
      if (calls === 1) {
        yield { type: 'system', subtype: 'init', session_id: 'dead' };
        yield { type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['No conversation found with session ID: dead'], usage: { input_tokens: 0, output_tokens: 0 } };
        return;
      }
      yield { type: 'system', subtype: 'init', session_id: 'fresh' };
      yield { type: 'result', subtype: 'success', session_id: 'fresh', usage: { input_tokens: 1, output_tokens: 1 } };
    })();
    const events = await collect({ role: 'ra', projectId: 1, input: 'keep going', sessionId: 'dead', chatId: 9 });
    expect(events.at(-1)).toMatchObject({ type: 'done', sessionId: 'fresh' });
    const sessions = recordChatRun.mock.calls.map((c) => c[2].sessionId);
    expect(sessions).toContain(null); // the dead id was cleared for every tab
    expect(sessions.at(-1)).toBe('fresh');
  });

  it('a user stop records the session the next message resumes', async () => {
    let interrupted = false;
    sdkState.interrupt = vi.fn(async () => { interrupted = true; });
    sdkState.generator = () => (async function* () {
      yield { type: 'system', subtype: 'init', session_id: 'sess-stop' };
      yield { type: 'assistant', message: { content: [{ type: 'text', text: 'Working…' }], usage: { input_tokens: 5, output_tokens: 2 } } };
      // Park until the stop lands, then end like the SDK does after interrupt().
      while (!interrupted) await new Promise((r) => setTimeout(r, 5));
      yield { type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['interrupted'], usage: { input_tokens: 5, output_tokens: 2 } };
    })();
    const events = [];
    const it = runAgentTask({ role: 'ra', projectId: 1, input: 'hi', chatId: 9, detachable: true });
    for await (const ev of it) {
      events.push(ev);
      if (ev.type === 'text') {
        const run = getRun(42);
        expect(run).toBeTruthy();
        await cancelRun(run.state, { reason: 'user' });
      }
    }
    expect(events.at(-1)).toMatchObject({ type: 'cancelled', sessionId: 'sess-stop' });
    expect(recordChatRun).toHaveBeenLastCalledWith(9, 42, expect.objectContaining({ sessionId: 'sess-stop' }));
  });
});

// --- Issue #136: user-initiated stop -------------------------------------------

describe('user stop (issue #136)', () => {
  beforeEach(() => {
    getAgentWithTools.mockResolvedValue(PM_AGENT);
  });

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  it('cancelRun interrupts a run parked on a question and emits a `cancelled` terminal with the session', async () => {
    sdkState.generator = async function* () {
      yield { type: 'system', subtype: 'init', session_id: 'sess-1' };
      const { tools } = createSdkMcpServer.mock.calls[0][0];
      const askUser = tools.find((t) => t.name === 'ask_user');
      const result = await askUser.handler({ question: 'Which journal?' });
      // The turn was aborted while parked: the adapter drops whatever the
      // SDK yields next and closes with its cancelled terminal.
      yield { type: 'assistant', message: { content: [{ type: 'text', text: result.content[0].text }], usage: { input_tokens: 1, output_tokens: 1 } } };
      yield { type: 'result', subtype: 'success', session_id: 'sess-1', usage: { input_tokens: 1, output_tokens: 1 } };
    };

    const events = [];
    for await (const ev of runAgentTask({ role: 'pm', projectId: 1, input: 'start', detachable: true })) {
      events.push(ev);
      if (ev.type === 'question') {
        const run = getRun(42);
        expect(run).toBeDefined();
        expect(await cancelRun(run.state, { reason: 'user' })).toBe(true);
      }
    }

    expect(hasPendingQuestion(42)).toBe(false);
    expect(sdkState.interrupt).toHaveBeenCalled();
    const terminal = events.at(-1);
    expect(terminal).toMatchObject({ type: 'cancelled', agent: 'pm', jobId: 42, depth: 0, sessionId: 'sess-1' });
    expect(events.find((e) => e.type === 'done')).toBeUndefined();
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
    // The row is marked at the stop request and stamped again at the terminal.
    expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'cancelled' }));
    expect(updateJob.mock.calls.at(-1)[1]).toMatchObject({ status: 'cancelled', profile: expect.any(String) });
    expect(getRun(42)).toBeUndefined();
    // Stopping a run that already finished is a no-op.
    expect(await cancelRun({ finished: true }, { reason: 'user' })).toBe(false);
  });

  it('stopping the parent stops the dispatched sub-agent and marks both jobs cancelled', async () => {
    createJob.mockImplementationOnce(async () => ({ id: 42 })).mockImplementationOnce(async () => ({ id: 43 }));
    getAgentWithTools.mockImplementation(async (slug) => (slug === 'ra' ? RA_AGENT : { ...PM_AGENT, tools: ['spawn_agent'] }));
    let release = null;
    const released = new Promise((r) => { release = r; });
    sdkState.generator = async function* () {
      if (createSdkMcpServer.mock.calls.length === 1) {
        // Parent: dispatch the RA and relay whatever the tool returns.
        const { tools } = createSdkMcpServer.mock.calls[0][0];
        const dispatch = tools.find((t) => t.name === 'dispatch_agent');
        const result = await dispatch.handler({ agent_slug: 'ra', task: 'find papers' });
        yield { type: 'assistant', message: { content: [{ type: 'text', text: result.content[0].text }], usage: { input_tokens: 1, output_tokens: 1 } } };
        yield { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } };
        return;
      }
      // Child: a long provider turn that only yields once the test lets it.
      yield { type: 'system', subtype: 'init', session_id: 'child-sess' };
      await released;
      yield { type: 'assistant', message: { content: [{ type: 'text', text: 'late child output' }], usage: { input_tokens: 1, output_tokens: 1 } } };
      yield { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } };
    };

    const events = [];
    for await (const ev of runAgentTask({ role: 'pm', projectId: 1, input: 'delegate', detachable: true })) {
      events.push(ev);
      if (ev.type === 'model' && ev.agent === 'ra') {
        // The child is mid-turn: stop the parent, then let the child's
        // provider stream move so its adapter can observe the abort.
        await cancelRun(getRun(42).state, { reason: 'user' });
        await sleep(5);
        release();
      }
    }

    // The child's job marker reports the stop; the parent's terminal is `cancelled`.
    const marker = events.find((e) => e.type === 'job' && e.agent === 'ra');
    expect(marker).toMatchObject({ type: 'job', jobId: 43, depth: 1, parentJobId: 42, status: 'cancelled' });
    expect(events.at(-1)).toMatchObject({ type: 'cancelled', agent: 'pm', jobId: 42 });
    // Neither job finished; both rows are cancelled; nothing from the child's late turn leaked.
    expect(events.find((e) => e.type === 'done')).toBeUndefined();
    expect(events.find((e) => e.type === 'text' && e.agent === 'ra')).toBeUndefined();
    expect(updateJob).toHaveBeenCalledWith(43, expect.objectContaining({ status: 'cancelled' }));
    expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'cancelled' }));
    getAgentWithTools.mockReset();
  });

  it('dispatch_agent emits a `job` marker when the sub-agent finishes normally (issue #137)', async () => {
    createJob.mockImplementationOnce(async () => ({ id: 42 })).mockImplementationOnce(async () => ({ id: 43 }));
    getAgentWithTools.mockImplementation(async (slug) => (slug === 'ra' ? RA_AGENT : { ...PM_AGENT, tools: ['spawn_agent'] }));
    sdkState.generator = async function* () {
      if (createSdkMcpServer.mock.calls.length === 1) {
        const { tools } = createSdkMcpServer.mock.calls[0][0];
        const dispatch = tools.find((t) => t.name === 'dispatch_agent');
        const result = await dispatch.handler({ agent_slug: 'ra', task: 'find papers' });
        yield { type: 'assistant', message: { content: [{ type: 'text', text: `got: ${result.content[0].text}` }], usage: { input_tokens: 1, output_tokens: 1 } } };
        yield { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } };
        return;
      }
      yield { type: 'assistant', message: { content: [{ type: 'text', text: 'three papers' }], usage: { input_tokens: 1, output_tokens: 1 } } };
      yield { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } };
    };

    const events = await collect({ role: 'pm', projectId: 1, input: 'delegate' });
    const types = events.map((e) => `${e.type}:${e.agent}${e.type === 'job' ? `:${e.status}` : ''}`);
    // model(pm) … model(ra) … text(ra) … job(ra:done) … text(pm) … done(pm)
    expect(types.indexOf('model:ra')).toBeGreaterThan(types.indexOf('model:pm'));
    expect(types.indexOf('job:ra:done')).toBeGreaterThan(types.indexOf('text:ra'));
    expect(types.indexOf('job:ra:done')).toBeLessThan(types.indexOf('text:pm'));
    expect(events.find((e) => e.type === 'job')).toMatchObject({ jobId: 43, depth: 1, parentJobId: 42, status: 'done' });
    expect(events.filter((e) => e.type === 'done')).toHaveLength(1);
    getAgentWithTools.mockReset();
  });
});

// --- Issue #118 stage 1: the run gate ----------------------------------------

describe('run gate (issue #118 stage 1)', () => {
  beforeEach(() => {
    getAgentWithTools.mockResolvedValue(PM_AGENT);
    getCancelRequest.mockResolvedValue(null);
    checkOrgAccess.mockResolvedValue({ ok: true, role: 'editor' });
  });

  it('a persisted cancel flag is honoured before a mutating tool: the tool refuses, the run ends cancelled', async () => {
    getAgentWithTools.mockResolvedValue({ ...RA_AGENT, slug: 'writer', tools: ['file_write'] });
    let flagged = null;
    getCancelRequest.mockImplementation(async () => flagged);
    let toolResult = null;
    sdkState.generator = async function* () {
      yield { type: 'system', subtype: 'init', session_id: 'sess-9' };
      const { tools } = createSdkMcpServer.mock.calls.at(-1)[0];
      const write = tools.find((t) => t.name === 'write_file');
      // The flag lands (another process, or POST /cancel) while the turn is
      // in flight; the next mutating tool is where it must bite.
      flagged = { requestedAt: '2026-09-14T03:00:00.000Z', reason: 'user' };
      toolResult = await write.handler({ path: 'research/notes.md', content: 'hello' });
      yield { type: 'assistant', message: { content: [{ type: 'text', text: 'after the stop' }], usage: { input_tokens: 1, output_tokens: 1 } } };
      yield { type: 'result', subtype: 'success', session_id: 'sess-9', usage: { input_tokens: 1, output_tokens: 1 } };
    };
    const events = await collect({ role: 'writer', projectId: 7, input: 'go', detachable: true });

    expect(toolResult.isError).toBe(true);
    expect(toolResult.content[0].text).toMatch(/Run stopped \(user\); write_file was not executed/);
    expect(writeProjectFile).not.toHaveBeenCalled();
    expect(requestJobCancel).toHaveBeenCalledWith(42, 'user');
    expect(events.at(-1)).toMatchObject({ type: 'cancelled', jobId: 42, sessionId: 'sess-9' });
    expect(events.find((e) => e.type === 'done')).toBeUndefined();
    expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'cancelled', cancelReason: 'user' }));
  });

  it('a revoked tenancy stops the run before the next provider turn with a non-leaking access_revoked terminal', async () => {
    checkOrgAccess.mockResolvedValueOnce({ ok: false, reason: 'suspended', role: 'editor' });
    sdkState.messages = [{ type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } }];
    const events = await collect({ role: 'pm', projectId: 7, input: 'go', userId: 5 });
    expect(checkOrgAccess).toHaveBeenCalledWith(5, 3, 'editor');
    const terminal = events.at(-1);
    expect(terminal).toMatchObject({ type: 'error', reason: 'access_revoked', jobId: 42, depth: 0 });
    expect(terminal.message).not.toMatch(/suspend/i);
    expect(events.find((e) => e.type === 'done')).toBeUndefined();
    expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'cancelled', cancelReason: 'suspended' }));
    expect(requestJobCancel).toHaveBeenCalledWith(42, 'suspended');
  });

  it("membership removal reads as 'removed'; a run with no user is not membership-gated", async () => {
    checkOrgAccess.mockResolvedValueOnce({ ok: false, reason: 'not-member' });
    sdkState.messages = [{ type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } }];
    let events = await collect({ role: 'pm', projectId: 7, input: 'go', userId: 5 });
    expect(events.at(-1)).toMatchObject({ type: 'error', reason: 'access_revoked' });
    expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ cancelReason: 'removed' }));

    checkOrgAccess.mockClear();
    sdkState.messages = [{ type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } }];
    events = await collect({ role: 'pm', projectId: 7, input: 'go' });
    expect(events.at(-1).type).toBe('done');
    expect(checkOrgAccess).not.toHaveBeenCalled();
  });

  it('the wall-clock deadline cancels a long turn with reason deadline, a hand-off note and a deadline_exceeded terminal', async () => {
    const prior = testConfig.agent.runMaxMs;
    testConfig.agent.runMaxMs = 30;
    sdkState.generator = async function* () {
      yield { type: 'system', subtype: 'init', session_id: 'sess-d' };
      await new Promise((r) => setTimeout(r, 90));
      yield { type: 'assistant', message: { content: [{ type: 'text', text: 'late' }], usage: { input_tokens: 1, output_tokens: 1 } } };
      yield { type: 'result', subtype: 'success', session_id: 'sess-d', usage: { input_tokens: 1, output_tokens: 1 } };
    };
    try {
      const events = await collect({ role: 'pm', projectId: 7, input: 'go', detachable: true });
      expect(createJob).toHaveBeenCalledWith(expect.objectContaining({ deadlineAt: expect.any(String), rootJobId: null }), expect.anything());
      const terminal = events.at(-1);
      expect(terminal).toMatchObject({ type: 'error', reason: 'deadline_exceeded', jobId: 42, sessionId: 'sess-d' });
      expect(terminal.message).toMatch(/time limit/);
      expect(terminal).toHaveProperty('handoff');
      expect(captureBudgetHandoff).toHaveBeenCalledWith(7, 'pm');
      expect(events.find((e) => e.type === 'done')).toBeUndefined();
      expect(updateJob).toHaveBeenCalledWith(42, expect.objectContaining({ status: 'cancelled', cancelReason: 'deadline' }));
      expect(requestJobCancel).toHaveBeenCalledWith(42, 'deadline');
    } finally {
      testConfig.agent.runMaxMs = prior;
    }
  });

  it('a sub-job inherits its root and deadline from the parent row and books budget on the root row', async () => {
    createJob.mockImplementationOnce(async () => ({ id: 42, root_job_id: 42 })).mockImplementationOnce(async () => ({ id: 43, root_job_id: 42 }));
    getJob.mockResolvedValueOnce({ id: 42, root_job_id: 42, deadline_at: '2030-01-01T00:00:00.000Z' });
    getAgentWithTools.mockImplementation(async (slug) => (slug === 'ra' ? RA_AGENT : { ...PM_AGENT, tools: ['spawn_agent'] }));
    sdkState.generator = async function* () {
      if (createSdkMcpServer.mock.calls.length === 1) {
        const { tools } = createSdkMcpServer.mock.calls[0][0];
        const dispatch = tools.find((t) => t.name === 'dispatch_agent');
        const result = await dispatch.handler({ agent_slug: 'ra', task: 'find papers' });
        yield { type: 'assistant', message: { content: [{ type: 'text', text: result.content[0].text }], usage: { input_tokens: 1, output_tokens: 1 } } };
        yield { type: 'result', subtype: 'success', usage: { input_tokens: 1, output_tokens: 1 } };
        return;
      }
      yield { type: 'assistant', message: { content: [{ type: 'text', text: 'child' }], usage: { input_tokens: 5, output_tokens: 5 } } };
      yield { type: 'result', subtype: 'success', usage: { input_tokens: 5, output_tokens: 5 } };
    };
    const events = await collect({ role: 'pm', projectId: 7, input: 'delegate' });
    expect(events.at(-1).type).toBe('done');
    expect(createJob).toHaveBeenNthCalledWith(2, expect.objectContaining({ parentJobId: 42, rootJobId: 42, deadlineAt: '2030-01-01T00:00:00.000Z' }), expect.anything());
    // The child's turn books the tree's spend on the root row, not its own.
    expect(updateJob).toHaveBeenCalledWith(42, { budgetUsed: expect.any(Number) });
  });
});

describe('session_init audit (#128 item 1)', () => {
  it('logs one session_init per session id — a resume of the same session writes no second row', async () => {
    getAgentWithTools.mockResolvedValue(PM_AGENT);
    const { log } = await import('../logger.js');
    const infos = vi.spyOn(log, 'info');
    sdkState.messages = [
      { type: 'system', subtype: 'init', session_id: 'sess-1' },
      { type: 'system', subtype: 'init', session_id: 'sess-1' },
      { type: 'result', subtype: 'success', session_id: 'sess-1', usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    try {
      await collect({ role: 'pm', projectId: 7, input: 'go' });
      const inits = infos.mock.calls.filter(([event]) => event === 'session_init');
      expect(inits).toHaveLength(1);
      expect(inits[0][1]).toMatchObject({ jobId: 42, sessionId: 'sess-1', freshContext: true });
    } finally {
      infos.mockRestore();
    }
  });
});
