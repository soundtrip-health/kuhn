/**
 * patent_search: prior-art search over published patents and applications.
 *
 * Backends (agents/data-apis.js), chosen by which org secrets are set:
 *   1. EPO OPS — `epo-ops-credentials` ("consumer_key:consumer_secret").
 *      Title + abstract search across DOCDB, US included. Preferred.
 *   2. USPTO Open Data Portal — `uspto-odp-api-key`. Title search over US
 *      application metadata only (no abstracts).
 * Credentials resolve server-side; the model never sees them. With neither
 * secret the tool says how to configure one and how to search by hand.
 *
 * Confidentiality: query text leaves Kuhn. The description tells the model
 * to search with abstracted technical terms, never the unpublished invention
 * disclosure itself.
 */

import { toolOk, toolError } from './envelope.js';
import { getSecretValueForProject } from '../../db/org-secrets.js';
import { opsPatentSearch, odpPatentSearch, parseOpsCredentials } from '../data-apis.js';

const DATE_RE = /^\d{4}(-\d{2}(-\d{2})?)?$/;
const normDate = (d, end) => {
  if (!d) return null;
  if (!DATE_RE.test(d)) throw new Error(`dates must be YYYY, YYYY-MM or YYYY-MM-DD (got ${JSON.stringify(d)})`);
  if (d.length === 4) return end ? `${d}-12-31` : `${d}-01-01`;
  if (d.length === 7) return end ? `${d}-28` : `${d}-01`;
  return d;
};

/** @param {import('./registry.js').ToolContext} ctx */
export function createPatentTools(ctx) {
  const { projectId } = ctx;
  return [{
    name: 'patent_search',
    grants: ['patent_search'],
    readOnly: true,
    effect: 'external-read',
    description: [
      'Search published patents and patent applications (prior art). Returns number, title, abstract,',
      'applicants, inventors, publication date, CPC classes and a link. Use it to map the prior art around',
      'an invention or a product, find competitors\' IP, and cite patents (add_reference with entry_type',
      '"patent"). CONFIDENTIALITY: queries leave Kuhn — search with generic technical terms and CPC',
      'classes, never paste unpublished invention details. Results are leads for a registered patent',
      'practitioner, not a freedom-to-operate or patentability opinion.',
    ].join(' '),
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Technical keywords; all must appear in the title or abstract' },
        country: { type: 'string', default: 'US', description: 'Publication authority code (US, EP, WO, …) or "any"' },
        cpc: { type: 'string', description: 'Optional CPC class or group, e.g. A61F7 or A61F7/00' },
        applicant: { type: 'string', description: 'Optional applicant / assignee name' },
        published_after: { type: 'string', description: 'Optional YYYY, YYYY-MM or YYYY-MM-DD' },
        published_before: { type: 'string', description: 'Optional YYYY, YYYY-MM or YYYY-MM-DD' },
        max_results: { type: 'integer', minimum: 1, maximum: 50, default: 10 },
      },
      required: ['query'],
    },
    execute: async (_id, { query, country = 'US', cpc, applicant, published_after, published_before, max_results = 10 }) => {
      try {
        if (typeof query !== 'string' || !query.trim()) return toolError('query is required');
        const args = {
          query: query.trim(), country, cpc: cpc || null, applicant: applicant || null,
          publishedAfter: normDate(published_after, false), publishedBefore: normDate(published_before, true),
        };
        const ops = parseOpsCredentials(getSecretValueForProject(projectId, 'epo-ops-credentials'));
        if (ops) {
          const out = await opsPatentSearch(args, { credentials: ops, maxResults: max_results });
          return toolOk(JSON.stringify({ backend: 'EPO OPS', ...out }, null, 2));
        }
        const odpKey = getSecretValueForProject(projectId, 'uspto-odp-api-key');
        if (odpKey) {
          if (country && !['US', 'ANY'].includes(String(country).toUpperCase())) {
            return toolError('Only the USPTO backend is configured, and it covers US filings only. Ask an org owner to add an EPO OPS secret for other authorities.');
          }
          const out = await odpPatentSearch(args, { apiKey: odpKey, maxResults: max_results });
          return toolOk(JSON.stringify({
            backend: 'USPTO Open Data Portal',
            note: 'Title-only search over US application metadata; abstracts are not available from this backend. CPC filtering is not applied.',
            ...out,
          }, null, 2));
        }
        return toolError([
          'Patent search is not configured for this organization.',
          'An org owner can add, in Org admin → Secrets, either "epo-ops-credentials" (EPO Open Patent Services, free registration; value "consumer_key:consumer_secret")',
          'or "uspto-odp-api-key" (USPTO Open Data Portal; needs an ID.me-verified USPTO.gov account).',
          'Meanwhile, search by hand with generic terms at https://ppubs.uspto.gov/pubwebapp/ (USPTO Patent Public Search)',
          'or https://worldwide.espacenet.com/ and tell the user which searches you ran.',
        ].join(' '));
      } catch (err) {
        return toolError(`Patent search failed: ${err.message}`);
      }
    },
  }];
}
