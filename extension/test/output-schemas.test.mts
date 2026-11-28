// The schemas of what a stylesheet writes: picked by the namespaces it
// writes in, TEI and HTML from schemas/, and suggested inside templates.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { builtins, outline } from "../src/core.ts";
import { loadFrom } from "../src/node.ts";
import { load } from "../src/code-nav.ts";
import { xslModule } from "../src/xsl-symbols.ts";
import { suggestXslt } from "../src/xsl-complete.ts";
import { normalizeOutline, outputNamespaces, outputSchemas, schemaHint, TEI_NS, XHTML_NS, type OutputSchema } from "../src/output-schemas.ts";
import { ODD_RNG } from "../src/odd.ts";
import type { Outline } from "../src/suggest.ts";

const here = dirname(fileURLToPath(import.meta.url));
loadFrom(join(here, "..", "wasm"));
const schemas = pathToFileURL(join(here, "..", "schemas")).href + "/";
const bundled = (f: string) => new URL(f, schemas).href;
const disk = (u: string) => readFile(fileURLToPath(u), "utf8").catch(() => undefined);

const cache = new Map<string, Outline>();
async function read(s: OutputSchema): Promise<Outline> {
  const k = JSON.stringify(s);
  if (!cache.has(k)) {
    const { answer } = await outline([s.hint], disk);
    assert.ok(answer.outline, answer.note);
    cache.set(k, normalizeOutline(answer.outline, s.namespace === "" ? XHTML_NS : undefined, s.as));
  }
  return cache.get(k)!;
}

const XSL = "http://www.w3.org/1999/XSL/Transform";

test("the namespaces a stylesheet writes in", () => {
  // TEI to HTML: TEI is read, not written, when exclude-result-prefixes leaves it out.
  assert.deepEqual(outputNamespaces(`<xsl:stylesheet xmlns:xsl="${XSL}" xmlns:tei="${TEI_NS}" xmlns="${XHTML_NS}" exclude-result-prefixes="tei"><xsl:template match="/"/></xsl:stylesheet>`), [XHTML_NS]);
  assert.deepEqual(outputNamespaces(`<xsl:stylesheet xmlns:xsl="${XSL}" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns="${TEI_NS}"/>`), [TEI_NS]);
  // HTML in no namespace: by the output method, or by the names used.
  assert.deepEqual(outputNamespaces(`<xsl:stylesheet xmlns:xsl="${XSL}"><xsl:output method="html"/><xsl:template match="/"/></xsl:stylesheet>`), [""]);
  assert.deepEqual(outputNamespaces(`<xsl:stylesheet xmlns:xsl="${XSL}"><xsl:output method="html"/><xsl:template match="/"><x/></xsl:template></xsl:stylesheet>`), [""]);
  assert.deepEqual(outputNamespaces(`<xsl:stylesheet xmlns:xsl="${XSL}"><xsl:template match="/"><div/></xsl:template></xsl:stylesheet>`), [""]);
  assert.deepEqual(outputNamespaces(`<xsl:stylesheet xmlns:xsl="${XSL}"><xsl:template match="/"><row/></xsl:template></xsl:stylesheet>`), []);
});

test("bundled schemas for TEI and HTML, the setting's own first", () => {
  const text = `<xsl:stylesheet xmlns:xsl="${XSL}" xmlns:tei="${TEI_NS}" xmlns:h="${XHTML_NS}" xmlns:d="urn:d"/>`;
  assert.deepEqual(outputSchemas(text, {}, bundled), [
    { namespace: TEI_NS, hint: { language: "rng", uri: bundled("tei_all.rng") } },
    { namespace: XHTML_NS, hint: { language: "rnc", uri: bundled("html5/xhtml5.rnc") } },
  ]);
  assert.deepEqual(outputSchemas(text, { [TEI_NS]: "file:///p/my.odd", "urn:d": "file:///p/d.xsd" }, bundled), [
    { namespace: TEI_NS, hint: { language: "rng", uri: `${ODD_RNG}file:///p/my.odd` } },
    { namespace: XHTML_NS, hint: { language: "rnc", uri: bundled("html5/xhtml5.rnc") } },
    { namespace: "urn:d", hint: { language: "xsd", uri: "file:///p/d.xsd" } },
  ]);
  assert.equal(schemaHint("file:///p/a.txt"), undefined);
});

/** The element labels suggested at `|` of a stylesheet. */
async function labels(marked: string): Promise<string[]> {
  const i = marked.indexOf("|");
  const text = marked.slice(0, i) + marked.slice(i + 1);
  const { answer } = await outline([{ language: "rnc", uri: bundled("xslt30.rnc") }], disk);
  const outputs = await Promise.all(outputSchemas(text, {}, bundled).map(read));
  const modules = await load("file:///s/main.xsl", text, async () => undefined, xslModule);
  return suggestXslt(modules, i, answer.outline!, builtins(), outputs).map((s) => s.suggestion.label);
}

test("TEI elements in a stylesheet that writes TEI, before any is used", async () => {
  const head = `<xsl:stylesheet version="3.0" xmlns:xsl="${XSL}" xmlns="${TEI_NS}">`;
  const top = await labels(`${head}<xsl:template match="/"><|</xsl:template></xsl:stylesheet>`);
  for (const n of ["xsl:apply-templates", "TEI", "persName", "div"]) assert.ok(top.includes(n), `${n} in template`);
  // Inside a TEI element: what TEI allows there, and the instructions.
  const inP = await labels(`${head}<xsl:template match="/"><p><|</p></xsl:template></xsl:stylesheet>`);
  for (const n of ["persName", "hi", "xsl:value-of"]) assert.ok(inP.includes(n), `${n} in p`);
  assert.ok(!inP.includes("teiHeader"), "no teiHeader in p");
  const attrs = await labels(`${head}<xsl:template match="/"><persName |</xsl:template></xsl:stylesheet>`);
  for (const n of ["ref", "xml:id", "xsl:use-attribute-sets"]) assert.ok(attrs.includes(n), `${n} on persName: ${attrs.slice(0, 20).join()}`);
});

test("HTML elements, also in no namespace", async () => {
  const xhtml = await labels(`<xsl:stylesheet version="3.0" xmlns:xsl="${XSL}" xmlns="${XHTML_NS}"><xsl:template match="/"><ul><|</ul></xsl:template></xsl:stylesheet>`);
  assert.ok(xhtml.includes("li") && xhtml.includes("xsl:for-each") && !xhtml.includes("td"), xhtml.join());
  const html = await labels(`<xsl:stylesheet version="3.0" xmlns:xsl="${XSL}"><xsl:output method="html"/><xsl:template match="/"><table><|</table></xsl:template></xsl:stylesheet>`);
  assert.ok(html.includes("tr") && html.includes("tbody") && !html.includes("li"), html.join());
});
