// Opt-in live check of the external data APIs behind patent_search and
// funding_search (agents/data-apis.js). Not part of `npm test`: it calls real
// public services. Keyless sources always run; patent backends run only when
// their credentials are in the environment:
//
//   EPO_OPS_CREDENTIALS=key:secret USPTO_ODP_API_KEY=... npm run smoke:data-apis
//
// Exits non-zero if a configured source fails or returns an unexpected shape.

import {
  nihReporterSearch, nsfAwardSearch, sbirGovAvailable,
  opsPatentSearch, odpPatentSearch, parseOpsCredentials,
} from '../src/agents/data-apis.js';

const pause = () => new Promise((r) => setTimeout(r, 1100)); // NIH asks ≤ 1 req/s
let failures = 0;
const check = async (label, fn, expectAbstract = true) => {
  try {
    const out = await fn();
    const first = out.results[0];
    const ok = out.results.length > 0 && first.title && (!expectAbstract || first.abstract);
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: ${out.results.length} results (total ${out.total})${first ? ` — ${first.title}` : ''}`);
    if (!ok) failures++;
  } catch (err) {
    console.log(`FAIL ${label}: ${err.message}`);
    failures++;
  }
};

await check('NIH RePORTER (SBIR/STTR)', () => nihReporterSearch({ query: 'tinnitus', yearFrom: 2022 }, { maxResults: 3 }));
await pause();
await check('NSF Award Search (SBIR/STTR)', () => nsfAwardSearch({ query: 'hearing', yearFrom: 2022 }, { maxResults: 3 }));
console.log(`info SBIR.gov API answering: ${await sbirGovAvailable()}`);

const ops = parseOpsCredentials(process.env.EPO_OPS_CREDENTIALS);
if (ops) {
  await check('EPO OPS (US, title+abstract)', () => opsPatentSearch({ query: 'cochlear cooling', country: 'US' }, { credentials: ops, maxResults: 3 }));
} else console.log('skip EPO OPS (set EPO_OPS_CREDENTIALS=key:secret)');
if (process.env.USPTO_ODP_API_KEY) {
  await check('USPTO ODP (title)', () => odpPatentSearch({ query: 'hearing aid' }, { apiKey: process.env.USPTO_ODP_API_KEY, maxResults: 3 }), false);
} else console.log('skip USPTO ODP (set USPTO_ODP_API_KEY)');

process.exit(failures ? 1 : 0);
