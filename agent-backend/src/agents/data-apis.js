// External data APIs behind patent_search and funding_search.
//
// Status of each backend as of 2026-12-09 (see data-sources/catalog.json):
//   - EPO Open Patent Services (OPS) v3.2: live, OAuth client credentials
//     (free registration). Title+abstract CQL search across DOCDB, which
//     includes US grants and pre-grant publications. Primary patent source.
//   - USPTO Open Data Portal (ODP) Patent File Wrapper search: live, per-person
//     X-API-KEY (USPTO.gov + MFA + ID.me). Front-page metadata only (title,
//     parties, dates, CPC, status) — no abstract search. Patent fallback.
//   - PatentsView PatentSearch: paused since 2026-03-20 (migration to ODP);
//     deliberately not used.
//   - NIH RePORTER v2: live, keyless. SBIR/STTR by activity code.
//   - NSF Award Search: live, keyless. SBIR/STTR by fundProgramName.
//   - SBIR.gov awards API: 403 "undergoing maintenance". Probed and used
//     only when it answers, so it lights up again without a deploy.
//
// Credentials are resolved server-side by the caller (org secrets) and never
// reach the model. Every call is bounded by a timeout and a result cap, and
// leaves one structured log line.

import { log } from '../logger.js';

const TIMEOUT_MS = 20_000;
const ABSTRACT_CHARS = 1500;
const UA = 'Kuhn/0.1 (research-writing assistant)';

/** One value or an array of values (the OPS JSON convention) → array. */
export const asArray = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
/** OPS wraps scalars as {"$": value}. */
const text = (v) => (v == null ? null : typeof v === 'object' ? (v.$ ?? null) : String(v));
const clip = (s, n = ABSTRACT_CHARS) => (s && s.length > n ? `${s.slice(0, n)}…` : s ?? null);

async function timedFetch(source, url, init = {}) {
  const started = Date.now();
  let res;
  try {
    res = await fetch(url, {
      ...init,
      headers: { 'User-Agent': UA, ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    log.warn('data_api_call', { source, ok: false, ms: Date.now() - started, error: err.message });
    throw new Error(`${source} request failed: ${err.name === 'TimeoutError' ? 'timed out' : err.message}`);
  }
  log.info('data_api_call', { source, ok: res.ok, status: res.status, ms: Date.now() - started });
  return res;
}

// ---------------------------------------------------------------------------
// EPO OPS
// ---------------------------------------------------------------------------

const OPS = 'https://ops.epo.org/3.2';
const opsTokens = new Map(); // credentials -> { token, expiresAt }

/**
 * Parse the org secret: "consumer_key:consumer_secret".
 * @returns {{key: string, secret: string}|null}
 */
export function parseOpsCredentials(value) {
  if (typeof value !== 'string') return null;
  const i = value.indexOf(':');
  if (i <= 0 || i === value.length - 1) return null;
  return { key: value.slice(0, i).trim(), secret: value.slice(i + 1).trim() };
}

async function opsToken(creds) {
  const cacheKey = `${creds.key}:${creds.secret}`;
  const cached = opsTokens.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 30_000) return cached.token;
  const res = await timedFetch('epo-ops', `${OPS}/auth/accesstoken`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${creds.key}:${creds.secret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) {
    throw new Error(`EPO OPS authentication failed (HTTP ${res.status}) — check the org secret "epo-ops-credentials"`);
  }
  const body = await res.json();
  const ttl = Number(body.expires_in) || 1200;
  opsTokens.set(cacheKey, { token: body.access_token, expiresAt: Date.now() + ttl * 1000 });
  return body.access_token;
}

/** Test hook: forget cached OPS tokens. */
export function resetOpsTokenCache() {
  opsTokens.clear();
}

const cqlQuote = (s) => `"${String(s).replace(/["\\]/g, ' ').trim()}"`;

/** Build the OPS CQL query from patent_search arguments. */
export function buildOpsQuery({ query, country = 'US', cpc = null, applicant = null, publishedAfter = null, publishedBefore = null }) {
  const parts = [`ta all ${cqlQuote(query)}`];
  if (country && country.toUpperCase() !== 'ANY') parts.push(`pn=${country.toUpperCase().replace(/[^A-Z]/g, '')}`);
  if (cpc) parts.push(`cpc=${String(cpc).replace(/[^A-Za-z0-9/]/g, '')}`);
  if (applicant) parts.push(`pa=${cqlQuote(applicant)}`);
  const day = (d) => String(d).replace(/-/g, '');
  if (publishedAfter) parts.push(`pd>=${day(publishedAfter)}`);
  if (publishedBefore) parts.push(`pd<=${day(publishedBefore)}`);
  return parts.join(' and ');
}

const pickLang = (items, getText) => {
  const all = asArray(items);
  const en = all.find((x) => x?.['@lang'] === 'en') ?? all[0];
  return en ? getText(en) : null;
};

const partyNames = (list, nameKey) => {
  const all = asArray(list);
  // OPS gives each party twice (epodoc + original); prefer the original form.
  const original = all.filter((p) => p?.['@data-format'] === 'original');
  return [...new Set((original.length ? original : all)
    .map((p) => text(p?.[nameKey]?.name))
    .filter(Boolean)
    .map((n) => n.replace(/,\s*$/, '').trim()))];
};

const fmtDate = (d) => (d && /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : d ?? null);

/** Normalize one OPS exchange-document. */
export function normalizeOpsDocument(doc) {
  const country = doc?.['@country'] ?? '';
  const number = doc?.['@doc-number'] ?? '';
  const kind = doc?.['@kind'] ?? '';
  const bib = doc?.['bibliographic-data'] ?? {};
  const pubIds = asArray(bib['publication-reference']?.['document-id']);
  const docdb = pubIds.find((d) => d?.['@document-id-type'] === 'docdb') ?? pubIds[0];
  const cpc = asArray(bib['patent-classifications']?.['patent-classification'])
    .map((c) => {
      const [s, cl, sc, mg, sg] = ['section', 'class', 'subclass', 'main-group', 'subgroup'].map((k) => text(c?.[k]) ?? '');
      return s ? `${s}${cl}${sc} ${mg}/${sg}`.trim() : null;
    })
    .filter(Boolean);
  const abstract = pickLang(doc?.abstract, (a) => asArray(a.p).map(text).filter(Boolean).join(' '));
  const id = `${country}${number}${kind}`;
  return {
    number: id,
    title: pickLang(bib['invention-title'], text),
    abstract: clip(abstract),
    applicants: partyNames(bib.parties?.applicants?.applicant, 'applicant-name'),
    inventors: partyNames(bib.parties?.inventors?.inventor, 'inventor-name'),
    publication_date: fmtDate(text(docdb?.date)),
    cpc: [...new Set(cpc)].slice(0, 8),
    url: `https://patents.google.com/patent/${id}`,
    source: 'EPO OPS (DOCDB)',
  };
}

/**
 * Search EPO OPS published data (bibliographic + abstract).
 * @returns {Promise<{total: number, query: string, results: object[]}>}
 */
export async function opsPatentSearch(args, { credentials, maxResults = 10 }) {
  const token = await opsToken(credentials);
  const q = buildOpsQuery(args);
  const n = Math.min(Math.max(1, maxResults), 50);
  const url = `${OPS}/rest-services/published-data/search/biblio?${new URLSearchParams({ q, Range: `1-${n}` })}`;
  const res = await timedFetch('epo-ops', url, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });
  // OPS answers "no results" with a 404 CLIENT.NotFound.
  if (res.status === 404) return { total: 0, query: q, results: [] };
  if (!res.ok) throw new Error(`EPO OPS search failed: HTTP ${res.status}`);
  const body = await res.json();
  const search = body?.['ops:world-patent-data']?.['ops:biblio-search'] ?? {};
  const docs = asArray(search['ops:search-result']?.['exchange-documents'])
    .flatMap((d) => asArray(d?.['exchange-document']));
  return {
    total: Number(search['@total-result-count']) || docs.length,
    query: q,
    results: docs.slice(0, n).map(normalizeOpsDocument),
  };
}

// ---------------------------------------------------------------------------
// USPTO Open Data Portal (Patent File Wrapper search)
// ---------------------------------------------------------------------------

const ODP = 'https://api.uspto.gov/api/v1';

const luceneTerms = (s) => String(s).replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, ' ').split(/\s+/).filter(Boolean);

/** Normalize one ODP patentFileWrapperDataBag entry. */
export function normalizeOdpRecord(rec) {
  const m = rec?.applicationMetaData ?? {};
  const names = (bag, ...keys) => asArray(bag)
    .map((p) => keys.map((k) => p?.[k]).find(Boolean))
    .filter(Boolean);
  const patentNumber = m.patentNumber ?? null;
  const pub = m.earliestPublicationNumber ?? null;
  const number = patentNumber ? `US${patentNumber}` : pub ?? `US application ${rec?.applicationNumberText ?? '?'}`;
  return {
    number,
    application_number: rec?.applicationNumberText ?? null,
    title: m.inventionTitle ?? null,
    abstract: null, // not in the ODP search index
    applicants: names(m.applicantBag, 'applicantNameText'),
    inventors: names(m.inventorBag, 'inventorNameText'),
    filing_date: m.filingDate ?? null,
    grant_date: m.grantDate ?? null,
    status: m.applicationStatusDescriptionText ?? null,
    cpc: asArray(m.cpcClassificationBag).slice(0, 8),
    url: patentNumber ? `https://patents.google.com/patent/US${patentNumber}` : null,
    source: 'USPTO Open Data Portal',
  };
}

/**
 * Title search over USPTO ODP application metadata (no abstracts).
 * @returns {Promise<{total: number, query: string, results: object[]}>}
 */
export async function odpPatentSearch({ query, applicant = null, publishedAfter = null, publishedBefore = null }, { apiKey, maxResults = 10 }) {
  const terms = luceneTerms(query);
  if (terms.length === 0) throw new Error('query has no searchable words');
  let q = `applicationMetaData.inventionTitle:(${terms.join(' AND ')})`;
  if (applicant) q += ` AND applicationMetaData.firstApplicantName:(${luceneTerms(applicant).join(' AND ')})`;
  const body = { q, pagination: { offset: 0, limit: Math.min(Math.max(1, maxResults), 50) } };
  if (publishedAfter || publishedBefore) {
    body.rangeFilters = [{
      field: 'applicationMetaData.filingDate',
      valueFrom: publishedAfter ?? '1900-01-01',
      valueTo: publishedBefore ?? new Date().toISOString().slice(0, 10),
    }];
  }
  const res = await timedFetch('uspto-odp', `${ODP}/patent/applications/search`, {
    method: 'POST',
    headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  if (res.status === 404) return { total: 0, query: q, results: [] };
  if (res.status === 401 || res.status === 403) {
    throw new Error(`USPTO ODP refused the API key (HTTP ${res.status}) — check the org secret "uspto-odp-api-key" and that the key is activated`);
  }
  if (!res.ok) throw new Error(`USPTO ODP search failed: HTTP ${res.status}`);
  const json = await res.json();
  const bag = asArray(json?.patentFileWrapperDataBag);
  return { total: Number(json?.count) || bag.length, query: q, results: bag.map(normalizeOdpRecord) };
}

// ---------------------------------------------------------------------------
// Funding: NIH RePORTER, NSF Award Search, SBIR.gov
// ---------------------------------------------------------------------------

// NIH activity codes. SBIR: R43 (Phase I), R44 (Phase II / Fast-Track),
// U43/U44 (cooperative agreements). STTR: R41 (Phase I), R42 (Phase II).
export const NIH_ACTIVITY_CODES = { sbir: ['R43', 'R44', 'U43', 'U44'], sttr: ['R41', 'R42'] };
const NIH_PHASE = { R43: 'Phase I', R41: 'Phase I', U43: 'Phase I', R44: 'Phase II', R42: 'Phase II', U44: 'Phase II' };

const yearRange = (from, to) => {
  const now = new Date().getUTCFullYear();
  const a = Number(from) || now - 5;
  const b = Number(to) || now;
  const out = [];
  for (let y = Math.max(1985, Math.min(a, b)); y <= Math.min(now + 1, Math.max(a, b)); y++) out.push(y);
  return out;
};

const programs = (program) => (program === 'sbir' ? ['sbir'] : program === 'sttr' ? ['sttr'] : ['sbir', 'sttr']);

export async function nihReporterSearch({ query, program = 'both', yearFrom = null, yearTo = null }, { maxResults = 10 } = {}) {
  const body = {
    criteria: {
      advanced_text_search: { operator: 'and', search_field: 'projecttitle,terms,abstracttext', search_text: query },
      activity_codes: programs(program).flatMap((p) => NIH_ACTIVITY_CODES[p]),
      fiscal_years: yearRange(yearFrom, yearTo),
    },
    include_fields: ['ApplId', 'ProjectTitle', 'AbstractText', 'ProjectNum', 'FiscalYear', 'AwardAmount',
      'ActivityCode', 'Organization', 'ContactPiName', 'AgencyIcAdmin'],
    offset: 0,
    limit: Math.min(Math.max(1, maxResults), 50),
  };
  const res = await timedFetch('nih-reporter', 'https://api.reporter.nih.gov/v2/projects/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`NIH RePORTER search failed: HTTP ${res.status}`);
  const json = await res.json();
  return {
    total: Number(json?.meta?.total) || 0,
    results: asArray(json?.results).map((r) => ({
      title: r.project_title ?? null,
      firm: r.organization?.org_name ?? null,
      agency: `NIH${r.agency_ic_admin?.abbreviation ? ` (${r.agency_ic_admin.abbreviation})` : ''}`,
      program: NIH_ACTIVITY_CODES.sttr.includes(r.activity_code) ? 'STTR' : 'SBIR',
      phase: NIH_PHASE[r.activity_code] ?? null,
      award_id: r.project_num ?? null,
      year: r.fiscal_year ?? null,
      amount: r.award_amount ?? null,
      pi: r.contact_pi_name ?? null,
      abstract: clip(r.abstract_text),
      url: r.appl_id ? `https://reporter.nih.gov/project-details/${r.appl_id}` : null,
      source: 'NIH RePORTER',
    })),
  };
}

export async function nsfAwardSearch({ query, program = 'both', yearFrom = null, yearTo = null }, { maxResults = 10 } = {}) {
  const years = yearRange(yearFrom, yearTo);
  const per = Math.min(Math.max(1, maxResults), 25); // NSF rpp max is 25
  let total = 0;
  const results = [];
  for (const p of programs(program)) {
    const params = new URLSearchParams({
      keyword: query,
      fundProgramName: p.toUpperCase(),
      rpp: String(per),
      startDateStart: `01/01/${years[0]}`,
      startDateEnd: `12/31/${years[years.length - 1]}`,
    });
    const res = await timedFetch('nsf-awards', `https://api.nsf.gov/services/v1/awards.json?${params}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`NSF Award Search failed: HTTP ${res.status}`);
    const json = await res.json();
    total += Number(json?.response?.metadata?.totalCount) || 0;
    for (const a of asArray(json?.response?.award)) {
      const prog = String(a.fundProgramName ?? '');
      results.push({
        title: a.title ?? null,
        firm: a.awardeeName ?? null,
        agency: 'NSF',
        program: /STTR/i.test(prog) ? 'STTR' : 'SBIR',
        phase: /Phase II/i.test(prog) ? 'Phase II' : /Phase I/i.test(prog) ? 'Phase I' : null,
        award_id: a.id ?? null,
        year: a.startDate ? Number(String(a.startDate).slice(-4)) || null : null,
        amount: a.fundsObligatedAmt != null ? Number(a.fundsObligatedAmt) : null,
        pi: a.pdPIName ?? null,
        abstract: clip(a.abstractText),
        url: a.id ? `https://www.nsf.gov/awardsearch/show-award/?AWD_ID=${a.id}` : null,
        source: 'NSF Award Search',
      });
    }
  }
  return { total, results: results.slice(0, maxResults) };
}

// SBIR.gov is probed at most once per SBIR_PROBE_TTL_MS: while it is down a
// search costs one fast failed request per interval, not one per call.
const SBIR_PROBE_TTL_MS = 30 * 60 * 1000;
let sbirProbe = { at: 0, up: false };

/** Test hook. */
export function resetSbirProbe() {
  sbirProbe = { at: 0, up: false };
}

export async function sbirGovAvailable() {
  if (Date.now() - sbirProbe.at < SBIR_PROBE_TTL_MS) return sbirProbe.up;
  let up = false;
  try {
    const res = await timedFetch('sbir-gov', 'https://api.www.sbir.gov/public/api/awards?rows=1', { headers: { Accept: 'application/json' } });
    up = res.ok;
  } catch {
    up = false;
  }
  sbirProbe = { at: Date.now(), up };
  return up;
}

export async function sbirGovSearch({ query, program = 'both', yearFrom = null, yearTo = null }, { maxResults = 10 } = {}) {
  // `keyword` is how the API was queried before the 2025 maintenance; its
  // current parameter list does not document it. Filter locally as well, so
  // an ignored keyword cannot flood the results with unrelated awards.
  const params = new URLSearchParams({ keyword: query, rows: String(Math.min(100, maxResults * 5)) });
  const res = await timedFetch('sbir-gov', `https://api.www.sbir.gov/public/api/awards?${params}`, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`SBIR.gov search failed: HTTP ${res.status}`);
  const rows = asArray(await res.json());
  const words = luceneTerms(query).map((w) => w.toLowerCase());
  const years = yearRange(yearFrom, yearTo);
  const progs = programs(program).map((p) => p.toUpperCase());
  const results = rows
    .filter((r) => {
      const hay = `${r.award_title ?? ''} ${r.abstract ?? ''} ${r.research_area_keywords ?? ''}`.toLowerCase();
      const year = Number(r.award_year);
      return words.every((w) => hay.includes(w))
        && (!year || years.includes(year))
        && (!r.program || progs.includes(String(r.program).toUpperCase()));
    })
    .slice(0, maxResults)
    .map((r) => ({
      title: r.award_title ?? null,
      firm: r.firm ?? null,
      agency: [r.agency, r.branch].filter(Boolean).join(' / ') || null,
      program: r.program ?? null,
      phase: r.phase ?? null,
      award_id: r.contract ?? r.agency_tracking_number ?? null,
      year: r.award_year ? Number(r.award_year) : null,
      amount: r.award_amount != null ? Number(r.award_amount) : null,
      pi: r.pi_name ?? null,
      abstract: clip(r.abstract),
      url: r.award_link ? (String(r.award_link).startsWith('http') ? r.award_link : `https://www.sbir.gov${r.award_link}`) : null,
      source: 'SBIR.gov',
    }));
  return { total: results.length, results };
}
