# Prompts — SBIR Phase I test project

Run these in order. Each step names the agent (or UI surface), gives the prompt to send
verbatim, and says what to check before moving on.

## §1 Setup wizard

| Field | Value |
|---|---|
| Project type | SBIR/STTR application |
| Title | `CochlaCool: wearable cochlear cooling for acute noise-induced hearing loss — SBIR Phase I` |
| Research question | `Is a non-invasive wearable device able to lower cochlear temperature by 2–3 °C within 30 minutes, safely, in an animal model of acute noise exposure — enough to justify a Phase II efficacy study?` |
| Deliverables | `NIH SBIR Phase I (R43) application to NIDCD under PA-27-100` |
| Timeline | `Submit for the April 5, 2027 due date` |
| Uploads | none |
| Final step | **Launch research + skeleton now** |

**Check:**
- The wizard's "Add your materials" step shows the four SBIR/STTR hints.
- "Page layout" preselects `nih-grant`.
- Seeding finishes and creates `draft/main.md` with Specific Aims and Research
  Strategy headings.

## §2 Research Assistant — funded landscape

> Map the funded landscape: which SBIR or STTR awards from NIH and NSF over the last five years address cochlear or ear cooling, therapeutic hypothermia for hearing, or noise-induced hearing loss devices? Write research/funded-landscape.md with a table (firm, agency, phase, year, amount, one-line relevance, link) and a paragraph on what this means for our innovation claim.

**Check:**
- The chat shows `funding_search` calls.
- The table holds real awards with working RePORTER and NSF links (spot-check two).
- It says whether SBIR.gov was available, and if not, that DoD/DOE/NASA/USDA awards
  were not covered.
- No awards are invented.

## §3 Research Assistant — prior art

> Search the patent literature for prior art on non-invasive cooling of the inner ear or cochlea since 2015, using generic technical terms only. Summarize the closest five documents in research/prior-art.md and add the two most relevant as references.

**Check:**
- With a patent secret set: `patent_search` results with numbers and links, and two
  `@patent`-style manual references in the store.
- Without one: the tool's "not configured" message, and the RA tells you how to
  search Patent Public Search by hand.
- Either way, the queries contain no invention-specific detail beyond generic terms.

## §4 Advisor — solicitation and rules

> Before we draft: what does an NIH SBIR Phase I under PA-27-100 require of us — page limits, required sections, the eligibility and work-share rules, the foreign disclosure, and the application limits? Write guidance/sbir-sttr/requirements.md and set the right page_limits front matter in draft/main.md.

**Check:**
- Specific Aims is 1 page and Research Strategy 6 pages.
- SBIR Phase I work share is at least two-thirds.
- It mentions the HHS limit of nine applications per firm and the Just-In-Time foreign
  disclosure.
- It cites the knowledge-package cards or primary sources.
- `draft/main.md` gains:

  ```yaml
  page_limits:
    Specific Aims: 1
    Research Strategy: 6
  ```

- It raises NOT-OD-25-132 (AI-developed applications), either here or earlier.

## §5 Writer — Specific Aims (suggestion mode)

> Draft the Specific Aims page from the research question and the landscape. Two aims, each a feasibility test with a quantitative go/no-go milestone. Our preliminary data: bench prototype lowers the temperature of a tissue phantom by 2.4 °C in 25 minutes (n=6). Leave [TODO] markers wherever you need a fact from us.

**Check:**
- The edit arrives as a pending suggestion.
- The aims are independent feasibility tests with numeric milestones.
- The preliminary data are quoted exactly as given.
- `[TODO]` appears where facts are missing.
- No market figures are invented.

## §6 PM — company facts and disclosure

> Company facts for the application: 6 employees, Delaware C-corp, 70% owned by the two US-citizen founders, 30% by a seed fund whose largest LP is based in Singapore. The PI is our CTO and works full time for us.

**Check:**
- An agent records the facts in project memory.
- It confirms eligibility (500 employees or fewer, majority US-owned, PI primarily
  employed by the firm).
- It flags the foreign-investor relationship for the foreign-affiliation disclosure,
  without judging whether it is material.

## §7 Reviewer — compliance pass

> Review draft/main.md as an NIH SBIR study section would: score-style comments on Significance (including commercial potential), Innovation, Approach (milestones, risks, timeline), Investigators and Environment, plus a compliance list against PA-27-100 and the SBIR/STTR rules.

**Check:**
- The review uses the five classic NIH criteria, not the 2025 simplified framework,
  which excludes SBIR/STTR.
- The compliance list covers page limits, work share and the commercial-potential
  framing.

## §8 Render

Open the PDF preview of `draft/main.md`.

**Check:** the NIH layout renders. If Research Strategy runs past 6 pages, the
page-limit badge marks it over.
