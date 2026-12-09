# Prior-art search for a provisional

*Kuhn knowledge card, based on the USPTO's Multi-Step U.S. Patent Search Strategy
(https://www.uspto.gov/7Steps) and Patent Public Search. A self-search orients the
drafting. It is not a patentability or freedom-to-operate opinion, which only a
practitioner can give.*

## Why search before drafting

- To **sharpen the Background**: state the real problem and the real limits of known
  approaches.
- To **differentiate**: describe the embodiments and alternatives that distinguish the
  invention from the closest art, and avoid spending pages on what is already known.
- To **set expectations**: if the core idea is already published, the user should know
  before paying a practitioner.

A provisional needs no prior-art citations, and an information disclosure statement
cannot be filed in one. The duty to disclose known material prior art arises in the
later, examined application.

## The USPTO strategy, adapted

1. **Brainstorm terms.** Purpose, structure, materials, use. Include synonyms and the
   words a competitor would use.
2. **Keyword search.** Use `patent_search` (EPO OPS or USPTO data, when the
   organization has configured a key) or USPTO Patent Public Search
   (https://ppubs.uspto.gov/pubwebapp/).
3. **Read the closest documents** and note their **CPC classifications**.
4. **Search by CPC class.** `patent_search` takes a `cpc` filter, such as `A61F7`.
   This finds art that uses different words.
5. **Follow citations backward and forward** from the closest documents.
6. **Search beyond US patents.** Foreign patents (Espacenet, or `patent_search` with
   `country: any`) and the non-patent literature (`pubmed_search`, `arxiv_search`).
   Product literature counts as prior art too.

USPTO Patent and Trademark Resource Centers (https://www.uspto.gov/ptrc) offer free
search training.

## Confidentiality while searching

- **Use generic technical terms and CPC classes.** Never paste the unpublished
  specification, claims or distinctive details into a search engine, an AI tool or a
  web form.
- Whether such a query could count as a public disclosure is unsettled law. Avoiding
  it is cheap.
- **Record the searches run:** query, date, source and closest hits. Put the record in
  the project (for example `research/prior-art.md`) for the practitioner.

## Recording results

For each relevant document, record:

- number and kind code (for example US 2024/0123456 A1)
- title and assignee
- publication date
- CPC classes
- one sentence on what it discloses
- one sentence on how the invention differs

Cite documents as references through `add_reference` with `entry_type: patent`.
