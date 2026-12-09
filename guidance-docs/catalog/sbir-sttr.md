<!-- Curation input (not app-consumed): 2026-12 research pass for the sbir-sttr package and doc type. Items graduate into guidance-docs/catalog.json / data-sources/catalog.json after curator verification. -->

# SBIR/STTR application: sources and verified facts

Research date: 2026-12-09. Facts were checked in one of two ways:
- **Read directly (raw text extracted and grepped):** the statute, the Policy Directive PDF, the NIH SBIR FORMS-I PDF, the DoW 2026 CSO PDF, the SBA benchmark notice, PA-27-100, the NIH page-limits table, and the seedfund.nsf.gov pages.
- **Read through a summarizing fetch tool:** everything else.

Anything not confirmed is marked **UNVERIFIED** or **SECONDARY**.

How URLs were checked: each URL was fetched with WebFetch, curl, or both.
- sbir.gov and the dodsbirsttr.mil download API return 403 to plain curl (bot blocking) but resolved through WebFetch.
- The 200 responses curl got from ecfr.gov and federalregister.gov may be bot-check pages.
- congress.gov and defensesbirsttr.mil did **not** resolve with either tool. They are listed only as "could not verify".

---

## Part (a): Source list

### Statute and program authorization

**Small Business Innovation and Economic Security Act (S. 3971), Public Law 119-83**  
Authority: US Congress (enrolled public law, GPO govinfo)  
URL: https://www.govinfo.gov/content/pkg/PLAW-119publ83/html/PLAW-119publ83.htm  
Format: HTML (PDF also on govinfo)  
Access: public domain US gov work (17 USC 105)  
Overview: The 2026 reauthorization, approved April 13, 2026. It extends SBIR/STTR to Sept 30, 2031, adds security-risk denial rules, sets agency proposal limits from FY2027, creates the $30M Phase II "strategic breakthrough" awards, changes TABA, and extends the pilots (Phase 0, Direct-to-Phase II, CRP).

**S. 3971 bill page (congress.gov)**  
Authority: Library of Congress  
URL: https://www.congress.gov/bill/119th-congress/senate-bill/3971  
Format: HTML  
Access: public domain US gov work  
Overview: The bill history and actions page. **Could not verify:** it returned 403 to both WebFetch and curl. Use govinfo (above) as the canonical text.

**CRS Insight IN12705, "Small Business Research Programs Reauthorized After Six-Month Lapse"**  
Authority: Congressional Research Service (mirror hosted by EveryCRSReport.com, a non-government site)  
URL: https://www.everycrsreport.com/reports/IN12705.html  
Format: HTML  
Access: the CRS text is a US gov work (public domain). The mirror site is third-party; cite CRS as the author.  
Overview: A neutral summary of P.L. 119-83: the lapse, the new sunset, the security-risk provisions, proposal caps and strategic breakthrough awards. It notes that agencies still operate under the 2023 SBA Policy Directive.

**SBA news release 26-43, "Administrator Loeffler Applauds SBIR-STTR Reauthorization"**  
Authority: US Small Business Administration  
URL: https://www.sba.gov/sba-newsroom/2026/04/13/administrator-loeffler-applauds-sbir-sttr-reauthorization/  
Format: HTML  
Access: public domain US gov work  
Overview: SBA's announcement that S. 3971 was signed on April 13, 2026 and reauthorizes the programs through Sept 30, 2031.

### SBA Policy Directive and regulations

**SBA SBIR/STTR Policy Directive (effective May 3, 2023)**  
Authority: US Small Business Administration  
URL: https://www.sbir.gov/sites/default/files/SBA%20SBIR_STTR_POLICY_DIRECTIVE_May2023.pdf  
Format: PDF (about 120 pp.)  
Access: public domain US gov work  
Overview: The single controlling policy document for both programs. It covers phase definitions, eligibility, performance-of-work minimums, PI employment, award-size guidelines, the 20-year data-rights protection period, and the foreign-disclosure template (appendix). It is the latest version found; no 2026 amendment was located, although P.L. 119-83 requires one.

**SBIR.gov Policy Directives page**  
Authority: SBA  
URL: https://www.sbir.gov/about/policies  
Format: HTML (renders the full directive inline)  
Access: public domain US gov work  
Overview: The landing page for the directive. It lists "Effective Date: May 3, 2023" and the archived amendment notice (88 FR 19704, Apr 3, 2023).

**Federal Register, SBIR/STTR Policy Directive amendment (88 FR 19704, Apr 3, 2023)**  
Authority: SBA / Office of the Federal Register  
URL: https://www.govinfo.gov/content/pkg/FR-2023-04-03/html/2023-06870.htm  
Format: HTML  
Access: public domain US gov work  
Overview: The amendment that added the foreign-affiliation disclosure template required by the 2022 Extension Act. It took effect May 3, 2023.

**Federal Register 2026-17987, "Updated Minimum Performance Standards for Commercialization..."**  
Authority: SBA / Office of the Federal Register  
URL: https://www.federalregister.gov/d/2026-17987  
Format: HTML/PDF  
Access: public domain US gov work  
Overview: A notice and request for comment, published Sept 2, 2026, on a new non-SBIR revenue benchmark for firms with many Phase II awards. The text was read from the public-inspection PDF (https://public-inspection.federalregister.gov/2026-17987.pdf). Details are in Part (b).

**13 CFR 121.702, SBIR/STTR size and eligibility standards**  
Authority: SBA regulation (Code of Federal Regulations)  
URL: https://www.ecfr.gov/current/title-13/section-121.702  
Format: HTML  
Access: public domain US gov work. The text was actually read on the Cornell LII mirror (https://www.law.cornell.edu/cfr/text/13/121.702), which is non-government.  
Overview: Ownership rules (more than 50% owned and controlled by US citizens or permanent residents, or by eligible entities; the VC/hedge-fund/PE alternative for SBIR only at agencies that elect it) and the 500-employee size limit including affiliates.

**13 CFR 121.105, definition of "business concern"**  
Authority: SBA regulation  
URL: https://www.ecfr.gov/current/title-13/section-121.105  
Format: HTML  
Access: public domain US gov work. The text was read on the LII mirror: https://www.law.cornell.edu/cfr/text/13/121.105  
Overview: The source of the "organized for profit", "place of business located in the United States" and "operates primarily within the United States" requirements.

**SBIR.gov "About" page (current award-size guideline amounts)**  
Authority: SBA  
URL: https://www.sbir.gov/about  
Format: HTML  
Access: public domain US gov work  
Overview: Publishes the inflation-adjusted Phase I and Phase II amounts agencies may award without an SBA waiver (as of Oct 16, 2026).

### Foreign-risk disclosure and due diligence

**SBA "Required Disclosures of Foreign Affiliations or Relationships to Foreign Countries"**  
Authority: SBA  
URL: https://www.sbir.gov/foreign_disclosures  
Format: HTML  
Access: public domain US gov work  
Overview: Explains the disclosure required by the SBIR and STTR Extension Act of 2022 (P.L. 117-183, Sept 30, 2022) and lists the countries of concern: PRC, DPRK, Russia, Iran. No others have been designated.

**NIH/HHS SBIR/STTR Foreign Disclosure Form**  
Authority: NIH (implementing the SBA template)  
URL: https://grants.nih.gov/grants/funding/SBIR-STTR-Foreign-Disclosure-Form.pdf  
Format: PDF (a DOCX version is at the same path with a .docx extension)  
Access: public domain US gov work  
Overview: The fillable form HHS applicants submit at Just-In-Time.

**NIH SEED, "Foreign Disclosure and Risk Management"**  
Authority: NIH Office of Extramural Research, SEED office  
URL: https://seed.nih.gov/foreignrisk  
Format: HTML  
Access: public domain US gov work  
Overview: Plain-language description of the HHS due-diligence review (cybersecurity, patents, talent programs, foreign ownership and ties) and of the 2026 changes.

**NIH notice NOT-OD-26-074, "Policy Changes to SBIR and STTR Foreign Disclosure and Risk Management"**  
Authority: NIH  
URL: https://grants.nih.gov/grants/guide/notice-files/NOT-OD-26-074.html  
Format: HTML  
Access: public domain US gov work  
Overview: Released Apr 20, 2026. Implements the P.L. 119-83 security-risk rules: the eight restricted-party lists, mandatory denial categories, post-award disclosure updates, and repayment.

**NIH notice NOT-OD-27-017, "Updates to SBIR and STTR Foreign Risk Notification and Mitigation Process"**  
Authority: NIH  
URL: https://grants.nih.gov/grants/guide/notice-files/NOT-OD-27-017.html  
Format: HTML  
Access: public domain US gov work  
Overview: Released Nov 23, 2026. Applies to risk assessments made on or after Oct 1, 2026. HHS may name the risky individual or entity, and the applicant may be allowed to remove or replace them without reapplying if no new peer review is needed.

### NIH / HHS

**SF424 (R&R) SBIR/STTR Application Guide, FORMS-I ("SBIR/STTR Instructions for NIH and Other PHS Agencies")**  
Authority: NIH Office of Extramural Research  
URL: https://grants.nih.gov/grants/how-to-apply-application-guide/forms-i/sbir-sttr-forms-i.pdf  
Format: PDF (about 250 pp.); HTML version under /how-to-apply-application-guide/forms-i/  
Access: public domain US gov work  
Overview: Section-by-section instructions. The latest release notes are dated December 2025 and add the Biographical Sketch Common Form and Current and Pending (Other) Support Common Form. Includes the B.440 SBIR/STTR Information Form, which carries the Commercialization Plan instructions.

**NIH Table of Page Limits**  
Authority: NIH  
URL: https://grants.nih.gov/grants/forms_page_limits.htm  
Format: HTML  
Access: public domain US gov work  
Overview: The authoritative page limits by activity code, last updated Sept 30, 2026. NOFO instructions override it.

**G.400 PHS 398 Research Plan Form (FORMS-I)**  
Authority: NIH  
URL: https://grants.nih.gov/grants/how-to-apply-application-guide/forms-i/general/g.400-phs-398-research-plan-form.htm  
Format: HTML  
Access: public domain US gov work  
Overview: Research Strategy instructions, including the SBIR/STTR additions: commercial potential under Significance, a timetable, measurable milestones, the Phase II progress report, and preliminary data expectations.

**PA-27-100, NIH/CDC/FDA Parent SBIR (R43/R44) Clinical Trial Optional**  
Authority: NIH / CDC / FDA  
URL: https://files.simpler.grants.gov/opportunities/d1ba49e5-3684-4420-849a-ab2330ec493e/attachments/743ad4bd-fc28-450e-9249-1008f37490af/PA-27-100-Revised-Full-Announcement.html  
Format: HTML (Grants.gov attachment)  
Access: public domain US gov work  
Overview: The current omnibus NIH/CDC/FDA SBIR NOFO (posted May 28, 2026), with per-IC budgets, Section V review criteria and the JIT disclosure requirement. Companion NOFOs are PA-27-101 (Phase IIB Strategic Breakthrough) and PA-27-102 (Parent STTR). The grants.nih.gov Guide URL for it was not found.

**NIH notice NOT-OD-26-090, HHS annual SBIR/STTR application limit**  
Authority: NIH/HHS  
URL: https://grants.nih.gov/grants/guide/notice-files/NOT-OD-26-090.html  
Format: HTML  
Access: public domain US gov work  
Overview: Released July 10, 2026; rescinds NOT-OD-26-073. Sets a limit of nine new or resubmission Phase I, Fast-Track and Direct-to-Phase II applications or proposals per small business concern per fiscal year across HHS, for due dates on or after Apr 13, 2026.

**NIH notice NOT-OD-26-075, SBIR/STTR Technical and Business Assistance (TABA)**  
Authority: NIH  
URL: https://grants.nih.gov/grants/guide/notice-files/NOT-OD-26-075.html  
Format: HTML  
Access: public domain US gov work  
Overview: TABA allows up to $6,500 per Phase I project and up to $50,000 per Phase II project, for awards on or after Apr 13, 2026.

**NIH notice NOT-OD-25-132, AI use and application limits**  
Authority: NIH  
URL: https://grants.nih.gov/grants/guide/notice-files/NOT-OD-25-132.html  
Format: HTML  
Access: public domain US gov work  
Overview: Released Jul 17, 2025, effective from the Sept 25, 2025 receipt date. NIH does not consider applications "substantially developed by AI" to be original, and limits each PD/PI to six applications per calendar year (exemptions: T activity codes and R13).

**NIH notice NOT-OD-24-010, Simplified Review Framework for Research Project Grants**  
Authority: NIH  
URL: https://grants.nih.gov/grants/guide/notice-files/NOT-OD-24-010.html  
Format: HTML  
Access: public domain US gov work  
Overview: Defines the three-factor framework for due dates on or after Jan 25, 2025. The covered activity codes do **not** include R41/R42/R43/R44/U43/U44.

**NIH SEED office: Resource Center and "Prepare Your Application"**  
Authority: NIH OER, Small business Education and Entrepreneurial Development (SEED)  
URL: https://seed.nih.gov/resource-center  
Format: HTML  
Access: public domain US gov work (individual items may include third-party material; check each)  
Overview: Tutorials, templates, white papers and videos on SBIR/STTR applications and product development, plus links to regulatory, business and reimbursement consultation and TABA. A companion page, "Prepare Your Application", is at https://seed.nih.gov/small-business-funding/how-to-apply/applying/prepare-your-application

**NIH SEED, "Creating a Target Product Profile for New Drug Products"**  
Authority: NIH SEED  
URL: https://seed.nih.gov/sites/default/files/2023-12/Creating-Target-Profile-for-New-Drug-Products.pdf  
Format: PDF  
Access: probably public domain US gov work, but not confirmed. There is no copyright notice; the PDF metadata names an individual creator, so it may be contractor-authored. It disclaims representing HHS advice or guidance.  
Overview: Explains the Target Product Profile as an FDA-originated planning tool. Companion SEED files include the TPP Questionnaire (https://seed.nih.gov/sites/default/files/2023-12/Target-Product-Profile-Questionnaire.pdf) and example TPPs for small molecules, biologics, and cell and gene therapy.

### NSF (America's Seed Fund)

**NSF 26-510, SBIR/STTR Phase I, Phase II, Fast-Track Programs: "Developing Deep Technologies that Advance U.S. Competitiveness and Security"**  
Authority: National Science Foundation  
URL: https://www.nsf.gov/funding/opportunities/small-business-innovation-research-small-business-technology/nsf26-510/solicitation  
Format: HTML  
Access: public domain US gov work  
Overview: The consolidated solicitation posted May 22, 2026. It replaces NSF 24-579 (Phase I), 24-580 (Phase II) and 24-582 (Fast-Track). It sets award amounts, deadlines, the Project Pitch prerequisite and the three review criteria. Companion pilot solicitation: NSF 26-511 (scientific instrumentation).

**NSF Seed Fund: Project Pitch information**  
Authority: NSF  
URL: https://seedfund.nsf.gov/apply/project-pitch-information/  
Format: HTML  
Access: public domain US gov work  
Overview: The four Project Pitch sections with character limits, and the submission limits.

**NSF Seed Fund: Preparation and Submission, Project Description, and Supplementary Documents**  
Authority: NSF  
URL: https://seedfund.nsf.gov/solicitation-proposal/  
Format: HTML  
Access: public domain US gov work  
Overview: Overall proposal contents, the Project Summary rules, and Project Description length limits. Sub-pages: https://seedfund.nsf.gov/solicitation-project-description/ (headings) and https://seedfund.nsf.gov/solicitation-documents/ (Phase II Commercialization Plan, letters of support).

**NSF Seed Fund: Merit review**  
Authority: NSF  
URL: https://seedfund.nsf.gov/solicitation-merit-review/  
Format: HTML  
Access: public domain US gov work  
Overview: Defines Intellectual Merit, Broader Impacts and the SBIR-specific Commercial Potential questions.

**NSF Seed Fund: Critical information (change log)**  
Authority: NSF  
URL: https://seedfund.nsf.gov/critical-information/  
Format: HTML  
Access: public domain US gov work  
Overview: Dated program changes. Since Nov 30, 2026, a Project Pitch requires the company UEI and certification that the submitter is a company officer.

### DoD / Department of War

**DoW 2026 SBIR Commercial Solutions Opening (CSO), program-wide instructions (Release 1)**  
Authority: Department of War (DoD) SBIR/STTR Program Office, via DSIP  
URL: https://www.dodsbirsttr.mil/submissions/api/public/download/solicitationDocuments?solicitation=DOD_SBIR_2026_P1_CBX&release=1&documentType=RELEASE_INSTRUCTIONS  
Format: PDF (download API; blocks plain curl, but it was retrieved and read through WebFetch)  
Access: public domain US gov work  
Overview: FY2026 program-wide instructions with monthly releases. They define the seven proposal volumes, Technical Volume content, evaluation criteria, and the component-specific instructions (Army, Navy and others). The STTR counterpart is DOD_STTR_2026_P1_CTZ.

**DSIP, DoW SBIR/STTR Innovation Portal**  
Authority: DoW  
URL: https://www.dodsbirsttr.mil/submissions/login  
Format: web portal  
Access: public domain US gov work (portal content)  
Overview: The only submission portal for DoD/DoW SBIR/STTR. Topics, Q&A, solicitation documents, and the Company Commercialization Report (Volume 4). It returns 403 to scripted fetches; the page title "DSIP (DoW SBIR/STTR Innovation Portal)" was confirmed.

**DoD SBIR/STTR program site (defensesbirsttr.mil)**  
Authority: DoW Office of Small Business Programs  
URL: https://www.defensesbirsttr.mil/SBIR-STTR/Opportunities/  
Format: HTML  
Access: public domain US gov work  
Overview: The program overview and release schedule. **Could not verify:** it returned 403 to WebFetch and curl.

### DOE, NASA, USDA

**DOE SBIR/STTR Programs (Office of Science site)**  
Authority: US Department of Energy  
URL: https://science.osti.gov/sbir  
Format: HTML  
Access: public domain US gov work  
Overview: States that DOE SBIR/STTR is now managed by the DOE Office of Technology Commercialization (OTC) and that the programs were reauthorized effective Apr 13, 2026. Funding Opportunities and Applicant Resources are linked from it. FY2027 solicitation details and page limits were not verified.

**NASA SBIR/STTR Program Year 2026 Information Hub and Phase I page**  
Authority: NASA  
URL: https://www.nasa.gov/sbir_sttr/nasa-sbir-sttr-program-program-year-2026-information-hub/  
Format: HTML (solicitation appendices on SAM.gov)  
Access: public domain US gov work  
Overview: In 2026 NASA moved to a Broad Agency Announcement with subtopics released in appendices; Appendix 27A is open for SBIR Phase I. Phase I amounts and durations are on https://www.nasa.gov/sbir_sttr/phase-i/

**USDA NIFA SBIR/STTR program information**  
Authority: USDA National Institute of Food and Agriculture  
URL: https://www.nifa.usda.gov/grants/programs/sbir-sttr/program-information  
Format: HTML (RFAs on Grants.gov)  
Access: public domain US gov work  
Overview: Phase I pays up to $175,000 ($125,000 for topics 8.6 and 8.12), over 8 months for SBIR and 12 months for STTR. Phase II pays up to $600,000 over 24 months. TABA is $6,500 for Phase I and $50,000 for Phase II. The NIFA funding-opportunity page still showed the FY2025 RFA (closed Sept 17, 2024); no FY2026/27 RFA was found.

### Training (free, official)

**SBIR.gov Online Tutorials**  
Authority: SBA (the content was produced under contract: asset paths reference "dawnbreaker", an SBA contractor)  
URL: https://www.sbir.gov/tutorials  
Format: HTML and video, with PDF transcripts  
Access: free, with no registration. Copyright status: the site is an SBA website, but the modules appear to be contractor-produced. A contractor may hold copyright in such work under FAR 52.227-14 if it asserted copyright. No copyright notice was checked. **Link to the tutorials; do not redistribute them** until their status is confirmed.  
Overview: 18 courses, including Program Basics, Preparing a Responsive Proposal, SBIR Data Rights, Accounting and Finance, Patents, University Partnering, and Fraud, Waste and Abuse.

### Copyright reference

**17 U.S.C. § 105, Subject matter of copyright: United States Government works**  
Authority: US Code (US Copyright Office)  
URL: https://www.copyright.gov/title17/92chap1.html  
Format: HTML  
Access: public domain US gov work  
Overview: Copyright protection is not available for works of the US Government (works by federal employees within their duties). This covers the statute, CFR, Federal Register, SBA/NIH/NSF/DoD/NASA/DOE/USDA pages, notices, solicitations and forms listed above, apart from embedded third-party content.

### Secondary sources (used only for cross-checking; not for redistribution)
Copyrighted commentary by law firms and consultants. Use them only to orient readers and cite the primary source.
- Crowell & Moring alert: https://www.crowell.com/en/insights/client-alerts/sbirsttr-programs-reauthorized-after-six-month-lapse (passage dates, details of the proposal-limit waiver)
- AIP FYI: https://www.aip.org/fyi/congress-passes-small-business-research-reauthorization (INNOVATE Act provisions that were dropped)
- CASRAI and grantedai.com blog posts (NSF and DoW FY27 details). **SECONDARY only**, low credibility.

---

## Part (b): Verified facts

### 1. Authorization status (CHANGED 2025-2026)
- **The programs did lapse.** SBIR/STTR authority expired Sept 30, 2025, and new awards paused for about six months. https://www.everycrsreport.com/reports/IN12705.html ; https://www.crowell.com/en/insights/client-alerts/sbirsttr-programs-reauthorized-after-six-month-lapse
- **Reauthorized by the Small Business Innovation and Economic Security Act, S. 3971, P.L. 119-83, approved April 13, 2026.** https://www.govinfo.gov/content/pkg/PLAW-119publ83/html/PLAW-119publ83.htm
- Legislative path: the Senate passed it Mar 3, 2026 and the House Mar 17, 2026 (345–41 per press reports). **SECONDARY**: dates from Crowell and Fox Rothschild, vote count from search snippets. Congress.gov could not be loaded to confirm.
- **New sunset: Sept 30, 2031.** Section 9 amends 15 USC 638(m) and (n) from 2025 to 2031. https://www.govinfo.gov/content/pkg/PLAW-119publ83/html/PLAW-119publ83.htm
- The pilots are extended to 2031: Direct-to-Phase II (9(cc), now "Until September 30, 2031", **extended to DOE and NASA and to STTR**), the Phase 0 pilot (9(jj)), the civilian CRP pilot (9(gg)), and accelerated awards (9(hh)). Unobligated FY2026 SBIR/STTR funds may carry into FY2027. Same source.
- **Security-risk denials (Sec. 2).** The denial grounds from the 2022 Extension Act remain: malign foreign talent programs, and a parent, subsidiary or business entity in the PRC or another country of concern. P.L. 119-83 **adds** three new grounds: a security risk connecting the firm to any of eight lists, a security risk with a **classified** primary source, and any security risk the agency determines warrants denial. The eight lists are:
  1. the UFLPA Entity List (DHS)
  2. the Non-SDN CMIC List (Treasury/OFAC)
  3. the Section 889 Prohibition List (DoD)
  4. the Section 1260H list (DoD)
  5. the Military End User List (Commerce/BIS)
  6. the Entity List (Commerce/BIS)
  7. the FCC Covered List
  8. the CBP Withhold Release Orders list
  Due-diligence factors (9(vv)) now also cover foreign ownership and financial ties, affiliations, investment, licensing and joint-venture relationships. A denied applicant is told the basis and remains eligible in later cycles. https://www.govinfo.gov/content/pkg/PLAW-119publ83/html/PLAW-119publ83.htm
- **Proposal limits (new 15 USC 638(aaa), Sec. 4):** from FY2027 each agency's SBIR/STTR director must set one equal limit on the number of Phase I and Direct-to-Phase-II proposals per firm per fiscal year, applied per fiscal year, per solicitation, or per topic. A per-topic waiver is allowed for time-sensitive topics, capped at 5% of an agency's topics per year and approved by the Administrator and the Undersecretary within 15 days. These are **proposal-count** limits, not dollar caps. Same source.
- **Phase II strategic breakthrough awards (Sec. 3, 9(ff)(3)):**
  - Available at agencies with SBIR required expenditure above $100M.
  - Funded from the SBIR allocation, not more than **0.50% of the agency's extramural R&D budget**.
  - Up to **$30,000,000** per firm including affiliates, as a single award or milestone-based series, over at most 48 months.
  - The firm must have **at least 1 prior Phase II** SBIR or STTR award.
  - It must show ≥100% matching funds from new private capital, non-Phase-I/II government funding, or both.
  - It must "demonstrate a technology that is an effective solution, as determined by market research".
  - DoD adds four conditions: a necessary level of readiness; a POM commitment from a program acquisition executive or higher; meeting high-priority military requirements; and ≥20% of the match from new DoD funding.
  Statute quoted directly; it resolves the secondary-source disagreement. https://www.govinfo.gov/content/pkg/PLAW-119publ83/html/PLAW-119publ83.htm
- **TABA (Sec. 7):** $6,500 per Phase I project and $50,000 per Phase II project. Recipients now choose their own vendors. Eligible services now include cybersecurity and foreign-involvement screening; staff hiring and training are allowed. Agencies with I-Corps must offer it to awardees. Same source; NIH implementation: https://grants.nih.gov/grants/guide/notice-files/NOT-OD-26-075.html
- **No change to the base Phase I/II award-size guidelines** and no new commercialization-rate numbers in the statute. It only extends the sunset of the increased performance standards (9(qq)(3)(I)) to Sept 30, 2031. Same source. The INNOVATE Act's $75M lifetime cap and its STTR cut were **not** enacted. https://www.aip.org/fyi/congress-passes-small-business-research-reauthorization (SECONDARY)
- The Act requires SBA to update the Policy Directive so Procurement Center Representatives advocate Phase III transition. **No 2026 Policy Directive amendment was found.** The sbir.gov policies page still shows effective date May 3, 2023. https://www.sbir.gov/about/policies ; https://www.everycrsreport.com/reports/IN12705.html
- **New SBA commercialization benchmark (proposed, CHANGED 2026):** applies to firms with **more than 25 Phase II awards** (SBIR+STTR, all agencies) in the five most recently completed fiscal years. "Non-SBIR revenue share" (Phase III counts as non-SBIR) over the three most recent fiscal years must be **≥33% for the FY2027 assessment** and **≥50% from FY2028**. A firm that fails cannot propose for a new Phase I or Direct-to-Phase-II award at any agency for one year. Comments were due Oct 31, 2026; stated effective date Nov 15, 2026 "and when published on www.sbir.gov". **UNVERIFIED** whether the final benchmark was published. https://www.federalregister.gov/d/2026-17987

### 2. SBA Policy Directive: core rules (May 3, 2023 version; latest found)
Source for all bullets in this section unless noted: https://www.sbir.gov/sites/default/files/SBA%20SBIR_STTR_POLICY_DIRECTIVE_May2023.pdf
- **Eligibility.** The SBC must meet 13 CFR 121.702:
  - more than 50% directly owned and controlled by one or more US citizens or permanent residents (or by eligible SBCs, Indian tribes, ANCs, NHOs, or combinations);
  - alternatively, for SBIR only and only at agencies that elect it, majority-owned by multiple VC operating companies, hedge funds or PE firms;
  - **≤500 employees including affiliates**.
  https://www.law.cornell.edu/cfr/text/13/121.702
- **For-profit and US location.** A "business concern" is organized for profit, has a place of business in the US, and operates primarily within the US. https://www.law.cornell.edu/cfr/text/13/121.105 . The R/R&D work itself must be performed in the US (Directive §6(a)(4)).
- **PI employment.** For both Phase I and Phase II, the PI/PM's primary employment must be with the SBC "(or the Research Institution – STTR only)" at award and throughout the project. "Primary employment means that more than one-half of the [PI's] employment time is spent in the employ of the SBC", which precludes full-time employment elsewhere. Written deviations are possible (Directive §6(a)(3)).
- **Performance of work** (Directive §6(a)(2)). SBIR deviations need written approval from the Funding Agreement officer; STTR deviations are **not allowed** because they are statutory (15 USC 638(e)).
  - SBIR Phase I: at least two-thirds by the awardee.
  - SBIR Phase II: at least one-half.
  - STTR Phase I and II: **≥40% by the SBC and ≥30% by the partnering research institution**.
- **Award-size guidelines** (Directive §7(i)). Generally Phase I ≤$150,000 and Phase II ≤$1,000,000, adjusted yearly for inflation. Agencies may exceed the guideline by no more than 50% without a waiver. There is no limit for Phase III.
- **Current inflation-adjusted amounts:** as of **Oct 16, 2026**, agencies may award up to **$335,937 (Phase I)** and **$2,239,578 (Phase II)**, including modifications, without SBA approval, and awards above these levels need a waiver. https://www.sbir.gov/about
  - These are **hard ceilings that already include the 50% allowance**: $335,937 ≈ 1.5 × an inflation-adjusted base of about $224K. Do not add 50% on top.
  - CHANGED: the previous ceilings were $314,363 and $2,095,748, per NIAID, as of Oct 2024.
  - Individual agencies (NIH ICs on waiver topics, NSF, NASA, USDA) publish their own caps.
- **Phase definitions** (Directive §4):
  - **Phase I** establishes scientific and technical merit and feasibility, plus the quality of the SBC's performance, before further support.
  - **Phase II** continues the R/R&D from Phase I and is normally limited to Phase I awardees. Exceptions: SBIR↔STTR crossover, and Direct-to-Phase-II at NIH, DoD and ED. P.L. 119-83 adds DOE and NASA and extends it to STTR.
  - **Phase III** is work that derives from, extends or completes prior SBIR/STTR work and is funded by non-SBIR/STTR sources.
- **Data rights.** The SBIR/STTR Protection Period begins at award and lasts "not less than twenty years" (Directive definitions and §8(b)(4)). Phase III data rights are identical to Phase I/II rights. The NIH guide says recipients may protect data generated under an award "for up to 20 years after the award date". https://grants.nih.gov/grants/how-to-apply-application-guide/forms-i/sbir-sttr-forms-i.pdf

### 3. Foreign-risk disclosure and due diligence
- The SBIR and STTR Extension Act of 2022 (P.L. 117-183, Sept 30, 2022) required disclosures. SBA amended the Policy Directive (effective May 3, 2023) to add a common template, "Required Disclosures of Foreign Affiliations or Relationships to Foreign Countries". Countries of concern are PRC, DPRK, Russia and Iran. https://www.sbir.gov/foreign_disclosures ; https://www.govinfo.gov/content/pkg/FR-2023-04-03/html/2023-06870.htm
- **What HHS assesses:**
  - cybersecurity practices;
  - patent and employee analysis, including malign talent programs;
  - foreign ownership and financial ties;
  - affiliations of covered individuals, owners and key personnel with entities in countries of concern;
  - investment, licensing, joint-venture and business relationships.
  https://grants.nih.gov/grants/guide/notice-files/NOT-OD-26-074.html ; https://seed.nih.gov/foreignrisk
- **The eight restricted-party lists named by NIH:** UFLPA Entity List; Treasury Non-SDN CMIC List; DoD 889 list; DoD 1260H list; Commerce MEU List; Commerce Entity List; FCC Covered List; CBP Withhold Release Orders. https://grants.nih.gov/grants/guide/notice-files/NOT-OD-26-074.html
- **NIH timing:** the form is due at Just-In-Time, and without it the application is not considered for funding. https://seed.nih.gov/foreignrisk ; PA-27-100 (Grants.gov link above)
- **NIH post-award:** an updated form is due with each RPPR and within 30 days of a change in ownership, structure or covered individuals. A material misstatement posing a security risk can require repayment of the full award. https://grants.nih.gov/grants/guide/notice-files/NOT-OD-26-074.html (CHANGED Apr 2026)
- **CHANGED Nov 2026:** for assessments on or after Oct 1, 2026, HHS may name the specific risky individual or entity and may allow removal or replacement during review if no new peer review is needed. https://grants.nih.gov/grants/guide/notice-files/NOT-OD-27-017.html
- **DoW** collects the disclosure as **Volume 7**, a DSIP webform. It is not accepted as a Volume 5 upload. https://www.dodsbirsttr.mil/submissions/api/public/download/solicitationDocuments?solicitation=DOD_SBIR_2026_P1_CBX&release=1&documentType=RELEASE_INSTRUCTIONS
- **NSF** runs a due-diligence process and states that due-diligence questions are not a negative indicator for award. https://www.nsf.gov/funding/opportunities/small-business-innovation-research-small-business-technology/nsf26-510/solicitation

### 4. Agency structure and page limits

**NIH/HHS**
- **Page limits** (Table of Page Limits, updated Sept 30, 2026). The NOFO overrides this table. https://grants.nih.gov/grants/forms_page_limits.htm
  - Specific Aims: **1 page**.
  - Research Strategy: **6 pages** for R41/R43/U43 (Phase I) and **12 pages** for R42/R44/U44/SB1/UT2/UB1 (Phase II, Fast-Track, Direct-to-Phase-II).
  - **Commercialization Plan: 12 pages** for R42/R44/SB1/UT2/U44/UB1. No limit is listed for Phase I-only codes because Phase I does not require one.
  - Introduction to resubmission: 1 page.
  - Project Summary: 30 lines.
  - Narrative: 3 sentences.
  - Legacy biosketch: 5 pages. The Biographical Sketch Common Form has no hard limit; SciENcv controls its length.
- **Fast-Track:** separate "Phase I Specific Aims" and "Phase II Specific Aims" headings within the single 1-page limit. https://grants.nih.gov/grants/how-to-apply-application-guide/forms-i/general/g.400-phs-398-research-plan-form.htm . Fast-Track (R44) falls under the 12-page Research Strategy row, so both phases share 12 pages; this follows from the activity-code table and is not separately stated.
- **Research Strategy keeps the Significance, Innovation and Approach headings**, with SBIR additions:
  - commercial potential under Significance;
  - a timetable under Approach;
  - clear, measurable milestones in the Specific Aims;
  - preliminary data not required for Phase I but expected for Fast-Track;
  - a progress report for Phase II and IIB renewals.
  Same source.
- **Forms version:** FORMS-I. The latest release notes, Dec 2025, add the Biographical Sketch Common Form, the NIH Biosketch Supplement, the Current and Pending (Other) Support Common Form, and ORCID iD requirements. https://grants.nih.gov/grants/how-to-apply-application-guide/forms-i/sbir-sttr-forms-i.pdf (CHANGED 2025-2026). **UNVERIFIED**: whether a FORMS-J transition is announced for 2027 due dates.
- **HHS application limit (CHANGED 2026):** at most **nine** new or resubmission Phase I, Fast-Track and Direct-to-Phase-II applications or proposals per SBC (with affiliates) per fiscal year across HHS, for due dates on or after Apr 13, 2026. https://grants.nih.gov/grants/guide/notice-files/NOT-OD-26-090.html (supersedes NOT-OD-26-073)
- **NIH AI policy and PI limit (CHANGED 2025):** applications "substantially developed by AI" are not considered original ideas, and each PD/PI is limited to six applications per calendar year, from the Sept 25, 2025 receipt date. https://grants.nih.gov/grants/guide/notice-files/NOT-OD-25-132.html . **UNVERIFIED** whether NIH treats SBIR/STTR as within the six-per-PI limit. The notice exempts only T activity codes and R13, which implies SBIR/STTR are covered, but it does not name them.
- **Current SBIR NOFO PA-27-100:** due dates Sept 5, 2026, Jan 5, 2027 and Apr 5, 2027. Phase I normally runs at most 6 months and Phase II at most 2 years. Its IC budget table lets many ICs exceed the SBA guideline: Phase I $400,000 or $700,000 and Phase II $2.5M or $3M depending on the IC; others follow the SBA guideline (for example NCI $700,000 / $2,500,000; NHLBI $400,000 / $3,000,000). The Regulatory Plan for clinical-trial applications is limited to 2 pages. https://files.simpler.grants.gov/opportunities/d1ba49e5-3684-4420-849a-ab2330ec493e/attachments/743ad4bd-fc28-450e-9249-1008f37490af/PA-27-100-Revised-Full-Announcement.html

**NSF**
- **NSF 26-510** (posted May 22, 2026) consolidates Phase I, Phase II and Fast-Track. https://www.nsf.gov/funding/opportunities/small-business-innovation-research-small-business-technology/nsf26-510/solicitation (CHANGED 2026)
  - Phase I: up to **$305,000** for 6–18 months.
  - Phase II: up to **$1,250,000**, typically 24 months.
  - Fast-Track: about $1.555M in total; the page gives both $1,555,555 and $1,555,000.
  - Phase IIB supplement: $50K–$500K.
  - Strategic Breakthrough: up to $30M, by invitation, for Phase II awardees.
  - Full-proposal deadlines: Jul 27, 2026, Nov 4, 2026, Mar 4, 2027 and Jul 7, 2027; then the first Wednesday in November, the first Thursday in March, and the first Wednesday in July.
- **Project Pitch** (required before Phase I or Fast-Track). https://seedfund.nsf.gov/apply/project-pitch-information/
  - Sections and limits: Technology Innovation (3,500 characters); Technical Objectives and Challenges (3,500); Market Opportunity (1,750); Company and Team (1,750).
  - Submission limits: 1 pitch at a time, 2 per 12 months, 3 per project.
  - An invitation is valid for the next two deadlines.
  - Since Nov 30, 2026 the submitter must enter the company UEI and certify officer status. https://seedfund.nsf.gov/critical-information/
- **Project Description limits:** **15 pages maximum for Phase I and Phase II; 16 for Fast-Track.** https://seedfund.nsf.gov/solicitation-proposal/
- **Phase I Project Description headers (CURRENT; these differ from older NSF guidance):** NSF requires these headers: "Intellectual Merits" (sic), "Company/Team", "Broader Impacts", "Commercialization Potential". Recommended lengths are 7–10, 1–2, 1–2 and 1–3 pages. The description must be **10 pages minimum and 15 maximum**. https://seedfund.nsf.gov/solicitation-project-description/ . The task brief's list (Commercial opportunity, Company/team, Technical solution, Broader impacts) reflects older NSF headings and was **not** confirmed for NSF 26-510.
- **Phase II Project Description headers:** Results of the Phase I Project (1–4 pp); Technical Objectives, Approach and Work Plan (7–10 pp); Broader Impacts (1–4 pp). Same source.
- **Phase II supplementary documents.** https://seedfund.nsf.gov/solicitation-documents/
  - Separate **Commercialization Plan, maximum 15 pages**, with sections Market Opportunity; Company/Team; Product/Technology and Competition; Finance and Revenue Model.
  - Phase I Technical Narrative, ≤15 pages.
  - 3–5 letters of support from potential customers.
- **Fast-Track sections:** Phase I R&D Plan ≤4 pp; Phase II R&D Plan ≤5 pp; Company and Team ≤1 p; Broader Impacts ≤1 p; Commercialization Plan ≤5 pp. Total 10–16 pp. https://seedfund.nsf.gov/solicitation-project-description/
- **Phase I supplementary documents:** 1–3 letters of support; a Company Commercialization History on the NSF template if the firm has prior Phase II awards. https://seedfund.nsf.gov/solicitation-documents/
- **Project Summary:** 1 page, third person, with separate "Overview", "Intellectual Merit" and "Broader Impacts" headers. The Intellectual Merit section must begin "This Small Business Innovation Research (or Small Business Technology Transfer) Phase I project…". https://seedfund.nsf.gov/solicitation-proposal/

**DoD / Department of War** (CHANGED: now styled "Department of War"; the FY2026 SBIR vehicle is a **Commercial Solutions Opening (CSO)** with monthly releases. Source for this block: the DoW 2026 CSO instructions PDF, DSIP URL above.)
- **Topic-driven:** each topic sits in a monthly release, pre-released on the first Wednesday of the month. FY2026 Release 1 was pre-released Apr 13, 2026, opened May 6 and closed Jun 3, 2026.
- **Seven proposal volumes:**
  1. Proposal Cover Sheet
  2. Technical Volume
  3. Cost Volume
  4. Company Commercialization Report (completed in DSIP)
  5. Supporting Documents
  6. Fraud, Waste and Abuse Training
  7. Disclosures of Foreign Affiliations or Relationships to Foreign Countries (DSIP webform)
- **Volume 2 format:** a single PDF; no type smaller than 10-point; 8.5×11 inch pages with 1-inch margins; a header on each page with firm name, topic number and proposal number. Page limits are set by the Service or component, and some reject the whole proposal if it is over the limit.
- **Volume 2 content order:**
  1. Identification and Significance of the Problem or Opportunity
  2. Phase I Technical Objectives
  3. Phase I Statement of Work
  4. Related Work
  5. Relationship with Future R/R&D
  6. Commercialization Strategy
  7. Key Personnel
  8. Foreign Citizens
  9. Facilities/Equipment
  10. Subcontractors/Consultants
  11. Prior, Current, or Pending Support
  12. Identification and Assertion of Restrictions on Technical Data or Computer Software
- **Page limits by component** (from the component sections of the same PDF, read directly):
  - **Army Phase I: Technical Volume ≤7 pages**, including all key sections.
  - **Army Direct-to-Phase-II: ≤15 pages.**
  - **Navy (DON) Phase I: ≤10 pages "regardless of page content"**, including a Phase I Option, or the proposal is rejected.
  - Other components (Air Force, DARPA and others) were not in this release file. DARPA's 25-page Phase I template is SECONDARY and dates from 2024–25.
- **Award caps for firms failing the benchmarks:** a firm that fails the Increased Performance Standards is capped at 20 Phase I and Direct-to-Phase-II awards each from Army, Navy, Air Force, and all other components combined (80 total). This text predates the SBA notice 2026-17987.
- **FY2027 (SECONDARY, UNVERIFIED):** aggregators report that FY27 Release 1 pre-released Oct 7, 2026 and closes Nov 25, 2026, and that DoW now limits firms to **one proposal per topic**. The primary CSO text was not reached.

**DOE.** Now managed by the DOE Office of Technology Commercialization; the programs were reauthorized effective Apr 13, 2026. https://science.osti.gov/sbir . **UNVERIFIED:** the FY2027 FOA structure, letter-of-intent requirement and page limits. Historically DOE required a letter of intent and used PAMS/Grants.gov, but this was not re-verified.

**NASA.** A BAA since 2026, with subtopics in appendices; Appendix 27A is open for SBIR Phase I. https://www.nasa.gov/sbir_sttr/nasa-sbir-sttr-program-program-year-2026-information-hub/
- Phase I: up to $225,000, over 6 months (SBIR) or 13 months (STTR). https://www.nasa.gov/sbir_sttr/phase-i/ (CHANGED: up from $150,000, per secondary reports)
- Phase I solicitation dates from the NASA SBIR/STTR page: opens 12/7/26, closes 1/20/27, selections April 2027. https://www.nasa.gov/sbir-sttr
- **UNVERIFIED:** the Phase II maximum (secondary sources say $1.275M; a NASA slide says "up to $1.5M") and the Technical Proposal page limit.

**USDA NIFA.** Phase I up to $175,000 ($125,000 for topics 8.6 and 8.12). Phase II up to $600,000 over 24 months. Applications go through Grants.gov. https://www.nifa.usda.gov/grants/programs/sbir-sttr/program-information . **UNVERIFIED:** the FY2026/27 RFA and its page limits; the NIFA funding-opportunity page still lists the FY2025 RFA.

### 5. Review criteria
- **NIH SBIR/STTR does NOT use the Simplified Review Framework.** NOT-OD-24-010 applies the three-factor framework (Importance of the Research; Rigor and Feasibility; Expertise and Resources) from Jan 25, 2025 only to listed RPG codes, and R41–R44, U43 and U44 are not among them. https://grants.nih.gov/grants/guide/notice-files/NOT-OD-24-010.html
- PA-27-100 still uses an Overall Impact score plus five scored criteria: **Significance, Investigator(s), Innovation, Approach, Environment**, each with SBIR framing (commercial potential, commercialization expertise, IP and competitive advantage, milestones, business resources).
  - Additional review criteria: study timeline, **Commercialization Plan (Phase II and Fast-Track)**, protections, and budget.
  - Phase II commercialization review covers market opportunity, barriers, post-SBIR milestones, funding plans, management team, and sales or licensing strategy.
  Source: PA-27-100 (Grants.gov link above). The task's premise that NIH SBIR uses the 2025 simplified framework is **not supported**.
- **NSF** has three criteria: **Intellectual Merit**, **Broader Impacts**, **Commercial Potential**. https://www.nsf.gov/funding/opportunities/small-business-innovation-research-small-business-technology/nsf26-510/solicitation
  - Commercial Potential asks about a significant market opportunity, a durable competitive advantage, a credible business model, the team's commercialization capacity, and whether NSF support is catalytic.
  - For Phase II it also asks whether Phase I laid a solid foundation.
  https://seedfund.nsf.gov/solicitation-merit-review/
- **DoD/DoW Phase I** criteria, in descending order of importance:
  1. soundness, technical merit and innovation of the approach and its progress toward the topic solution;
  2. qualifications of the PI, key staff and consultants, **including the ability to commercialize**;
  3. potential for commercial (government or private) application and its benefits.
  Cost is considered, and reviewers use only what is in the proposal. Source: DoW 2026 CSO instructions (DSIP URL above).

### 6. NIH Commercialization Plan (Phase II, Direct-to-Phase-II, IIB, Fast-Track, CRP; 12 pages)
- The guide says to "organize ... into six separate sections" and lists these headings, in order:
  - (a) **Value of the SBIR/STTR Project, Expected Outcomes, and Impact**
  - (b) **Company**
  - (c) **Market, Customer, and Competition**
  - (d) **Intellectual Property (IP) Protection**
  - (e) **Finance Plan**
  - (f) **Production and Marketing Plan**
  - (g) **Revenue Stream**
  The detailed instructions contain **seven** lettered sections (a–g); the heading sentence omits Production and Marketing Plan. This is an internal inconsistency in the NIH guide, so agents should include all seven. https://grants.nih.gov/grants/how-to-apply-application-guide/forms-i/sbir-sttr-forms-i.pdf (B.440, item 8)
- The Finance Plan may be evidenced by letters of commitment or intent, evidence of negotiations, letters of support or in-kind commitments, or specific Phase III funding steps. Investor or partner letters go in the Letters of Support attachment. A Company Commercialization History is required for SBIR applicants with prior Phase II awards (item 9). Same source.

### 7. Free official training
- SBIR.gov Online Tutorials, 18 courses (listed above). https://www.sbir.gov/tutorials
- NIH SEED Resource Center (tutorials, templates, white papers, videos) and TPP materials: "Creating a Target Product Profile for New Drug Products", the TPP Questionnaire, and example TPPs. https://seed.nih.gov/resource-center ; https://seed.nih.gov/sites/default/files/2023-12/Creating-Target-Profile-for-New-Drug-Products.pdf . The PDF disclaims being HHS advice or guidance.
- NIH SEED consultation services (regulatory, business, reimbursement), Needs Assessment, TABA, and I-Corps at NIH (8 weeks, $55,000 supplement; the amount is from a search snippet, not re-read). https://seed.nih.gov/resource-center
- NSF Seed Fund guidance pages (above). An NSF webinar on the Project Pitch changes was planned for mid-December 2026. https://seedfund.nsf.gov/critical-information/

### 8. Copyright and redistribution
- 17 USC 105: works of the US Government are not copyrighted. https://www.copyright.gov/title17/92chap1.html . Public domain on that basis:
  - the statute (govinfo), CFR, Federal Register;
  - the SBA Policy Directive and sbir.gov pages;
  - NIH guide notices, NOFOs, application guides and page-limit tables;
  - NSF solicitations and seedfund.nsf.gov pages;
  - the DoW CSO instructions;
  - NASA, DOE and USDA pages;
  - CRS reports.
- Caveats:
  - (i) Third-party images, quotations and embedded material on government sites keep their own rights.
  - (ii) **Contractor-produced material** may carry contractor copyright. Examples: the SBIR.gov tutorials (Dawnbreaker asset paths), and possibly the SEED TPP PDFs, whose metadata names an individual author. Link to these rather than copying them until checked. **UNVERIFIED:** the actual copyright status of both.
  - (iii) Mirrors and aggregators are not government works: EveryCRSReport (mirror), Cornell LII (mirror of the CFR; cite eCFR), law-firm alerts, CASRAI, grantedai, bwcoconsulting.
  - (iv) NIH and NSF site-wide copyright policy pages could not be fetched (403/404), so public-domain status rests on 17 USC 105, not on a site policy statement.

### Explicitly NOT verified
- congress.gov bill actions and the House vote count (345–41).
- Whether SBA finalized the Nov 15, 2026 commercialization benchmark.
- Any 2026 amendment to the SBA Policy Directive (none found).
- DoD: Navy and DARPA page limits; FY2027 CSO text, including the one-proposal-per-topic rule.
- DOE FY2027 FOA details.
- NASA Phase II maximum and technical proposal page limit.
- USDA FY2026/27 RFA page limits.
- Whether NIH applies the six-applications-per-PI limit (NOT-OD-25-132) to SBIR/STTR; it is implied but not explicit.
- Whether NIH will move to FORMS-J for 2027 due dates.
- Copyright status of the SBIR.gov tutorials and the SEED TPP PDFs.
