/**
 * funding_search: prior SBIR/STTR awards — who has been funded for what.
 *
 * Sources (agents/data-apis.js): NIH RePORTER and NSF Award Search (live,
 * keyless), plus SBIR.gov when its API answers (it was down for maintenance
 * as of 2026-12; probed at most every 30 minutes). One source failing does
 * not fail the search: its error is reported next to the other results.
 */

import { toolOk, toolError } from './envelope.js';
import { nihReporterSearch, nsfAwardSearch, sbirGovAvailable, sbirGovSearch } from '../data-apis.js';

const SOURCES = ['nih', 'nsf', 'sbir_gov'];

/** @param {import('./registry.js').ToolContext} _ctx */
export function createFundingTools(_ctx) {
  return [{
    name: 'funding_search',
    grants: ['funding_search'],
    readOnly: true,
    effect: 'external-read',
    description: [
      'Search prior SBIR/STTR awards (NIH RePORTER, NSF, and SBIR.gov when available): title, firm, agency,',
      'program, phase, year, amount, PI, abstract, link. Use it to map the funded landscape for a topic,',
      'find competitors and potential partners, check an idea is not already funded (duplication), and',
      'see what an agency has bought. Coverage gap: DoD, DOE, NASA, USDA and other agencies\' awards come',
      'only from SBIR.gov — when it is unavailable, say so rather than implying no such awards exist.',
    ].join(' '),
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Topic keywords (all must match)' },
        program: { type: 'string', enum: ['sbir', 'sttr', 'both'], default: 'both' },
        sources: {
          type: 'array', items: { type: 'string', enum: SOURCES },
          description: 'Default: all of nih, nsf, sbir_gov',
        },
        year_from: { type: 'integer', description: 'First fiscal/award year (default: five years ago)' },
        year_to: { type: 'integer', description: 'Last fiscal/award year (default: this year)' },
        max_results: { type: 'integer', minimum: 1, maximum: 25, default: 10, description: 'Per source' },
      },
      required: ['query'],
    },
    execute: async (_id, { query, program = 'both', sources, year_from, year_to, max_results = 10 }) => {
      if (typeof query !== 'string' || !query.trim()) return toolError('query is required');
      const wanted = Array.isArray(sources) && sources.length ? sources.filter((s) => SOURCES.includes(s)) : SOURCES;
      const args = { query: query.trim(), program, yearFrom: year_from ?? null, yearTo: year_to ?? null };
      const opts = { maxResults: Math.min(Math.max(1, max_results), 25) };
      const out = { query: args.query, program, sources: {} };
      // Sequential on purpose: these are shared public services with
      // politeness limits (NIH asks for ≤ 1 request/second).
      for (const s of wanted) {
        try {
          if (s === 'nih') out.sources.nih = await nihReporterSearch(args, opts);
          if (s === 'nsf') out.sources.nsf = await nsfAwardSearch(args, opts);
          if (s === 'sbir_gov') {
            out.sources.sbir_gov = (await sbirGovAvailable())
              ? await sbirGovSearch(args, opts)
              : { unavailable: 'SBIR.gov API is not answering (maintenance since 2025). Awards from DoD, DOE, NASA, USDA and other agencies are not covered by this search; check https://www.sbir.gov/awards by hand if they matter.' };
          }
        } catch (err) {
          out.sources[s] = { error: err.message };
        }
      }
      const anyOk = Object.values(out.sources).some((v) => Array.isArray(v?.results));
      if (!anyOk) return toolError(`Funding search failed: ${JSON.stringify(out.sources)}`);
      return toolOk(JSON.stringify(out, null, 2));
    },
  }];
}
