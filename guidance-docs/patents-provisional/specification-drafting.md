# Drafting a provisional specification that supports later claims

*Kuhn-authored craft guidance. Grounded in MPEP 2163 (written description), 2164
(enablement), 608.01(a) (section order), 211.05 (benefit of a provisional), USPTO
pro-se materials and Federal Circuit case law. Not legal advice. A registered patent
practitioner should review the application before filing.*

## The test the document must pass a year from now

A claim in the later application gets the provisional's date only if this document
shows the inventors **possessed** what the claim covers (written description) and
teaches a skilled person to **make and use** it without undue experimentation
(enablement). The provisional is never examined and cannot be supplemented, so
anything missing on filing day is missing for good. Draft for the broadest claims the
business might need, not just the current prototype.

## Section order (37 CFR 1.77, recommended for provisionals)

1. **Title.** Short, technical, with no marketing words.
2. **Cross-Reference to Related Applications.** Write "Not applicable." if there are
   none.
3. **Statement Regarding Federally Sponsored Research.** Required if federal money
   (for example SBIR/STTR) funded the work. Name the agency and award number.
4. **Field.** One or two sentences.
5. **Background.** The problem and the limits of known approaches, stated neutrally.
   Characterizations here can be used as admissions about the prior art, so do not
   disparage or concede more than needed.
6. **Summary.** The solution in general terms, using "in certain embodiments" phrasing.
7. **Brief Description of the Drawings.** One line per figure, for example "FIG. 1 is a
   perspective view of …".
8. **Detailed Description.** The bulk of the document. Every embodiment, how to make
   and use each, and examples.
9. **Claims** (optional). A plain numbered list, starting on a new page.
10. **Abstract** (optional). 150 words or fewer, on a new page.

## Language

- **Avoid limiting the invention.** Do not write "the present invention is …",
  "must", "critical" or "essential". Courts have limited claim scope to features
  described as "the present invention" (*Verizon v. Vonage*, Fed. Cir. 2007). Prefer
  "in certain embodiments", "in some examples", "may", and "including, but not limited
  to".
- **Define terms explicitly.** "As used herein, *cooling element* means any component
  that removes heat from tissue, including thermoelectric, evaporative and phase-change
  elements."
- **Keep terminology consistent.** Use one name per component throughout, with a
  reference numeral (for example "the controller 130").
- **Number paragraphs.** The `uspto-provisional` template numbers them [0001] onward.
  Keep one idea per paragraph so each number is a citable unit.

## Breadth: genus, species, alternatives, ranges

- **Genus and species.** Describe the generic concept *and* several representative
  species. A genus claim needs species that represent its scope (MPEP 2163). "Cooling
  element", for example, supported by thermoelectric, evaporative and phase-change
  embodiments, each described.
- **Alternatives.** For each component, list the alternatives: materials, geometries,
  control schemes, power sources, manufacturing methods.
- **Ranges.** Give broad, intermediate and narrow ranges with explicit endpoints and a
  preferred value: "10 °C to 25 °C, for example 12 °C to 20 °C, or about 15 °C". A
  later claim to a sub-range needs a basis in the text.
- **Combinations.** Say that features of different embodiments can be combined, and
  give examples.
- **Methods as well as devices.** Describe how the device is made, how it is used, and
  the method steps in order with their alternatives.
- **Systems and software.** Describe the inputs, outputs, algorithm steps and data
  structures in enough detail to implement. A bare result is not enough.

## Enablement: give direction and examples

The Wands factors (MPEP 2164.01(a)) include the amount of direction provided and the
existence of working examples.

- Give concrete parameters, part types, settings, and step-by-step procedures.
- **Working examples.** Real data the inventors actually obtained. Use the past tense
  and report the exact numbers.
- **Prophetic examples.** Allowed, but they must be written in the **present or future
  tense** and never presented as results. Never invent data.
- Include figures, graphs and data tables. Refer to every figure in the text and
  explain every reference numeral.

## Claims in a provisional (optional, recommended)

- Write one or more broad independent claims (device, method, system) with a ladder
  of dependent claims that narrow toward the commercial embodiment.
- Their purpose here is to check support. Every claim term should be explained in the
  description.
- Claims are not examined, and the later application can claim differently, but only
  within what this description supports.

## Before filing (tell the user; agents cannot do these)

- [ ] A registered practitioner has reviewed the application, or the user has knowingly
  chosen to file without review.
- [ ] Inventorship is confirmed: who conceived each claimed element.
- [ ] Drawings are prepared as separate sheets under 37 CFR 1.84.
- [ ] The SB/16 cover sheet or ADS is complete, and entity status (fee level) is
  decided.
- [ ] There has been no public disclosure yet. If there has, note the date: the US
  grace period is one year and most other countries have none.
- [ ] The 12-month non-provisional or PCT deadline is on the calendar.
