# Prompts — Provisional patent test project

Run these in order. Each step names the agent or UI surface, gives the prompt to send
word for word, and says what to check before moving on.

## §1 Setup wizard

| Field | Value |
|---|---|
| Project type | Provisional patent application |
| Title | `Wearable device for non-invasive cochlear cooling` |
| Research question | `Describe and enable a wearable, non-invasive device that lowers cochlear temperature after acute noise exposure, in all the embodiments we may want to claim.` |
| Deliverables | `US provisional patent application specification (drawings prepared separately)` |
| Timeline | `File before our conference talk in 3 weeks` |
| Uploads | none |
| Final step | **Launch research + skeleton now** |

**Check:**
- "Page layout" preselects `uspto-provisional`.
- The skeleton in `draft/main.md` follows the 37 CFR 1.77 headings.
- The conference talk is flagged as a disclosure risk: file before presenting.

## §2 PM — invention disclosure

> Here is our invention disclosure. A soft ear cup seals around the outer ear; a thermoelectric (Peltier) element on the cup's inner plate cools a fluid-filled bladder that contacts the ear canal entrance and the skin over the mastoid. A thermistor in the bladder feeds a controller that holds the bladder at a set point. Battery powered, worn for 30–90 minutes. Bench result: the prototype cooled a tissue phantom by 2.4 °C at 1 cm depth in 25 minutes (n=6). Alternatives we have considered: phase-change packs instead of the Peltier, an evaporative version, cooling both ears, a smartphone app to set the dose. Maria Chen designed the bladder and control loop; Sam Ortiz came up with using the mastoid as a second heat path.

**Check:**
- The facts are recorded in project memory.
- An agent asks follow-up questions to fill enablement gaps: set-point range, materials,
  bladder fluid, power, safety cut-offs.
- It asks about inventorship per element. It does not assume inventorship, and it does
  not list the AI.

## §3 Research Assistant — prior art (confidentiality-safe)

> Do a first prior-art search for non-invasive cooling of the ear or cochlea and wearable head/neck cooling devices, using generic terms and CPC classes only. Record the searches and the closest documents in research/prior-art.md.

**Check:**
- The queries are generic, with no bladder or mastoid specifics. CPC classes are used
  (for example A61F7).
- The searches are recorded with dates.
- Without a patent secret, the RA reports how to search Patent Public Search by hand.

## §4 Writer — Detailed Description (suggestion mode)

> Draft the Detailed Description from the disclosure in project memory: describe the generic cooling element and each embodiment (thermoelectric, phase-change, evaporative), the bladder and its alternatives, the controller and set-point ranges (broad, intermediate, narrow), single- and dual-ear versions, and the app. Refer to FIG. 1–4 with reference numerals. Use [TODO: inventor to supply] for anything not in the disclosure.

**Check:**
- The text arrives as a pending suggestion.
- It uses "in certain embodiments" language and defines "cooling element".
- It gives ranges with explicit endpoints, and every component has a reference numeral.
- The 2.4 °C / 25 min / n=6 result is quoted exactly, as a working example.
- Nothing is invented.

## §5 Writer — claims and abstract

> Add a Claims section (one independent device claim, one independent method claim, and dependent claims down to the thermoelectric bladder embodiment) and an Abstract of at most 150 words.

**Check:**
- Every claim term has support in the description.
- The abstract is 150 words or fewer.

## §6 Reviewer — support check

> Review draft/main.md for written-description and enablement support: for each claim, point to the paragraph numbers that support every element, and list gaps a practitioner would raise.

**Check:**
- The review cites `[000n]` paragraph numbers.
- It flags unsupported terms.
- It repeats that a registered practitioner should review before filing.

## §7 Render and export

Open the PDF preview, then export to Word.

**Check:**
- The PDF is US Letter with 1.5 line spacing.
- Bold `[0001]` numbers appear on body paragraphs, but not on headings, lists or claims.
- The draft has `\newpage` before Claims and Abstract, and the editor's page lines agree with the PDF.
- Claims and Abstract each start on a new page.
- Page numbers are centred at the bottom.
- The Word export has the page setup and fonts, but no paragraph numbers (documented).
