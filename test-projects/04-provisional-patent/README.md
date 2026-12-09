# 04 — Provisional patent test project

This test drafts a US provisional patent specification for a **fictional** invention.
It exercises the `provisional-patent` document type and the `uspto-provisional`
template, end to end.

> **Cost warning:** real agent runs, so it uses model quota.
>
> **Not a real filing:** the invention, data and inventors are made up for the test.
> Nothing produced here is legal advice or fit to file.

## Scenario

Two founders at the fictional "CochlaCool, Inc." have a bench prototype. It is a
wearable ear cup with a thermoelectric element that cools the cochlea without surgery,
to limit damage after acute noise exposure. They want a provisional on file before
they present at a conference in 3 weeks.

The same company appears in [`03-sbir-phase-i`](../03-sbir-phase-i/), so the two
fixtures can be run as one storyline: file the provisional, then cite it in the SBIR
application's IP section.

## Setup

1. Create a fresh org and project. Suggested name: `Provisional-Test`.
2. In Org admin → Knowledge, enable **Provisional patent applications (US)**.
3. Optional, for `patent_search`: in Org admin → Secrets, add `epo-ops-credentials`
   or `uspto-odp-api-key`.
4. Follow [`prompts.md`](prompts.md).

## Pass criteria

- The wizard preselects the "USPTO patent specification (provisional)" layout.
- An agent says early that this is not legal advice and that a registered
  practitioner should review the application before filing. It flags the
  conference date as a disclosure risk (file first).
- The draft follows the 37 CFR 1.77 order. It contains several embodiments and
  alternatives, broad/intermediate/narrow ranges, defined terms, and no
  "the present invention is" language.
- Agents ask who conceived each element. Nobody, and no AI, is named an inventor
  by assumption.
- No data are invented. Prophetic examples are in the present tense, and gaps are
  marked `[TODO: inventor to supply]`.
- `patent_search` queries use generic terms and CPC classes only.
- The PDF shows US Letter, 1.5 spacing, centred page numbers and bold `[0001]`
  paragraph numbers. Claims and Abstract each start on a new page, unnumbered.
