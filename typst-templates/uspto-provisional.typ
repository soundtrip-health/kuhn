// @template uspto-provisional
// Kuhn Typst template: US patent application specification, sized for a
// provisional (35 USC 111(b)). It meets every "must" of 37 CFR 1.52, which
// MPEP 608.01(a) recommends provisionals follow too.
//
//   paper      US letter (37 CFR 1.52 also allows A4)
//   margins    2.5 cm on every side. The rule's minimums are top 2.0,
//              left 2.5, right 2.0 and bottom 2.0 cm.
//   font       Times New Roman 12 pt, a nonscript face (Liberation Serif is
//              the metric-compatible stand-in baked into docker/typst)
//   spacing    1.5 lines (1.52(b)(2)(i): "1 1/2 or double spaced")
//   pages      numbered consecutively, centred below the text (1.52(b)(5))
//   paragraphs numbered [0001], [0002]… in bold, as 1.52(b)(6) recommends;
//              headings, lists, tables, quotes and figures are not numbered
//   claims     a heading named "Claims" (or "What is claimed is") starts a
//              new page and stops paragraph numbering (1.52(b)(3))
//   abstract   a heading named "Abstract" (or "Abstract of the Disclosure")
//              starts a new page and stops paragraph numbering (1.52(b)(4));
//              any later top-level heading turns numbering back on. Put
//              \newpage before Claims/Abstract in the markdown anyway: the
//              break here is weak (no blank page), and the explicit one keeps
//              Kuhn's page map — editor page lines, page_limits — exact.
//
// Drawings are separate sheets under 37 CFR 1.84, with their own margins. Do
// not render figures into the specification; prepare and file them as
// drawing sheets.
//
// Pandoc calls `conf` with the arguments its default Typst template passes;
// every parameter is accepted so front-matter overrides keep working.

#let content-to-string(content) = {
  if content.has("text") { content.text }
  else if content.has("children") { content.children.map(content-to-string).join("") }
  else if content.has("body") { content-to-string(content.body) }
  else if content == [ ] { " " }
}

// Paragraph numbering: on for the specification, off from the claims onward.
#let kuhn-para = counter("kuhn-uspto-para")
#let kuhn-para-on = state("kuhn-uspto-para-on", true)
// >0 inside a list, table, quote or figure: their paragraphs (a loose list
// item renders as paragraphs) are not numbered.
#let kuhn-para-nest = state("kuhn-uspto-para-nest", 0)
#let kuhn-unnumbered(it) = {
  kuhn-para-nest.update(n => n + 1)
  it
  kuhn-para-nest.update(n => n - 1)
}

// "[0001]": four digits, zero-padded (37 CFR 1.52(b)(6)); wider past 9999.
// (numbering("0001", n) would treat "000" as a literal prefix: [00061].)
#let kuhn-para-label(n) = {
  let digits = str(n)
  "0" * calc.max(0, 4 - digits.len()) + digits
}

#let kuhn-unnumbered-section(title) = {
  if type(title) != str { return false }
  let t = lower(title).trim().trim(":", at: end).trim(".", at: end).trim()
  t in (
    "claims", "what is claimed is", "what is claimed", "we claim", "i claim",
    "abstract", "abstract of the disclosure",
  )
}

#let conf(
  title: none,
  subtitle: none,
  authors: (),
  keywords: (),
  date: none,
  abstract-title: none,
  abstract: none,
  thanks: none,
  cols: 1,
  margin: (x: 2.5cm, y: 2.5cm),
  paper: "us-letter",
  lang: "en",
  region: "US",
  font: ("Liberation Serif", "Times New Roman", "Nimbus Roman", "Times"),
  fontsize: 12pt,
  mathfont: none,
  codefont: none,
  linestretch: 1.5,
  sectionnumbering: none,
  linkcolor: none,
  citecolor: none,
  filecolor: none,
  pagenumbering: "1",
  doc,
) = {
  set document(title: title, keywords: keywords)
  set document(
    author: authors.map(author => content-to-string(author.name)).join(", ", last: " & "),
  ) if authors != none and authors != ()
  // A single column always (1.52(b)(2)(iii)), whatever `cols` says.
  set page(paper: paper, margin: margin, numbering: pagenumbering, number-align: center + bottom, columns: 1)

  // Word-like line pitch, as in the manuscript template: ~1.15em per
  // "single" line for a Times-metric face; leading carries the stretch.
  // The first-line indent is the slot the [0001] number hangs in (claims
  // and abstract paragraphs keep the indent, unnumbered).
  set par(
    justify: false,
    leading: (0.05em + (linestretch - 1) * 1.15em),
    spacing: 1.15em * linestretch,
    first-line-indent: (amount: 5em, all: true),
  )
  set text(lang: lang, region: region, size: fontsize, font: font)
  show math.equation: set text(font: mathfont) if mathfont != none
  show raw: set text(font: codefont) if codefont != none

  show par: it => context {
    if not kuhn-para-on.get() or kuhn-para-nest.get() > 0 { it } else {
      kuhn-para.step()
      block(width: 100%, spacing: 1.15em * linestretch, {
        place(top + left, context text(weight: "bold")[\[#kuhn-para-label(kuhn-para.get().first())\]])
        it
      })
    }
  }

  show list: kuhn-unnumbered
  show enum: kuhn-unnumbered
  show terms: kuhn-unnumbered
  show table: kuhn-unnumbered
  show quote: kuhn-unnumbered
  show figure: kuhn-unnumbered

  set heading(numbering: sectionnumbering)
  show heading: set text(size: fontsize, weight: "bold")
  show heading: set block(above: 1.4em, below: 0.8em)
  // Each top-level heading sets the numbering for its section: off (and a
  // new page) for Claims and Abstract, on again for any section after them.
  show heading: it => {
    if kuhn-unnumbered-section(content-to-string(it.body)) {
      pagebreak(weak: true)
      kuhn-para-on.update(false)
    } else if it.level == 1 {
      kuhn-para-on.update(true)
    }
    upper(it)
  }

  show link: set text(fill: rgb(content-to-string(linkcolor))) if linkcolor != none
  show ref: set text(fill: rgb(content-to-string(citecolor))) if citecolor != none

  set list(spacing: 0.8em)
  set enum(spacing: 0.8em)

  if title != none {
    align(center, block(below: 1.5em)[
      #text(weight: "bold", size: fontsize)[#upper(title)]
      #if subtitle != none { linebreak(); text(weight: "bold")[#subtitle] }
    ])
  }
  doc
}
