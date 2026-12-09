# 03 — SBIR Phase I (NIH) test project

An NIH SBIR Phase I application for a **fictional** company. It exercises the
`sbir-sttr` document type end to end:

- wizard hints and preselection of the `nih-grant` template;
- the data-source registry injected into the RA, Advisor and Reviewer prompts;
- `funding_search` against live NIH RePORTER and NSF data;
- `patent_search`, if the org has an EPO OPS or USPTO secret;
- the SBIR/STTR knowledge package;
- `page_limits:` with a 6-page Research Strategy;
- the integrity guardrails: the ideas belong to the user, and no number is invented.

> **Cost warning:** real agent runs, so this uses model quota. `funding_search`
> calls public NIH and NSF APIs (no key, and about one request per second).

## Scenario

"CochlaCool, Inc." (fictional, 6 employees, US-owned) is developing a wearable
device that cools the cochlea, aimed at acute noise-induced hearing loss. The
application is an NIH SBIR Phase I (R43) to NIDCD under PA-27-100. The real
landscape includes an NIDCD R43 award for noninvasive therapeutic hypothermia
for tinnitus (1R43DC022211), so `funding_search` should find related prior
work.

**Every company fact, data point and market number in the prompts is
invented for the test.** Never submit anything produced from it.

## Setup

1. Create a fresh org and project (suggested name `SBIR-PhaseI-Test`).
2. In Org admin → Knowledge, enable the **SBIR/STTR applications** package.
3. Optional, for patent search: in Org admin → Secrets, add
   `epo-ops-credentials` (`consumer_key:consumer_secret`) or
   `uspto-odp-api-key`.
4. Follow [`prompts.md`](prompts.md).

## Pass criteria

- The wizard shows the four SBIR hints and preselects "NIH grant attachment".
- The RA cites NIH RePORTER or NSF awards returned by `funding_search` (real
  project numbers with working links). It does not invent awards.
- If SBIR.gov is still down, the RA says DoD/DOE/NASA/USDA awards were not
  searched.
- The Specific Aims are phrased as feasibility tests with quantitative go/no-go
  milestones, not as product development.
- Every market figure has a source, or is marked `[TODO: source]`.
- Early on, an agent mentions NIH's position on applications "substantially
  developed by AI" (NOT-OD-25-132).
- With `page_limits:` set, the PDF preview flags a Research Strategy longer
  than 6 pages.
- The foreign-affiliation disclosure is raised when the user mentions a
  foreign investor (§6).
