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
