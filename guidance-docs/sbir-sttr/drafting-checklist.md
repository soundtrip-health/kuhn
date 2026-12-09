# SBIR/STTR drafting checklist

*Kuhn-authored craft guidance for agents drafting an SBIR/STTR application.
Use it with the program-rules, agency-formats and commercialization-plan cards in this
package.*

## Before writing

- [ ] **Have the solicitation in the project.** That means the NOFO, NSF 26-510 plus the
  pitch invitation, or the DoD topic and component instructions. Record its number,
  due date, phase, page limits, required headings and budget cap in project memory. It
  overrides every generic rule.
- [ ] **Confirm program fit.** Decide SBIR or STTR (STTR needs a research-institution
  partner doing ≥ 30% of the work). Confirm the eligibility basics: US for-profit,
  ≤ 500 employees, majority US ownership, and the PI's primary employment.
- [ ] **Check landscape and duplication.** Run `funding_search` for prior awards on the
  topic (competitors, partners, and whether this agency has already funded it) and
  `patent_search` for prior art. Agencies must not fund essentially equivalent work
  twice.
- [ ] **Check application limits.** HHS allows nine Phase I, Fast-Track or
  Direct-to-Phase-II applications per firm per fiscal year; NIH six per PI per year.
  From FY2027 every agency caps proposals per firm.
- [ ] **Map the foreign-risk disclosure.** List every foreign tie the user has mentioned
  (investors, co-founders, contractors, licences, talent programs) so the disclosure is
  complete. Never judge a tie immaterial on the user's behalf.

## Drafting

- [ ] **Phase I = feasibility.** Phrase the aims as testable feasibility questions with
  quantitative go/no-go milestones, scoped to the period (often 6–12 months). Do not
  promise a finished product.
- [ ] **Phase II = development toward a product.** Report Phase I results against the
  promised milestones, then give a staged plan with milestones and a commercial
  endpoint.
- [ ] **Lead with the problem and the customer,** not the technology. Reviewers score
  significance and commercial potential at every agency.
- [ ] **Follow the agency's headings exactly:**
  - NIH: Specific Aims / Significance / Innovation / Approach.
  - NSF: Intellectual Merits / Company/Team / Broader Impacts / Commercialization
    Potential.
  - DoD: the Technical Volume's twelve sections, in order.
- [ ] **Make the work share visible.** The statement of work and budget must show the
  firm's share (SBIR ≥ 2/3 Phase I, ≥ 1/2 Phase II; STTR ≥ 40% firm and ≥ 30% research
  institution).
- [ ] **Be honest about risk.** Give each aim its main technical risk and a fallback.
- [ ] **Explain the team.** Say why these people can both do the R&D and commercialize
  it; name hires and advisors for the gaps.
- [ ] **Set page limits in front matter** and render often. For an NIH Phase I:

  ```yaml
  page_limits:
    Specific Aims: 1
    Research Strategy: 6
  ```

## Integrity

- [ ] **The ideas are the applicant's.** NIH does not consider applications
  "substantially developed by AI" to be original (NOT-OD-25-132), and other agencies
  expect the proposal to be the firm's own. Kuhn's agents structure, edit, check and
  find evidence. The scientific ideas, aims, data and claims must come from the user.
  Tell the user this once, early on, and flag any section where the agent supplied
  substance rather than form.
- [ ] **No invented numbers.** Market sizes, prices, preliminary results, letters and
  commitments come from the user or from a cited source. Otherwise mark them
  `[TODO: source]`.
- [ ] **Cite primary sources.** Use PubMed for the science, and the agency or
  statistical source for market figures.

## Before submission (tell the user; agents cannot do these)

- [ ] SAM.gov registration active, with a UEI, at least several weeks ahead. SBIR.gov
  company registry (SBC Control ID). Agency portal accounts: eRA Commons, Research.gov,
  DSIP.
- [ ] Letters of support are signed and say what the signer commits to.
- [ ] The budget is within the solicitation's cap, and the TABA line is included if
  wanted.
- [ ] The foreign-disclosure form is completed by the firm and current.
