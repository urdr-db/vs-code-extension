# Schemas that ship with the extension

## `xslt30.rnc`

The RELAX NG schema (compact syntax) for XSLT 3.0 stylesheets by Mohamed
Zergaoui (Innovimax), as the W3C publishes it with the XSLT 3.0
specification: `specifications/xslt-30/src/schema-for-xslt30.rnc` in
[w3c/qtspecs](https://github.com/w3c/qtspecs), read on 28 November 2026
(SHA-256 `3aa2ecb6df74eaf23b0b04ef1e572f52e17bb8a7e2d165c065aea2835fe48ca0`). It is under the BSD 3-clause licence written at its
top, and is unchanged.

The extension suggests `xsl:` elements, attributes and values from it
in stylesheets (`src/xsl-complete.ts`). It is not used to check
stylesheets: Urðr's XSLT engine does that. The W3C's XSD 1.1 schema for
XSLT 3.0 uses assertions, which the schema outline does not read
offline.

To update it, copy a newer `schema-for-xslt30.rnc` from the same place.

## `tei_all.rng` and `tei_all.odd`

The TEI `tei_all` customisation (`tei_all.odd`, from the TEI P5
Exemplars) compiled to RELAX NG with the TEI stylesheets and TEI P5
source in `tei-stylesheets/` (TEI P5 4.12.0), by
`scripts/tei-all.mts`. © the TEI Consortium, under the BSD 2-clause
licence or CC BY 3.0. Stylesheets that write TEI get its elements as
suggestions (`src/output-schemas.ts`). Run the script again after
updating `tei-stylesheets/`.

## `html5/`

The HTML schema of the [Nu Html Checker](https://github.com/validator/validator)
(`schema/html5`, the XHTML flavour: `xhtml5.rnc` and the files it
includes), read on 28 November 2026, under the MIT licence in
`html5/LICENSE`. Changed in one way: the checker's own datatypes
(`http://whattf.org/datatype-draft`) are read as plain strings, since
the schema outline knows only the XSD and RELAX NG datatypes and
suggestions need only names and listed values. `scripts/html5-schema.mjs`
copies and changes them; run it again to update. Stylesheets that write
HTML, in the XHTML namespace or in none, get its elements as
suggestions.
