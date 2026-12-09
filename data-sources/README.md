# Data sources — the Kuhn source registry

A curated list of **reputable data sources** (databases, APIs, guidance portals,
and statutes/regulations) that Kuhn's agents should reach for first, tagged by
document type. [`catalog.json`](catalog.json) is the single source of truth.
The backend seeds `catalog_data_sources` from it at startup and on
`npm run db:seed` (`agent-backend/src/db/data-sources.js`). For each agent
task, the sources tagged with the project's document type, plus the `"*"`
entries, go into the system prompt of every agent that holds a lookup tool
(`web_search`, `search_org_knowledge`, `pubmed_search`, `arxiv_search`).

This is **prompt guidance, not an allowlist**. Web search and fetch can still
reach anything. The registry tells agents where authority lives.

## Entry schema

```jsonc
{
  "id": "nih-reporter",                  // stable slug; never reused
  "title": "NIH RePORTER",
  "publisher": "US National Institutes of Health",
  "url": "https://reporter.nih.gov/",     // https only; the human-facing landing page
  "kind": "database",                    // database | api | guidance-portal | statute-regulation
  "access": "public",                    // public | key-required | registration-required
  "license": "US government work",       // reuse terms, as verified by the curator
  "doc_types": ["grant"],                // doc-types/catalog.json slugs, or ["*"] for every type
  "tool": "funding_search",              // optional: the Kuhn tool that queries it
  "tags": ["funding", "awards"],
  "notes": "One line on what to use it for"   // shown to agents; keep it short
}
```

Order matters. Agents see the type-specific sources first, then the `"*"`
ones, each group in manifest order. The prompt is capped at
`DATA_SOURCES_PROMPT_MAX` entries (default 30), so put the most authoritative
sources first.

## Curation rules

1. **Primary authorities only.** Admit the agency, standards body, registry
   or publisher of record. Leave out aggregators, blogs and vendor summaries.
2. **Verify before adding.** Open the URL (it must resolve today), confirm
   the publisher, and record the reuse terms in `license`. "Free to read" is
   not a redistribution license. Vendoring a document is a separate decision
   governed by `guidance-docs/README.md`.
3. **Keep `tool` truthful.** Name a tool only if it actually queries this
   source. `agent-backend/src/db/data-sources.test.js` checks that every
   `tool` is seeded and every `doc_types` slug exists in
   `doc-types/catalog.json`.
4. **Never delete; mark unavailable.** Removing an entry from the manifest
   sets its row `available = 0`. Ids are never reused.
5. **Re-verify on a schedule.** Agencies move pages. When a URL 404s, update
   it to the agency's current page in the same PR that notices it.

After editing: `cd agent-backend && npm test -- data-sources && npm run db:seed`.
