// Format and Indent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { format } from "../src/format.ts";

const TEI = `<?xml version="1.0"?>
<!-- top --><TEI xmlns="http://www.tei-c.org/ns/1.0"><teiHeader><fileDesc><titleStmt><title>A <hi>t</hi></title></titleStmt></fileDesc></teiHeader>
<text><body><div type="letter"><p><hi>one</hi><hi>two</hi></p>
<p xml:space="preserve">  <hi> x </hi>  </p><lb/><!-- c --></div></body></text></TEI>
`;

test("indents elements that hold only elements, and keeps mixed content as written", () => {
  const mixed = (ns: string, local: string) => ns === "http://www.tei-c.org/ns/1.0" && ["p", "title"].includes(local);
  const out = format(TEI, { indent: "  ", mixed });
  assert.equal(
    out,
    `<?xml version="1.0"?>
<!-- top -->
<TEI xmlns="http://www.tei-c.org/ns/1.0">
  <teiHeader>
    <fileDesc>
      <titleStmt>
        <title>A <hi>t</hi></title>
      </titleStmt>
    </fileDesc>
  </teiHeader>
  <text>
    <body>
      <div type="letter">
        <p><hi>one</hi><hi>two</hi></p>
        <p xml:space="preserve">  <hi> x </hi>  </p>
        <lb/>
        <!-- c -->
      </div>
    </body>
  </text>
</TEI>
`,
  );
  // Formatting again changes nothing.
  assert.equal(format(out!, { indent: "  ", mixed }), out);
});

test("without a schema, only an element holding text is kept as written", () => {
  const out = format(`<r><p><hi>a</hi><hi>b</hi></p><q>x <hi>y</hi></q></r>`, { indent: "\t" });
  assert.equal(out, "<r>\n\t<p>\n\t\t<hi>a</hi>\n\t\t<hi>b</hi>\n\t</p>\n\t<q>x <hi>y</hi></q>\n</r>");
});

test("keeps xsl:text and CDATA, and moves the lines of what it keeps", () => {
  const xsl = `<x:stylesheet xmlns:x="http://www.w3.org/1999/XSL/Transform"><x:template><x:text>
</x:text><b><x:value-of select="."/></b></x:template></x:stylesheet>`;
  assert.equal(
    format(xsl, { indent: "  " }),
    `<x:stylesheet xmlns:x="http://www.w3.org/1999/XSL/Transform">\n  <x:template>\n    <x:text>\n</x:text>\n    <b>\n      <x:value-of select="."/>\n    </b>\n  </x:template>\n</x:stylesheet>`,
  );
  assert.equal(format(`<r>\n<p>a\nb</p>\n</r>`, { indent: "  " }), `<r>\n  <p>a\n  b</p>\n</r>`);
  assert.equal(format(`<r><s><![CDATA[a\nb]]></s></r>`, { indent: "  " }), `<r>\n  <s><![CDATA[a\nb]]></s>\n</r>`);
  assert.equal(format(`﻿<r>\r\n<a/></r>\r\n`, { indent: " " }), `﻿<r>\r\n <a/>\r\n</r>\r\n`);
});

test("leaves a document whose tags don't match", () => {
  assert.equal(format(`<a><b></a>`, { indent: " " }), undefined);
  assert.equal(format(`<a><b x="1"</a>`, { indent: " " }), undefined);
  assert.equal(format(`<a/>text`, { indent: " " }), undefined);
});

test("tidies tags, also inside text, and never changes the text", () => {
  // A TEI paragraph written on one line: its text and inline markup stay
  // on that line; only the spacing inside its tags changes.
  const mixed = (ns: string, local: string) => ns === "http://www.tei-c.org/ns/1.0" && ["p", "abbr", "expan"].includes(local);
  const tei = `<TEI   xmlns="http://www.tei-c.org/ns/1.0" ><text ><body>
  <p>dsdas<abbr></abbr><choice><abbr>dsadsdasd</abbr><expan></expan></choice> <abbr  type = 'x' >ds</abbr > d</p></body></text></TEI>`;
  const out = format(tei, { indent: "  ", mixed });
  assert.equal(
    out,
    `<TEI xmlns="http://www.tei-c.org/ns/1.0">
  <text>
    <body>
      <p>dsdas<abbr></abbr><choice><abbr>dsadsdasd</abbr><expan></expan></choice> <abbr type="x">ds</abbr> d</p>
    </body>
  </text>
</TEI>`,
  );
  assert.equal(format(out!, { indent: "  ", mixed }), out);
});

test("keeps one attribute per line where a tag was written over lines, and single quotes only around a double quote", () => {
  const out = format(`<root>\n  <a x='1'\n       y = "2"  z='say "hi"'/>\n  <b   />\n</root>\n`, { indent: "  " });
  assert.equal(out, `<root>\n  <a x="1"\n     y="2"\n     z='say "hi"'/>\n  <b/>\n</root>\n`);
  assert.equal(format(`<r>\r\n<a  x="1"\r\n y="2"/></r>`, { indent: "\t" }), `<r>\r\n\t<a x="1"\r\n\t   y="2"/>\r\n</r>`);
  // Values are never changed, even where they span lines.
  assert.equal(format(`<r><a x="one\n   two"/></r>`, { indent: " " }), `<r>\n <a x="one\n   two"/>\n</r>`);
});

test("keeps a blank line between elements, several as one", () => {
  assert.equal(format(`<r>\n\n<a/>\n\n\n\n<b/><c/>\n\n</r>`, { indent: "  " }), `<r>\n  <a/>\n\n  <b/>\n  <c/>\n</r>`);
  assert.equal(format(`<?xml version="1.0"?>\n\n<r/>`, { indent: "  " }), `<?xml version="1.0"?>\n\n<r/>`);
});
