// Provider-neutral Kuhn tool registry contract (STH-1).
//
// Pins the seams that must hold no matter which AgentRuntime adapter
// projects these descriptors: enumeration by role grants (including the
// generated variants under broad grants), the provider_builtin web tool,
// the dispatch-depth visibility predicate, the normalized result envelope,
// server-derived identity (job/depth/budget/user attribution, context
// inheritance), and the storage/proposal behavior of file tools.

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../config.js', () => ({
  config: {
    agent: { maxDispatchDepth: 3, questionTimeoutMs: 30000, tokenBudget: 250000 },
    // read_file's PDF preamble names the extraction page cap (STH-54).
    ingest: { maxPdfPages: 200 },
  },
}));
vi.mock('../../db.js', () => ({ query: vi.fn(async () => ({ rows: [] })) }));
vi.mock('../../db/projects.js', () => ({
  getProject: vi.fn(async () => null),
  updateProjectConfig: vi.fn(async () => {}),
}));
vi.mock('../../storage.js', () => ({
  readProjectFile: vi.fn(async () => Buffer.from('alpha the sentence beta')),
  writeProjectFile: vi.fn(async (_p, path, content) => ({ path, content, created: true })),
  listProjectTree: vi.fn(async () => [{ path: 'draft/main.md', type: 'file' }]),
  searchProjectFiles: vi.fn(async () => []),
  moveProjectEntry: vi.fn(async (_p, from, to) => ({ from, to })),
}));
// STH-54: read_file routes PDFs through sandboxed extraction; the sandbox
// substance is covered in ingest.test.js.
vi.mock('../../ingest.js', () => ({ extractProjectPdfText: vi.fn(async () => 'extracted pdf text') }));
vi.mock('../../pending-edits.js', () => ({
  isProposable: vi.fn(async (_p, path) => path.startsWith('draft/')),
  proposeEdit: vi.fn(async (_p, spec) => ({ id: 7, path: spec.path })),
  effectiveContent: vi.fn(async () => 'file body'),
  pendingProposalContent: vi.fn(() => null),
}));
vi.mock('../../citations.js', () => ({
  DEFAULT_BIB_PATH: 'draft/references.bib',
  upsertCitation: vi.fn(async () => ({ key: 'smith2024', path: 'draft/references.bib' })),
  addReference: vi.fn(async () => ({ key: 'smith2024', path: 'draft/references.bib' })),
  updateReference: vi.fn(async () => ({ key: 'smith2024', path: 'draft/references.bib' })),
  removeReference: vi.fn(async () => ({ key: 'smith2024', path: 'draft/references.bib' })),
  isDerivedBibPath: vi.fn(async () => false),
}));
vi.mock('../../db/comments.js', () => ({
  resolveQuote: (content, quote) => {
    const i = content.indexOf(quote);
    return i === -1 ? null : { start: i, end: i + quote.length };
  },
  createThread: vi.fn(async () => ({ id: 5, path: 'draft/main.md', body: 'x' })),
  listThreads: vi.fn(async () => []),
  addReply: vi.fn(async (_p, _root, { body }) => ({ id: 90, path: 'draft/main.md', body })),
  setResolved: vi.fn(async () => ({ id: 5, path: 'draft/main.md', resolvedAt: '2026-08-07T00:00:00Z' })),
}));
vi.mock('../../db/org-documents.js', () => ({
  searchOrgKnowledge: vi.fn(() => []),
  hasReadyOrgDocuments: vi.fn(() => false),
}));
vi.mock('../search.js', () => ({
  pubmedSearch: vi.fn(async () => [{ title: 'A paper' }]),
  arxivSearch: vi.fn(async () => []),
}));
vi.mock('../../db/file-activity.js', () => ({ recordFileEvent: vi.fn() }));
vi.mock('../data-apis.js', () => ({
  parseOpsCredentials: (v) => (typeof v === 'string' && v.includes(':') ? { key: v.split(':')[0], secret: v.split(':')[1] } : null),
  opsPatentSearch: vi.fn(async () => ({ total: 1, query: 'q', results: [{ number: 'US1A1' }] })),
  odpPatentSearch: vi.fn(async () => ({ total: 1, query: 'q', results: [{ number: 'US2' }] })),
  nihReporterSearch: vi.fn(async () => ({ total: 1, results: [{ title: 'NIH award' }] })),
  nsfAwardSearch: vi.fn(async () => { throw new Error('NSF Award Search failed: HTTP 503'); }),
  sbirGovAvailable: vi.fn(async () => false),
  sbirGovSearch: vi.fn(),
}));
// Issue #150: project memory — the SQL substance lives in db/memory.test.js.
vi.mock('../../db/memory.js', () => {
  class MemoryError extends Error { constructor(code, message) { super(message); this.code = code; } }
  return {
    MEMORY_KINDS: ['fact', 'decision', 'task_state', 'issue', 'note'],
    MEMORY_LIMITS: { body: 2048, tags: 8 },
    MemoryError,
    remember: vi.fn((_p, entry) => ({ entry: { id: 42, kind: entry.kind, key: entry.key ?? null }, superseded: null, capRetired: 0 })),
    recall: vi.fn(() => []),
    forget: vi.fn((_p, id) => ({ id, kind: 'note', key: null })),
  };
});
vi.mock('../../logger.js', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('../../db/move-paths.js', () => ({
  applyMove: vi.fn((_p, from, to) => ({ from, to })),
  findPendingEditConflicts: vi.fn(() => []),
}));
vi.mock('../../db/org-scripts.js', () => ({
  getOrgScript: vi.fn(() => null),
  getScriptVersion: vi.fn(() => null),
  listOrgScripts: vi.fn(() => []),
}));
vi.mock('../../db/script-runs.js', () => ({ recordScriptRun: vi.fn(async () => ({ id: 1 })) }));
// Secrets store: names are listable, values resolve server-side only.
vi.mock('../../db/org-secrets.js', () => ({
  getSecretValueForProject: vi.fn(() => null),
  listSecretNamesForProject: vi.fn(() => []),
  secretEnvName: (name) => `KUHN_SECRET_${name.toUpperCase().replace(/-/g, '_')}`,
}));
// Issue #106: document types — the SQL substance lives in db/doc-types.test.js.
vi.mock('../../db/doc-types.js', () => {
  const TYPES = [
    { slug: 'manuscript', title: 'Manuscript', description: 'IMRaD article', source: 'catalog' },
    { slug: 'white-paper', title: 'White paper', description: null, source: 'org' },
  ];
  return {
    effectiveDocTypes: vi.fn(() => TYPES),
    resolveDocType: vi.fn((_org, slug) => TYPES.find((t) => t.slug === slug) ?? null),
  };
});
// Typst template discovery — the SQL substance lives in db/typst-templates.test.js.
vi.mock('../../db/typst-templates.js', () => ({
  listCatalogTemplates: vi.fn(() => [
    { name: 'nih-grant', title: 'NIH grant attachment', description: '0.5 in margins, Arial 11 pt', available: 1 },
    { name: 'retired', title: 'Retired', description: null, available: 0 },
  ]),
  listOrgTemplates: vi.fn(() => [
    { name: 'acme-letter', title: 'Acme letterhead', status: 'active' },
    { name: 'old-tpl', title: 'Old', status: 'disabled' },
  ]),
}));
// STH-61: theme discovery — the SQL substance lives in db/slide-themes.test.js.
vi.mock('../../db/slide-themes.js', () => ({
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
// Issue #170: feature-guide search — the SQL substance lives in db/guide.test.js.
vi.mock('../../db/guide.js', () => ({
  guidePageCount: vi.fn(() => 1),
  searchGuide: vi.fn(() => [
    { file: 'editor.md', title: 'Editor', area: 'editor', headingPath: 'Editor > Page limits', seq: 3, text: 'Add `page_limits:` to the front matter.', snippet: '>>page<< limits' },
  ]),
}));
vi.mock('../../sandbox.js', () => ({
  SandboxError: class SandboxError extends Error {},
  RUNNABLE_LANGUAGES: ['python'],
  runScriptSandboxed: vi.fn(async () => ({
    exitCode: 0, stdout: 'out', stderr: '', truncated: false, durationMs: 10, outputs: [], skippedOutputs: 0,
  })),
}));
vi.mock('../../project-events.js', () => ({ publishProjectEvent: vi.fn() }));
vi.mock('../project-config.js', () => ({ applyProjectConfig: vi.fn(async () => ({})) }));

import { createToolContext, listTools, findTool } from './registry.js';
import { remember as rememberMemory } from '../../db/memory.js';
import { toolOk, toolError, toolResult } from './envelope.js';
import { validateArgs } from './validate.js';
import { readProjectFile, writeProjectFile } from '../../storage.js';
import { extractProjectPdfText } from '../../ingest.js';
import { isProposable, proposeEdit } from '../../pending-edits.js';
import { createThread } from '../../db/comments.js';
import { getProject } from '../../db/projects.js';
import { applyProjectConfig } from '../project-config.js';
import { getSecretValueForProject, listSecretNamesForProject } from '../../db/org-secrets.js';
import { runScriptSandboxed } from '../../sandbox.js';
import { pubmedSearch } from '../search.js';
import { opsPatentSearch, odpPatentSearch, nihReporterSearch, sbirGovSearch } from '../data-apis.js';
import { cancelQuestion, deliverReply } from '../questions.js';

const ALL_GRANTS = [
  'file_read', 'file_list', 'file_move', 'file_write',
  'add_citation', 'add_reference', 'verify_references', 'manage_references',
  'add_comment', 'manage_comments',
  'pubmed_search', 'arxiv_search', 'search_org_knowledge', 'patent_search', 'funding_search',
  'run_script', 'ask_user', 'spawn_agent', 'project_config', 'list_slide_themes', 'list_typst_templates', 'search_kuhn_guide', 'list_doc_types',
  'project_memory', 'web_search',
];

// Issue #147: the model-facing contract has no typed-metadata fields for an
// identified entry — the deterministic path is enforced by the schema, not
// by a prompt rule.
describe('update_reference schema (issue #147)', () => {
  it('exposes identifiers and manual fields only — never authors, title-for-identified, venue', () => {
    const tool = listTools(makeCtx()).find((t) => t.name === 'update_reference');
    const props = Object.keys(tool.parameters.properties);
    for (const gone of ['authors', 'journal', 'volume', 'issue', 'pages', 'abstract', 'pmcid']) {
      expect(props).not.toContain(gone);
    }
    expect(props).toEqual(expect.arrayContaining(['cite_key', 'pmid', 'doi', 'arxiv_id', 'organization', 'source_type']));
    expect(tool.parameters.properties.source_type.enum).toEqual(['web', 'government', 'manual']);
  });

  it('verify_references carries a registry effect label (#128 item 3)', () => {
    const tool = listTools(makeCtx()).find((t) => t.name === 'verify_references');
    expect(tool.effect).toBe('external-read');
  });
});

// Issue #118 stage 1: the run gate wraps every tool with product-side
// effects; read-only tools never consult it.
describe('run gate on mutating tools (issue #118)', () => {
  it('refuses a mutating tool when the gate reports the run stopped, without touching storage', async () => {
    const gate = vi.fn(async () => 'suspended');
    const ctx = makeCtx({ gate });
    const write = listTools(ctx).find((t) => t.name === 'write_file');
    const result = await run(write, { path: 'research/notes.md', content: 'hello' });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/Run stopped \(suspended\); write_file was not executed/);
    expect(gate).toHaveBeenCalledWith('tool', 'write_file');
    expect(writeProjectFile).not.toHaveBeenCalled();
  });

  it('lets a mutating tool through when the gate is clear, and never consults it for read-only tools', async () => {
    const gate = vi.fn(async () => null);
    const ctx = makeCtx({ gate });
    const tools = listTools(ctx);
    await run(tools.find((t) => t.name === 'write_file'), { path: 'research/notes.md', content: 'hello' });
    expect(writeProjectFile).toHaveBeenCalled();
    expect(gate).toHaveBeenCalledTimes(1);
    await run(tools.find((t) => t.name === 'list_files'), {});
    expect(gate).toHaveBeenCalledTimes(1);
  });

  it('a context without a gate is unwrapped (check scripts, older callers)', async () => {
    const write = listTools(makeCtx()).find((t) => t.name === 'write_file');
    const result = await run(write, { path: 'research/notes.md', content: 'hello' });
    expect(result.isError).toBeUndefined();
  });
});

// Stable domain order as the provider sees it (factory order + web_search).
const EXPECTED_ORDER = [
  'read_file', 'search_files', 'list_files', 'move_file', 'write_file', 'edit_file',
  'add_citation', 'add_reference', 'verify_references', 'update_reference', 'remove_reference',
  'add_comment', 'list_comments', 'reply_comment', 'resolve_comment',
  'pubmed_search', 'arxiv_search', 'search_org_knowledge',
  'patent_search', 'funding_search',
  'list_scripts', 'list_secrets', 'run_script',
  'ask_user', 'dispatch_agent',
  'save_project_config',
  'list_slide_themes',
  'list_typst_templates',
  'search_kuhn_guide',
  'list_doc_types',
  'remember', 'recall', 'forget',
  'web_search',
];

let pushed;
function makeCtx(overrides = {}) {
  pushed = [];
  const ctx = createToolContext({
    agent: { slug: 'ra', name: 'RA', system_prompt: '', model: 'm', tools: [...ALL_GRANTS] },
    projectId: 1,
    depth: 0,
    budget: { used: 0, limit: 1000 },
    parentJob: { id: 42 },
    channel: { push: (e) => pushed.push(e) },
    userId: 3,
    seeding: false,
    context: null,
    dispatch: async function* () {},
    ...overrides,
  });
  return ctx;
}
const agent = (tools) => ({ slug: 'ra', name: 'RA', system_prompt: '', model: 'm', tools });
const run = (tool, args) => tool.execute('call-1', args);

beforeEach(() => {
  vi.clearAllMocks();
  writeProjectFile.mockResolvedValue({ path: 'p', content: '', created: true });
});

describe('enumeration by role and mode (STH-1)', () => {
  it('enumerates every granted tool in stable domain order', () => {
    const tools = listTools(makeCtx());
    expect(tools.map((t) => t.name)).toEqual(EXPECTED_ORDER);
  });

  it('enumerates only the grants the role holds', () => {
    const ctx = makeCtx({ agent: agent(['file_read', 'pubmed_search']) });
    const names = listTools(ctx).map((t) => t.name);
    expect(names).toEqual(['read_file', 'search_files', 'pubmed_search']);
  });

  it('expands broad grants into their generated variants', () => {
    const ctx = makeCtx({ agent: agent(['manage_references', 'manage_comments', 'run_script']) });
    const names = listTools(ctx).map((t) => t.name);
    // Broad grants carry their single-tool siblings plus the generated
    // management variants; nothing else.
    expect(names).toEqual([
      'update_reference', 'remove_reference',
      'list_comments', 'reply_comment', 'resolve_comment',
      'list_scripts', 'list_secrets', 'run_script',
    ]);
  });

  it('describes provider_builtin web_search without a Kuhn executor', () => {
    const web = findTool(makeCtx(), 'web_search');
    expect(web.kind).toBe('provider_builtin');
    expect(web.execute).toBeNull();
    expect(web.parameters.properties.query).toMatchObject({ type: 'string' });
  });

  it('withholds dispatch_agent at the maximum dispatch depth', () => {
    const atLimit = listTools(makeCtx({ depth: 3 })).map((t) => t.name);
    expect(atLimit).not.toContain('dispatch_agent');
    const belowLimit = listTools(makeCtx({ depth: 2 })).map((t) => t.name);
    expect(belowLimit).toContain('dispatch_agent');
  });

  it('every descriptor carries the full neutral contract', () => {
    for (const tool of listTools(makeCtx())) {
      expect(typeof tool.name).toBe('string');
      expect(typeof tool.description).toBe('string');
      expect(tool.parameters).toMatchObject({ type: 'object' });
      expect(Array.isArray(tool.grants)).toBe(true);
      expect(tool.readOnly).toBeTypeOf('boolean');
      expect(typeof tool.effect).toBe('string');
      if (tool.kind !== 'provider_builtin') {
        expect(typeof tool.execute).toBe('function');
      }
      // The descriptor surface is provider-neutral: no Claude/Pi identifiers.
      const surface = JSON.stringify({ ...tool, execute: undefined });
      expect(surface).not.toMatch(/claude|zod|mcp|pi-spike/i);
    }
  });
});

describe('result envelope (STH-1)', () => {
  it('shapes success and error results', () => {
    expect(toolOk('done')).toEqual({ content: [{ type: 'text', text: 'done' }] });
    expect(toolError('nope')).toEqual({ content: [{ type: 'text', text: 'nope' }], isError: true });
    expect(toolOk('x', { a: 1 }).details).toEqual({ a: 1 });
    expect(toolResult('x', { isError: true }).isError).toBe(true);
  });

  it('tool failures are data, not exceptions', async () => {
    const ctx = makeCtx({ agent: agent(['file_write']) });
    writeProjectFile.mockRejectedValueOnce(new Error('disk full'));
    const result = await run(findTool(ctx, 'write_file'), { path: 'notes.md', content: 'x' });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe('disk full');
    // No product event escaped for a failed write (STH-44).
    expect(pushed.filter((e) => e.type === 'file_change')).toEqual([]);
  });
});

describe('argument validation at the executor boundary (STH-1)', () => {
  it('validates against the descriptor schema, stripping unknown keys', async () => {
    const ctx = makeCtx({ agent: agent(['file_write']) });
    const tool = findTool(ctx, 'write_file');
    const bad = validateArgs(tool.parameters, { path: 'notes.md' }); // content missing
    expect(bad.ok).toBe(false);
    const good = validateArgs(tool.parameters, { path: 'notes.md', content: 'x', extra: 1 });
    expect(good.ok).toBe(true);
    expect(good.value).toEqual({ path: 'notes.md', content: 'x' });
  });
});

describe('storage and proposal behavior (STH-1 / STH-44)', () => {
  it('writes a non-draft path directly and emits a file_change', async () => {
    const ctx = makeCtx({ agent: agent(['file_write']) });
    const result = await run(findTool(ctx, 'write_file'), { path: 'notes.md', content: 'hello' });
    expect(result).toMatchObject({ content: [{ type: 'text', text: 'Created notes.md' }] });
    expect(writeProjectFile).toHaveBeenCalledWith(1, 'notes.md', 'hello');
    expect(proposeEdit).not.toHaveBeenCalled();
    expect(pushed).toContainEqual({ type: 'file_change', agent: 'ra', path: 'notes.md', kind: 'create' });
  });

  it('proposes a draft/ write instead of writing, and says so', async () => {
    const ctx = makeCtx({ agent: agent(['file_write']) });
    const result = await run(findTool(ctx, 'write_file'), { path: 'draft/main.md', content: 'hello' });
    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toMatch(/^Successfully proposed update to draft\/main\.md/);
    expect(writeProjectFile).not.toHaveBeenCalled();
    expect(proposeEdit).toHaveBeenCalledWith(1, expect.objectContaining({
      path: 'draft/main.md', proposedContent: 'hello', agentSlug: 'ra', jobId: 42,
    }));
    expect(pushed).toContainEqual({ type: 'file_change', agent: 'ra', path: 'draft/main.md', kind: 'proposed' });
  });

  it('bypasses the proposal gate while seeding', async () => {
    const ctx = makeCtx({ agent: agent(['file_write']), seeding: true });
    await run(findTool(ctx, 'write_file'), { path: 'draft/main.md', content: 'hello' });
    expect(isProposable).not.toHaveBeenCalled();
    expect(writeProjectFile).toHaveBeenCalledWith(1, 'draft/main.md', 'hello');
    expect(pushed).toContainEqual({ type: 'file_change', agent: 'ra', path: 'draft/main.md', kind: 'create' });
  });

  it('edit_file applies to the effective content under suggestion mode', async () => {
    const ctx = makeCtx({ agent: agent(['file_write']) });
    const result = await run(findTool(ctx, 'edit_file'), {
      path: 'draft/main.md', old_string: 'file', new_string: 'doc',
    });
    expect(result.content[0].text).toMatch(/^Successfully proposed update to draft\/main\.md/);
    expect(proposeEdit).toHaveBeenCalledWith(1, expect.objectContaining({
      path: 'draft/main.md', proposedContent: 'doc body',
    }));
    expect(writeProjectFile).not.toHaveBeenCalled();
  });

  it('move_file records the canonical paths and mirrors the moved event', async () => {
    const ctx = makeCtx({ agent: agent(['file_move']) });
    const result = await run(findTool(ctx, 'move_file'), { from: 'a.md', to: 'b/a.md' });
    expect(result.isError).toBeUndefined();
    expect(result.details).toEqual({ from: 'a.md', to: 'b/a.md' });
    expect(pushed).toContainEqual({
      type: 'file_change', agent: 'ra', path: 'b/a.md', kind: 'moved', meta: { from: 'a.md' },
    });
  });
  // STH-54 (provider-neutral port): the neutral read_file — the single
  // executor both the Claude and the Pi adapters run — extracts PDF text
  // through the sandboxed pipeline and guards binary files. Identical
  // capability on both runtimes by construction.
  it('read_file on a .pdf returns sandbox-extracted text, not raw bytes (STH-54)', async () => {
    const ctx = makeCtx({ agent: agent(['file_read']) });
    const result = await run(findTool(ctx, 'read_file'), { path: 'papers/Study.PDF' });
    expect(extractProjectPdfText).toHaveBeenCalledWith(1, 'papers/Study.PDF');
    expect(readProjectFile).not.toHaveBeenCalled();
    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toMatch(/text extracted from PDF/);
    expect(result.content[0].text).toMatch(/first 200 pages/);
    expect(result.content[0].text).toMatch(/extracted pdf text$/);
  });
  it('read_file on a textless PDF and on a non-PDF binary returns a readable error (STH-54)', async () => {
    const ctx = makeCtx({ agent: agent(['file_read']) });

    extractProjectPdfText.mockResolvedValueOnce('  \n ');
    const scanned = await run(findTool(ctx, 'read_file'), { path: 'papers/scan.pdf' });
    expect(scanned.isError).toBe(true);
    expect(scanned.content[0].text).toMatch(/no extractable text/);

    readProjectFile.mockResolvedValueOnce(Buffer.from([0x50, 0x4b, 0x00, 0x01]));
    const bin = await run(findTool(ctx, 'read_file'), { path: 'figures/plot.png' });
    expect(bin.isError).toBe(true);
    expect(bin.content[0].text).toMatch(/binary file/);
  });
});

describe('server-derived identity (STH-1)', () => {
  it('dispatch_agent inherits depth, shared budget, job attribution, and context', async () => {
    const dispatchCalls = [];
    const ctx = makeCtx({
      agent: agent(['spawn_agent']),
      context: { activeDocument: 'draft/lit.md', dir: 'draft' },
      dispatch: async function* (task, internal) {
        dispatchCalls.push({ task, internal });
        yield { type: 'text', agent: 'ra', content: 'child result' };
      },
    });
    const result = await run(findTool(ctx, 'dispatch_agent'), { agent_slug: 'writer', task: 'write the intro' });
    expect(result.isError).toBeUndefined();
    // Issue #150 write 1: the child's reply is recorded as a task_state
    // entry and the dispatcher is told where, so it can point instead of paste.
    expect(result.content[0].text).toBe('child result\n\n[Recorded as memory #42.]');
    expect(rememberMemory).toHaveBeenCalledWith(1, expect.objectContaining({
      kind: 'task_state', body: 'child result', sourceAgent: 'writer', auto: true, tags: ['writer', 'dispatch'],
    }));
    expect(dispatchCalls).toHaveLength(1);
    const { task, internal } = dispatchCalls[0];
    expect(task).toMatchObject({ role: 'writer', projectId: 1, userId: 3, seeding: false });
    expect(task.input).toBe('write the intro');
    expect(task.context).toEqual({ activeDocument: 'draft/lit.md', dir: 'draft' });
    expect(internal).toMatchObject({ depth: 1, parentJobId: 42 });
    expect(internal.budget).toBe(ctx.budget); // one budget shared by the tree
  });

  it('dispatch_agent folds sub-agent text and surfaces failures', async () => {
    const ctx = makeCtx({
      agent: agent(['spawn_agent']),
      dispatch: async function* () {
        yield { type: 'text', agent: 'ra', content: 'part one' };
        yield { type: 'error', agent: 'ra', jobId: 42, message: 'child failed' };
      },
    });
    const result = await run(findTool(ctx, 'dispatch_agent'), { agent_slug: 'writer', task: 't' });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('child failed');
  });

  it('ask_user emits the question with job attribution and resolves via deliverReply', async () => {
    const ctx = makeCtx({ agent: agent(['ask_user']) });
    const promise = run(findTool(ctx, 'ask_user'), { question: 'Which tone?' });
    expect(pushed).toContainEqual({ type: 'question', agent: 'ra', jobId: 42, content: 'Which tone?' });
    deliverReply(42, 'warm');
    const result = await promise;
    expect(result).toMatchObject({ content: [{ type: 'text', text: 'warm' }] });
    expect(pushed.some((e) => e.type === 'question_expired')).toBe(false);
  });

  it('ask_user reports the park and the wake through ctx.waiting (issue #113 item 3)', async () => {
    const waiting = vi.fn(async () => {});
    const ctx = makeCtx({ agent: agent(['ask_user']), waiting });
    const promise = run(findTool(ctx, 'ask_user'), { question: 'Which tone?' });
    await new Promise((r) => setTimeout(r, 5));
    expect(waiting).toHaveBeenCalledWith('Which tone?');
    deliverReply(42, 'warm');
    await promise;
    expect(waiting).toHaveBeenLastCalledWith(null);
    expect(waiting).toHaveBeenCalledTimes(2);
  });

  it('ask_user does not report a wake when the run was stopped while parked', async () => {
    const waiting = vi.fn(async () => {});
    const ac = new AbortController();
    const ctx = makeCtx({ agent: agent(['ask_user']), waiting, signal: ac.signal });
    const promise = run(findTool(ctx, 'ask_user'), { question: 'Which tone?' });
    await new Promise((r) => setTimeout(r, 5));
    ac.abort();
    cancelQuestion(42);
    await promise;
    expect(waiting).toHaveBeenCalledTimes(1);
  });

  it('add_comment threads carry server-derived attribution, anchored to the quote', async () => {
    const ctx = makeCtx({ agent: agent(['add_comment']) });
    const result = await run(findTool(ctx, 'add_comment'), {
      path: 'draft/main.md', body: 'check this', quote: 'the sentence',
    });
    expect(result.isError).toBeUndefined();
    expect(createThread).toHaveBeenCalledWith(1, expect.objectContaining({
      path: 'draft/main.md',
      body: 'check this',
      quote: 'the sentence',
      agentSlug: 'ra',
      jobId: 42,
    }));
  });
});

describe('org-derived catalogs and secrets (STH-61 / secrets store)', () => {
  it('search_kuhn_guide returns guide sections with page + heading provenance (issue #170)', async () => {
    const tool = findTool(makeCtx(), 'search_kuhn_guide');
    expect(tool.readOnly).toBe(true);
    const res = await run(tool, { query: 'page limits' });
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('Page: "Editor" (editor.md) — section: Editor > Page limits');
    expect(res.content[0].text).toContain('Add `page_limits:` to the front matter.');
    const { guidePageCount, searchGuide } = await import('../../db/guide.js');
    searchGuide.mockReturnValueOnce([]);
    expect((await run(tool, { query: 'zzz' })).content[0].text).toMatch(/No guide section matched/);
    guidePageCount.mockReturnValueOnce(0);
    expect((await run(tool, { query: 'x' })).content[0].text).toMatch(/not available in this deployment/);
  });

  it('list_slide_themes reports built-ins, available catalog, and active org themes (STH-61)', async () => {
    getProject.mockResolvedValueOnce({ id: 1, org_id: 3 });
    const ctx = makeCtx({ agent: agent(['list_slide_themes']) });
    const result = await run(findTool(ctx, 'list_slide_themes'), {});
    expect(result.isError).toBeUndefined();
    const text = result.content[0].text;
    expect(text).toContain('- default (marp built-in)');
    expect(text).toContain('- kuhn — Kuhn: clean academic');
    expect(text).toContain('- acme — Acme (organization theme)');
    expect(text).not.toContain('gone'); // unavailable catalog rows hidden
    expect(text).not.toContain('- old'); // disabled org themes hidden
  });

  it('list_typst_templates reports available catalog and active org templates', async () => {
    getProject.mockResolvedValueOnce({ id: 1, org_id: 3 });
    const ctx = makeCtx({ agent: agent(['list_typst_templates']) });
    const result = await run(findTool(ctx, 'list_typst_templates'), {});
    expect(result.isError).toBeUndefined();
    const text = result.content[0].text;
    expect(text).toContain('`template: <name>`');
    expect(text).toContain('- nih-grant — NIH grant attachment: 0.5 in margins, Arial 11 pt');
    expect(text).toContain('- acme-letter — Acme letterhead (organization template)');
    expect(text).not.toContain('retired'); // unavailable catalog rows hidden
    expect(text).not.toContain('old-tpl'); // disabled org templates hidden
  });

  it('list_doc_types reports the org\'s effective catalog with slugs, titles and descriptions (issue #106)', async () => {
    getProject.mockResolvedValueOnce({ id: 1, org_id: 3 });
    const ctx = makeCtx({ agent: agent(['list_doc_types']) });
    const result = await run(findTool(ctx, 'list_doc_types'), {});
    expect(result.isError).toBeUndefined();
    const text = result.content[0].text;
    expect(text).toContain('use the slug as project_type');
    expect(text).toContain('- manuscript — Manuscript: IMRaD article');
    expect(text).toContain('- white-paper — White paper (organization type)');
  });

  it('save_project_config refuses a document type the org lacks, listing the valid slugs (issue #106)', async () => {
    getProject.mockResolvedValueOnce({ id: 1, org_id: 3 });
    const ctx = makeCtx({ agent: agent(['project_config']) });
    const result = await run(findTool(ctx, 'save_project_config'), {
      title: 'T', project_type: 'poem', research_question: 'q', deliverables: ['d'], timeline: 't',
    });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Unknown document type "poem"');
    expect(result.content[0].text).toContain('- manuscript — Manuscript');
    expect(result.content[0].text).toContain('- white-paper — White paper');
    expect(applyProjectConfig).not.toHaveBeenCalled();
    // An org-defined type is accepted like a catalog one.
    getProject.mockResolvedValueOnce({ id: 1, org_id: 3 });
    const ok = await run(findTool(ctx, 'save_project_config'), {
      title: 'T', project_type: 'white-paper', research_question: 'q', deliverables: ['d'], timeline: 't',
    });
    expect(ok.isError).toBeUndefined();
    expect(applyProjectConfig).toHaveBeenCalledWith(1, expect.objectContaining({ project_type: 'white-paper' }));
  });

  it('list_secrets renders names and env vars, never values', async () => {
    listSecretNamesForProject.mockReturnValueOnce([
      { name: 'nsduh-db', description: 'NSDUH warehouse (read-only)' },
    ]);
    const ctx = makeCtx({ agent: agent(['run_script']) });
    const result = await run(findTool(ctx, 'list_secrets'), {});
    expect(result.content[0].text).toContain('nsduh-db → env KUHN_SECRET_NSDUH_DB — NSDUH warehouse (read-only)');
  });

  it('run_script injects requested org secrets into the sandbox env; values stay out of the result', async () => {
    getSecretValueForProject.mockReturnValueOnce('postgresql://kuhn_analyst:hunter2@db:5432/nsduh');
    const ctx = makeCtx({ agent: agent(['run_script']) });
    const result = await run(findTool(ctx, 'run_script'), { path: 'analyst/query.py', args: [], secrets: ['nsduh-db'] });
    expect(getSecretValueForProject).toHaveBeenCalledWith(1, 'nsduh-db');
    expect(runScriptSandboxed).toHaveBeenCalledWith(1, expect.objectContaining({
      secretsEnv: { KUHN_SECRET_NSDUH_DB: 'postgresql://kuhn_analyst:hunter2@db:5432/nsduh' },
    }));
    expect(result.isError).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain('hunter2');
  });

  it('run_script without secrets passes secretsEnv null (the no-network default)', async () => {
    const ctx = makeCtx({ agent: agent(['run_script']) });
    await run(findTool(ctx, 'run_script'), { path: 'analyst/query.py', args: [] });
    expect(runScriptSandboxed).toHaveBeenCalledWith(1, expect.objectContaining({ secretsEnv: null }));
  });

  it('run_script refuses an unknown secret with available names only — never values', async () => {
    listSecretNamesForProject.mockReturnValueOnce([{ name: 'other-db', description: 'x' }]);
    const ctx = makeCtx({ agent: agent(['run_script']) });
    const result = await run(findTool(ctx, 'run_script'), { path: 'analyst/query.py', args: [], secrets: ['nsduh-db'] });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('No org secret "nsduh-db"');
    expect(result.content[0].text).toContain('other-db');
    expect(runScriptSandboxed).not.toHaveBeenCalled();
  });

  it('pubmed_search attaches the org ncbi-api-key server-side', async () => {
    getSecretValueForProject.mockReturnValueOnce('ncbi-key-123');
    const ctx = makeCtx({ agent: agent(['pubmed_search']) });
    const result = await run(findTool(ctx, 'pubmed_search'), { query: 'sglt2', max_results: 5 });
    expect(getSecretValueForProject).toHaveBeenCalledWith(1, 'ncbi-api-key');
    expect(pubmedSearch).toHaveBeenCalledWith('sglt2', 5, { apiKey: 'ncbi-key-123' });
    expect(JSON.stringify(result)).not.toContain('ncbi-key-123');
  });

  it('patent_search prefers EPO OPS, falls back to USPTO ODP, and never echoes a credential', async () => {
    const secrets = { 'epo-ops-credentials': 'opskey:opssecret', 'uspto-odp-api-key': 'odp-key-9' };
    getSecretValueForProject.mockImplementation((_p, name) => secrets[name] ?? null);
    const ctx = makeCtx({ agent: agent(['patent_search']) });
    const tool = findTool(ctx, 'patent_search');

    let result = await run(tool, { query: 'cochlear cooling', published_after: '2015' });
    expect(opsPatentSearch).toHaveBeenCalledWith(
      expect.objectContaining({ query: 'cochlear cooling', country: 'US', publishedAfter: '2015-01-01' }),
      { credentials: { key: 'opskey', secret: 'opssecret' }, maxResults: 10 },
    );
    expect(result.content[0].text).toContain('"backend": "EPO OPS"');

    delete secrets['epo-ops-credentials'];
    result = await run(tool, { query: 'cochlear cooling' });
    expect(odpPatentSearch).toHaveBeenCalledWith(expect.objectContaining({ query: 'cochlear cooling' }), { apiKey: 'odp-key-9', maxResults: 10 });
    expect(result.content[0].text).toContain('abstracts are not available');
    expect(JSON.stringify(result)).not.toMatch(/odp-key-9|opssecret/);

    result = await run(tool, { query: 'x', country: 'EP' });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('US filings only');

    delete secrets['uspto-odp-api-key'];
    result = await run(tool, { query: 'x' });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('epo-ops-credentials');
    expect(result.content[0].text).toContain('uspto-odp-api-key');

    result = await run(tool, { query: 'x', published_after: 'last year' });
    expect(result.content[0].text).toMatch(/dates must be YYYY/);
    getSecretValueForProject.mockImplementation(() => null);
  });

  it('funding_search reports a failing source next to the others and the SBIR.gov coverage gap', async () => {
    const ctx = makeCtx({ agent: agent(['funding_search']) });
    const result = await run(findTool(ctx, 'funding_search'), { query: 'tinnitus', program: 'sbir' });
    expect(result.isError).toBeUndefined();
    const out = JSON.parse(result.content[0].text);
    expect(out.sources.nih.results[0].title).toBe('NIH award');
    expect(out.sources.nsf.error).toContain('HTTP 503');
    expect(out.sources.sbir_gov.unavailable).toMatch(/DoD, DOE, NASA, USDA/);
    expect(sbirGovSearch).not.toHaveBeenCalled();
    expect(nihReporterSearch).toHaveBeenCalledWith(expect.objectContaining({ query: 'tinnitus', program: 'sbir' }), { maxResults: 10 });
  });
});
