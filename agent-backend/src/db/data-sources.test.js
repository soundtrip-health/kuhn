import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest';

// Real in-memory SQLite + a temp catalog root (the doc-types.test.js rig).
process.env.KUHN_SQLITE_PATH = ':memory:';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, '../../..');

let exec; let querySync; let config;
let ds;
let root;

beforeAll(async () => {
  ({ exec, querySync } = await import('../db.js'));
  ({ config } = await import('../config.js'));
  exec(readFileSync(resolve(__dirname, 'schema.sql'), 'utf-8'));
  root = await mkdtemp(join(tmpdir(), 'kuhn-data-sources-'));
  config.dataSources.catalogRoot = root;
  ds = await import('./data-sources.js');
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

beforeEach(() => {
  querySync('DELETE FROM catalog_data_sources');
});

const src = (over = {}) => ({
  id: 'pubmed', title: 'PubMed', publisher: 'NLM', url: 'https://pubmed.ncbi.nlm.nih.gov/',
  kind: 'database', access: 'public', license: 'US government work', doc_types: ['*'], ...over,
});
const manifest = (sources) => ({ catalog_version: 1, sources });
const seed = async (sources) => {
  await writeFile(join(root, 'catalog.json'), JSON.stringify(manifest(sources)));
  await ds.seedDataSourceCatalog();
};

describe('validateDataSourceManifest', () => {
  it('accepts a minimal valid manifest', () => {
    expect(() => ds.validateDataSourceManifest(manifest([src()]))).not.toThrow();
  });

  it.each([
    ['a non-https url', { url: 'http://example.org/' }, /https URL/],
    ['an unknown kind', { kind: 'blog' }, /kind must be/],
    ['an unknown access', { access: 'paid' }, /access must be/],
    ['empty doc_types', { doc_types: [] }, /doc_types/],
    ['a bad doc_type slug', { doc_types: ['Grant!'] }, /doc_types/],
    ['a bad tool name', { tool: 'Pubmed Search' }, /tool must be/],
    ['a missing license', { license: '' }, /license is required/],
    ['a bad id', { id: 'Pub Med' }, /id must be a slug/],
  ])('rejects %s', (_label, over, re) => {
    expect(() => ds.validateDataSourceManifest(manifest([src(over)]))).toThrow(re);
  });

  it('rejects duplicate ids', () => {
    expect(() => ds.validateDataSourceManifest(manifest([src(), src()]))).toThrow(/duplicate source id/);
  });
});

describe('seedDataSourceCatalog + dataSourcesForDocType', () => {
  it('returns type-specific sources first, then the "*" ones, in manifest order', async () => {
    await seed([
      src({ id: 'pubmed', doc_types: ['*'] }),
      src({ id: 'reporter', title: 'NIH RePORTER', url: 'https://reporter.nih.gov/', doc_types: ['grant'] }),
      src({ id: 'ctgov', title: 'ClinicalTrials.gov', url: 'https://clinicaltrials.gov/', doc_types: ['rct-protocol', 'grant'] }),
      src({ id: 'ich', title: 'ICH', url: 'https://www.ich.org/', doc_types: ['rct-protocol'] }),
    ]);
    expect(ds.dataSourcesForDocType('grant').map((s) => s.id)).toEqual(['reporter', 'ctgov', 'pubmed']);
    expect(ds.dataSourcesForDocType('rct-protocol').map((s) => s.id)).toEqual(['ctgov', 'ich', 'pubmed']);
    // An org-only slug the registry does not know gets just the "*" entries.
    expect(ds.dataSourcesForDocType('board-memo').map((s) => s.id)).toEqual(['pubmed']);
    expect(ds.dataSourcesForDocType('grant')[0].doc_types).toEqual(['grant']);
  });

  it('marks dropped sources unavailable and re-activates them when they return', async () => {
    await seed([src(), src({ id: 'arxiv', url: 'https://arxiv.org/' })]);
    await seed([src()]);
    expect(querySync("SELECT available FROM catalog_data_sources WHERE id = 'arxiv'").rows[0].available).toBe(0);
    expect(ds.dataSourcesForDocType('manuscript').map((s) => s.id)).toEqual(['pubmed']);
    await seed([src(), src({ id: 'arxiv', url: 'https://arxiv.org/' })]);
    expect(ds.dataSourcesForDocType('manuscript').map((s) => s.id)).toEqual(['pubmed', 'arxiv']);
  });
});

describe('dataSourcesPromptSection', () => {
  const rows = [
    { title: 'PubMed', publisher: 'NLM', url: 'https://pubmed.ncbi.nlm.nih.gov/', access: 'public', tool: 'pubmed_search', notes: null },
    { title: 'USPTO ODP', publisher: 'USPTO', url: 'https://data.uspto.gov/', access: 'key-required', tool: null, notes: 'Status and CPC' },
  ];

  it('renders one line per source with tool, access and notes', () => {
    const text = ds.dataSourcesPromptSection(rows);
    expect(text).toMatch(/^## Reputable data sources/);
    expect(text).toContain('- **PubMed** (NLM) — https://pubmed.ncbi.nlm.nih.gov/ — tool: `pubmed_search`');
    expect(text).toContain('- **USPTO ODP** (USPTO) — https://data.uspto.gov/ — key-required — Status and CPC');
  });

  it('caps the list and says how many were left out', () => {
    const text = ds.dataSourcesPromptSection(rows, { max: 1 });
    expect(text).toContain('**PubMed**');
    expect(text).not.toContain('**USPTO ODP**');
    expect(text).toContain('…and 1 more in the registry.');
  });

  it('returns null when there is nothing to show', () => {
    expect(ds.dataSourcesPromptSection([])).toBeNull();
    expect(ds.dataSourcesPromptSection(rows, { max: 0 })).toBeNull();
  });
});

describe('the shipped data-sources/catalog.json', () => {
  const shipped = JSON.parse(readFileSync(join(REPO, 'data-sources/catalog.json'), 'utf-8'));

  it('validates', () => {
    expect(() => ds.validateDataSourceManifest(shipped)).not.toThrow();
  });

  it('tags only document types the doc-types catalog ships (or "*")', () => {
    const docTypes = JSON.parse(readFileSync(join(REPO, 'doc-types/catalog.json'), 'utf-8'));
    const slugs = new Set(docTypes.types.map((t) => t.slug));
    for (const s of shipped.sources) {
      for (const t of s.doc_types) {
        expect(t === '*' || slugs.has(t), `${s.id} tags unknown doc type ${t}`).toBe(true);
      }
    }
  });

  it('names only tools that are seeded', async () => {
    const { TOOLS } = await import('./seed-data.js');
    const tools = new Set(TOOLS.map((t) => t.slug));
    for (const s of shipped.sources.filter((x) => x.tool)) {
      expect(tools.has(s.tool), `${s.id} names unknown tool ${s.tool}`).toBe(true);
    }
  });

  it('fits every shipped document type\'s sources under the prompt cap', () => {
    const docTypes = JSON.parse(readFileSync(join(REPO, 'doc-types/catalog.json'), 'utf-8'));
    const cap = config.dataSources.maxPromptSources;
    for (const t of docTypes.types) {
      const n = shipped.sources.filter((s) => s.doc_types.includes(t.slug) || s.doc_types.includes('*')).length;
      expect(n, `${t.slug} has ${n} sources, cap ${cap}`).toBeLessThanOrEqual(cap);
    }
  });

  it('gives every shipped document type at least one specific source', () => {
    const docTypes = JSON.parse(readFileSync(join(REPO, 'doc-types/catalog.json'), 'utf-8'));
    for (const t of docTypes.types) {
      expect(shipped.sources.some((s) => s.doc_types.includes(t.slug)), `no source for ${t.slug}`).toBe(true);
    }
  });
});
