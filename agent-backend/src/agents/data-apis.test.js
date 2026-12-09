import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../logger.js', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const api = await import('./data-apis.js');

const json = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
let fetchMock;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  api.resetOpsTokenCache();
  api.resetSbirProbe();
});
afterEach(() => vi.unstubAllGlobals());

// An OPS biblio-search response in the documented JSON convention: scalars
// as {"$": …}, single children as objects, repeated children as arrays.
// (Shape from the OPS v3.2 reference; not yet checked against a live key.)
const opsDoc = {
  '@country': 'US', '@doc-number': '2024123456', '@kind': 'A1',
  'bibliographic-data': {
    'publication-reference': {
      'document-id': [
        { '@document-id-type': 'docdb', country: { $: 'US' }, 'doc-number': { $: '2024123456' }, kind: { $: 'A1' }, date: { $: '20240418' } },
        { '@document-id-type': 'epodoc', 'doc-number': { $: 'US2024123456' }, date: { $: '20240418' } },
      ],
    },
    'invention-title': [{ '@lang': 'fr', $: 'Dispositif' }, { '@lang': 'en', $: 'Cooling device for tinnitus' }],
    parties: {
      applicants: {
        applicant: [
          { '@data-format': 'epodoc', 'applicant-name': { name: { $: 'RESTOREAR DEVICES LLC [US]' } } },
          { '@data-format': 'original', 'applicant-name': { name: { $: 'RestorEar Devices, LLC' } } },
        ],
      },
      inventors: { inventor: { '@data-format': 'original', 'inventor-name': { name: { $: 'King, Curtis,' } } } },
    },
    'patent-classifications': {
      'patent-classification': [
        { section: { $: 'A' }, class: { $: '61' }, subclass: { $: 'F' }, 'main-group': { $: '7' }, subgroup: { $: '00' } },
      ],
    },
  },
  abstract: { '@lang': 'en', p: { $: 'A wearable device cools the cochlea.' } },
};

describe('EPO OPS', () => {
  it('builds CQL from the tool arguments, quoting and stripping unsafe characters', () => {
    expect(api.buildOpsQuery({
      query: 'cochlear "cooling"', country: 'us', cpc: 'A61F7/00', applicant: 'RestorEar',
      publishedAfter: '2015-01-01', publishedBefore: '2026-12-31',
    })).toBe('ta all "cochlear  cooling" and pn=US and cpc=A61F7/00 and pa="RestorEar" and pd>=20150101 and pd<=20261231');
    expect(api.buildOpsQuery({ query: 'x', country: 'any' })).toBe('ta all "x"');
  });

  it('parses "key:secret" credentials and rejects malformed values', () => {
    expect(api.parseOpsCredentials('abc:def')).toEqual({ key: 'abc', secret: 'def' });
    expect(api.parseOpsCredentials('abc')).toBeNull();
    expect(api.parseOpsCredentials(':def')).toBeNull();
    expect(api.parseOpsCredentials(null)).toBeNull();
  });

  it('normalizes an exchange document (English title/abstract, original-format parties, CPC, date)', () => {
    expect(api.normalizeOpsDocument(opsDoc)).toEqual({
      number: 'US2024123456A1',
      title: 'Cooling device for tinnitus',
      abstract: 'A wearable device cools the cochlea.',
      applicants: ['RestorEar Devices, LLC'],
      inventors: ['King, Curtis'],
      publication_date: '2024-04-18',
      cpc: ['A61F 7/00'],
      url: 'https://patents.google.com/patent/US2024123456A1',
      source: 'EPO OPS (DOCDB)',
    });
  });

  it('authenticates once, caches the token, and searches with the bearer token', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ access_token: 'tok', expires_in: '1199' }))
      .mockResolvedValueOnce(json({
        'ops:world-patent-data': { 'ops:biblio-search': {
          '@total-result-count': '1',
          'ops:search-result': { 'exchange-documents': { 'exchange-document': opsDoc } },
        } },
      }))
      .mockResolvedValueOnce(json({}, 404));
    const creds = { key: 'k', secret: 's' };
    const out = await api.opsPatentSearch({ query: 'tinnitus cooling' }, { credentials: creds, maxResults: 5 });
    expect(out.total).toBe(1);
    expect(out.results[0].number).toBe('US2024123456A1');
    const [authUrl, authInit] = fetchMock.mock.calls[0];
    expect(authUrl).toBe('https://ops.epo.org/3.2/auth/accesstoken');
    expect(authInit.headers.Authorization).toBe(`Basic ${Buffer.from('k:s').toString('base64')}`);
    const [searchUrl, searchInit] = fetchMock.mock.calls[1];
    expect(searchUrl).toContain('/rest-services/published-data/search/biblio?');
    expect(new URL(searchUrl).searchParams.get('Range')).toBe('1-5');
    expect(searchInit.headers.Authorization).toBe('Bearer tok');
    // Second search reuses the token; OPS "not found" is an empty result.
    const empty = await api.opsPatentSearch({ query: 'nothing' }, { credentials: creds });
    expect(empty.results).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('names the org secret when authentication fails', async () => {
    fetchMock.mockResolvedValueOnce(json({}, 401));
    await expect(api.opsPatentSearch({ query: 'x' }, { credentials: { key: 'k', secret: 's' } }))
      .rejects.toThrow(/epo-ops-credentials/);
  });
});

describe('USPTO ODP', () => {
  it('searches titles with the API key header and normalizes the records', async () => {
    fetchMock.mockResolvedValueOnce(json({
      count: 1,
      patentFileWrapperDataBag: [{
        applicationNumberText: '17123456',
        applicationMetaData: {
          inventionTitle: 'Cooling device', patentNumber: '11999999', filingDate: '2021-02-01', grantDate: '2024-05-07',
          applicationStatusDescriptionText: 'Patented Case',
          applicantBag: [{ applicantNameText: 'RestorEar Devices, LLC' }],
          inventorBag: [{ inventorNameText: 'Curtis King' }],
          cpcClassificationBag: ['A61F7/00'],
        },
      }],
    }));
    const out = await api.odpPatentSearch({ query: 'cochlear cooling', publishedAfter: '2020-01-01' }, { apiKey: 'K', maxResults: 3 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.uspto.gov/api/v1/patent/applications/search');
    expect(init.headers['X-API-KEY']).toBe('K');
    const body = JSON.parse(init.body);
    expect(body.q).toBe('applicationMetaData.inventionTitle:(cochlear AND cooling)');
    expect(body.pagination).toEqual({ offset: 0, limit: 3 });
    expect(body.rangeFilters[0]).toMatchObject({ field: 'applicationMetaData.filingDate', valueFrom: '2020-01-01' });
    expect(out.results[0]).toMatchObject({
      number: 'US11999999', title: 'Cooling device', abstract: null, status: 'Patented Case',
      applicants: ['RestorEar Devices, LLC'], inventors: ['Curtis King'], cpc: ['A61F7/00'],
    });
  });

  it('names the org secret when the key is refused', async () => {
    fetchMock.mockResolvedValueOnce(json({ message: 'Unauthorized' }, 401));
    await expect(api.odpPatentSearch({ query: 'x' }, { apiKey: 'bad' })).rejects.toThrow(/uspto-odp-api-key/);
  });
});

describe('funding sources', () => {
  it('NIH RePORTER: SBIR/STTR activity codes, year range, normalized awards', async () => {
    fetchMock.mockResolvedValueOnce(json({
      meta: { total: 1 },
      results: [{
        appl_id: 11184989, project_title: 'Noninvasive therapeutic hypothermia for tinnitus',
        organization: { org_name: 'RESTOREAR DEVICES, LLC' }, agency_ic_admin: { abbreviation: 'NIDCD' },
        activity_code: 'R43', project_num: '1R43DC022211-01A1', fiscal_year: 2025, award_amount: 307962,
        contact_pi_name: 'KING, CURTIS SCOTT', abstract_text: 'Project Summary',
      }],
    }));
    const out = await api.nihReporterSearch({ query: 'tinnitus', program: 'sbir', yearFrom: 2024, yearTo: 2025 }, { maxResults: 5 });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.criteria.activity_codes).toEqual(['R43', 'R44', 'U43', 'U44']);
    expect(body.criteria.fiscal_years).toEqual([2024, 2025]);
    expect(body.limit).toBe(5);
    expect(out.results[0]).toEqual({
      title: 'Noninvasive therapeutic hypothermia for tinnitus', firm: 'RESTOREAR DEVICES, LLC', agency: 'NIH (NIDCD)',
      program: 'SBIR', phase: 'Phase I', award_id: '1R43DC022211-01A1', year: 2025, amount: 307962,
      pi: 'KING, CURTIS SCOTT', abstract: 'Project Summary',
      url: 'https://reporter.nih.gov/project-details/11184989', source: 'NIH RePORTER',
    });
  });

  it('NSF: one query per program, phase from the program name', async () => {
    const award = (id, prog) => ({
      id, title: `T${id}`, awardeeName: 'Firm', fundProgramName: prog, startDate: '06/01/2025',
      fundsObligatedAmt: '305000', pdPIName: 'A PI', abstractText: 'abs',
    });
    fetchMock
      .mockResolvedValueOnce(json({ response: { metadata: { totalCount: 1 }, award: [award('1', 'SBIR Phase II')] } }))
      .mockResolvedValueOnce(json({ response: { metadata: { totalCount: 1 }, award: award('2', 'STTR Phase I') } }));
    const out = await api.nsfAwardSearch({ query: 'hearing', yearFrom: 2025, yearTo: 2025 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const first = new URL(fetchMock.mock.calls[0][0]).searchParams;
    expect(first.get('fundProgramName')).toBe('SBIR');
    expect(first.get('startDateStart')).toBe('01/01/2025');
    expect(new URL(fetchMock.mock.calls[1][0]).searchParams.get('fundProgramName')).toBe('STTR');
    expect(out.total).toBe(2);
    expect(out.results.map((r) => [r.program, r.phase, r.year, r.amount])).toEqual([
      ['SBIR', 'Phase II', 2025, 305000], ['STTR', 'Phase I', 2025, 305000],
    ]);
    expect(out.results[0].url).toBe('https://www.nsf.gov/awardsearch/show-award/?AWD_ID=1');
  });

  it('SBIR.gov: probes once per interval and reports down', async () => {
    fetchMock.mockResolvedValue(json({ message: 'Forbidden' }, 403));
    expect(await api.sbirGovAvailable()).toBe(false);
    expect(await api.sbirGovAvailable()).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('SBIR.gov: filters locally so an ignored keyword cannot flood results', async () => {
    fetchMock.mockResolvedValueOnce(json([
      { award_title: 'Tinnitus cooling', abstract: '', award_year: '2024', program: 'SBIR', firm: 'A', agency: 'DOD', branch: 'Army', award_link: '/awards/1' },
      { award_title: 'Unrelated radar', abstract: '', award_year: '2024', program: 'SBIR', firm: 'B', agency: 'DOD' },
    ]));
    const out = await api.sbirGovSearch({ query: 'tinnitus', yearFrom: 2020, yearTo: 2025 });
    expect(out.results.map((r) => r.firm)).toEqual(['A']);
    expect(out.results[0]).toMatchObject({ agency: 'DOD / Army', url: 'https://www.sbir.gov/awards/1' });
  });

  it('turns timeouts and network errors into a named failure', async () => {
    fetchMock.mockRejectedValueOnce(Object.assign(new Error('aborted'), { name: 'TimeoutError' }));
    await expect(api.nihReporterSearch({ query: 'x' })).rejects.toThrow('nih-reporter request failed: timed out');
  });
});
