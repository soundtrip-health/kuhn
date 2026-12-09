// Curated data-source registry: the reputable databases, APIs, guidance
// portals and statutes/regulations agents should reach for, per document
// type. catalog_data_sources is seeded from data-sources/catalog.json with
// the doc-type discipline (idempotent upserts in manifest order; rows that
// leave the manifest go available = 0, never deleted). At run time the
// sources tagged with the project's document type (plus the "*" entries)
// are rendered into the system prompt of agents that look things up —
// see dataSourcesPromptSection and agents/runtime.js.
//
// This is prompt guidance, not an allowlist: web search/fetch can still
// reach anything. Ranking the registry above the open web is the point.

import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { config } from '../config.js';
import { querySync, transaction } from '../db.js';

export const DATA_SOURCE_ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
export const DATA_SOURCE_KINDS = ['database', 'api', 'guidance-portal', 'statute-regulation'];
export const DATA_SOURCE_ACCESS = ['public', 'key-required', 'registration-required'];
const DOC_TYPE_TAG_RE = /^(\*|[a-z0-9][a-z0-9-]{1,39})$/;
const TOOL_NAME_RE = /^[a-z][a-z0-9_]{1,63}$/;

export class DataSourceError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DataSourceError';
    this.code = 'invalid_manifest';
  }
}

const catalogRoot = () => resolve(config.dataSources?.catalogRoot ?? 'data-sources');
const fail = (msg) => { throw new DataSourceError(`data-sources/catalog.json: ${msg}`); };
const isNonEmptyString = (s) => typeof s === 'string' && s.trim().length > 0;

function isHttpsUrl(s) {
  if (typeof s !== 'string') return false;
  try {
    return new URL(s).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Structural validation; throws DataSourceError with the first problem. */
export function validateDataSourceManifest(manifest) {
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) {
    fail('manifest must be an object');
  }
  if (!Number.isInteger(manifest.catalog_version) || manifest.catalog_version < 1) {
    fail('catalog_version must be a positive integer');
  }
  if (!Array.isArray(manifest.sources)) fail('sources must be an array');
  const ids = new Set();
  for (const s of manifest.sources) {
    if (s === null || typeof s !== 'object' || Array.isArray(s)) fail('every source must be an object');
    const label = `source ${JSON.stringify(s.id)}`;
    if (typeof s.id !== 'string' || !DATA_SOURCE_ID_RE.test(s.id)) fail(`${label}: id must be a slug`);
    if (ids.has(s.id)) fail(`duplicate source id: ${s.id}`);
    ids.add(s.id);
    if (!isNonEmptyString(s.title)) fail(`${label}: title is required`);
    if (!isNonEmptyString(s.publisher)) fail(`${label}: publisher is required`);
    if (!isHttpsUrl(s.url)) fail(`${label}: url must be an https URL`);
    if (!DATA_SOURCE_KINDS.includes(s.kind)) fail(`${label}: kind must be one of ${DATA_SOURCE_KINDS.join(', ')}`);
    if (!DATA_SOURCE_ACCESS.includes(s.access)) fail(`${label}: access must be one of ${DATA_SOURCE_ACCESS.join(', ')}`);
    if (!isNonEmptyString(s.license)) fail(`${label}: license is required`);
    if (!Array.isArray(s.doc_types) || s.doc_types.length === 0
      || s.doc_types.some((t) => typeof t !== 'string' || !DOC_TYPE_TAG_RE.test(t))) {
      fail(`${label}: doc_types must be a non-empty array of document-type slugs or "*"`);
    }
    if (s.tool != null && (typeof s.tool !== 'string' || !TOOL_NAME_RE.test(s.tool))) {
      fail(`${label}: tool must be a Kuhn tool name or absent`);
    }
    if (s.tags != null && (!Array.isArray(s.tags) || s.tags.some((t) => typeof t !== 'string'))) {
      fail(`${label}: tags must be an array of strings`);
    }
    if (s.notes != null && typeof s.notes !== 'string') fail(`${label}: notes must be a string`);
  }
  return manifest;
}

/** @returns {Promise<object|null>} the manifest, or null when absent (seed warns). */
export async function loadDataSourceManifest() {
  let raw;
  try {
    raw = await readFile(join(catalogRoot(), 'catalog.json'), 'utf-8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  let manifest;
  try {
    manifest = JSON.parse(raw);
  } catch (err) {
    throw new DataSourceError(`data-sources/catalog.json: not valid JSON (${err.message})`);
  }
  return validateDataSourceManifest(manifest);
}

export async function seedDataSourceCatalog() {
  const manifest = await loadDataSourceManifest();
  if (!manifest) {
    console.warn('[seed] data-sources/catalog.json not found — data-source registry not seeded.');
    return;
  }
  const rows = manifest.sources.map((s, i) => ({
    id: s.id,
    title: s.title.trim(),
    publisher: s.publisher.trim(),
    url: s.url,
    kind: s.kind,
    access: s.access,
    license: s.license.trim(),
    doc_types: JSON.stringify([...new Set(s.doc_types)]),
    tool: s.tool ?? null,
    tags: JSON.stringify(s.tags ?? []),
    notes: s.notes?.trim() || null,
    sort_order: i,
  }));
  transaction(() => {
    for (const r of rows) {
      querySync(
        `INSERT INTO catalog_data_sources
           (id, title, publisher, url, kind, access, license, doc_types, tool, tags, notes, sort_order, available)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 1)
         ON CONFLICT (id) DO UPDATE SET
           title = excluded.title, publisher = excluded.publisher, url = excluded.url,
           kind = excluded.kind, access = excluded.access, license = excluded.license,
           doc_types = excluded.doc_types, tool = excluded.tool, tags = excluded.tags,
           notes = excluded.notes, sort_order = excluded.sort_order, available = 1`,
        [r.id, r.title, r.publisher, r.url, r.kind, r.access, r.license,
          r.doc_types, r.tool, r.tags, r.notes, r.sort_order],
      );
    }
    querySync(
      `UPDATE catalog_data_sources SET available = 0
       WHERE id NOT IN (SELECT value FROM json_each($1))`,
      [JSON.stringify(rows.map((r) => r.id))],
    );
  });
  console.log(`[seed] Data-source registry v${manifest.catalog_version}: ${rows.length} sources.`);
}

const parseRow = (row) => {
  const arr = (v) => {
    try {
      const parsed = JSON.parse(v || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };
  return { ...row, doc_types: arr(row.doc_types), tags: arr(row.tags) };
};

/**
 * Available sources for a document type: those tagged with the slug, then
 * the "*" (every type) entries, each group in manifest order. A slug the
 * registry does not know (an org-only type) gets just the "*" entries.
 */
export function dataSourcesForDocType(slug) {
  return querySync(
    `SELECT s.*,
            EXISTS (SELECT 1 FROM json_each(s.doc_types) WHERE value = $1) AS specific
     FROM catalog_data_sources s
     WHERE s.available = 1
       AND EXISTS (SELECT 1 FROM json_each(s.doc_types) WHERE value = $1 OR value = '*')
     ORDER BY specific DESC, s.sort_order`,
    [slug ?? ''],
  ).rows.map(parseRow);
}

export function listCatalogDataSources() {
  return querySync('SELECT * FROM catalog_data_sources ORDER BY sort_order, id').rows.map(parseRow);
}

/**
 * The "## Reputable data sources" system-prompt section, or null when there
 * is nothing to say. Capped by config.dataSources.maxPromptSources so a
 * large registry can never crowd out the agent's own prompt.
 */
const DEFAULT_PROMPT_SOURCES = 20;

export function dataSourcesPromptSection(sources, { max = config.dataSources?.maxPromptSources ?? DEFAULT_PROMPT_SOURCES } = {}) {
  if (!Array.isArray(sources) || sources.length === 0) return null;
  const shown = sources.slice(0, Math.max(0, max));
  if (shown.length === 0) return null;
  const lines = [
    '## Reputable data sources',
    'Kuhn keeps a curated registry of authoritative sources for this kind of document. Prefer them over',
    'secondary summaries and the open web, cite the primary source, and use the named tool where one is',
    'given (otherwise reach the source with web search/fetch). The list is guidance, not a whitelist: if',
    'the task needs something outside it, use it and say why it is credible.',
    '',
  ];
  for (const s of shown) {
    const bits = [`**${s.title}** (${s.publisher}) — ${s.url}`];
    if (s.tool) bits.push(`tool: \`${s.tool}\``);
    if (s.access !== 'public') bits.push(s.access);
    if (s.notes) bits.push(s.notes);
    lines.push(`- ${bits.join(' — ')}`);
  }
  if (sources.length > shown.length) {
    lines.push(`- …and ${sources.length - shown.length} more in the registry.`);
  }
  return lines.join('\n');
}
