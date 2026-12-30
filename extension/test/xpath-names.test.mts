// Element and attribute names in a stylesheet's XPath: suggested from the
// schema of the documents it reads, explained, and checked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { load, type Loaded } from "../src/code-nav.ts";
import { builtins, outline } from "../src/core.ts";
import { readDocs } from "../src/docs.ts";
import { loadFrom } from "../src/node.ts";
import { inputSchemas, normalizeOutline, TEI_NS, XHTML_NS } from "../src/output-schemas.ts";
import { Index } from "../src/suggest.ts";
import { hoverName, nameTests, readNamespaces, unknownNames, type Inputs } from "../src/xpath-names.ts";
import { suggestXslt } from "../src/xsl-complete.ts";
import { xslModule } from "../src/xsl-symbols.ts";

const extension = join(dirname(fileURLToPath(import.meta.url)), "..");
loadFrom(join(extension, "wasm"));

let tei: Promise<Inputs> | undefined;
const inputs = (): Promise<Inputs> =>
  (tei ??= outline([{ language: "rng", uri: pathToFileURL(join(extension, "schemas", "tei_all.rng")).href }], (u) => readFile(fileURLToPath(u), "utf8").catch(() => undefined)).then(({ answer, files }) => {
    assert.ok(answer.outline, answer.note);
    return new Map([[TEI_NS, new Index(normalizeOutline(answer.outline), readDocs(Object.values(files)))]]);
  }));

const head = (attributes: string) => `<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:tei="${TEI_NS}" xmlns:xs="http://www.w3.org/2001/XMLSchema" version="3.0" expand-text="yes" ${attributes}>\n`;
const parse = (text: string): Promise<Loaded[]> => load("file:///x/a.xsl", text, async () => undefined, xslModule);

/** The names suggested at `¦`, those that fit there and the rest. */
async function names(body: string, attributes = "", schemas?: Inputs) {
  const marked = head(attributes) + body;
  const offset = marked.indexOf("¦");
  const ms = await parse(marked.replace("¦", ""));
  const all = suggestXslt(ms, offset, undefined, builtins(), [], undefined, schemas ?? (await inputs())).map((x) => x.suggestion as { label: string; kind: string; rank: number; start: number });
  const of = (kind: string, rank: number) => all.filter((s) => s.kind === kind && s.rank === rank).map((s) => s.label);
  return { fits: of("element", 0), others: of("element", 1), attributes: of("attribute", 0), otherAttributes: of("attribute", 1), functions: of("function", 2), start: all[0]?.start, offset };
}

test("suggests what may stand under the step before", async () => {
  const app = await names(`<xsl:template match="/"><xsl:value-of select="tei:app/¦"/></xsl:template>`);
  assert.ok(app.fits.includes("tei:lem") && app.fits.includes("tei:rdg"), app.fits.join());
  assert.ok(!app.fits.includes("tei:teiHeader") && app.others.includes("tei:teiHeader"));
  assert.ok(app.functions.includes("string"));
  // Past predicates, in a tag still being written, and part of a name.
  for (const body of [`<xsl:value-of select="//tei:app[@n = ']'][1]/¦`, `<xsl:if test="$x/tei:app/tei:l¦`, `<p>{tei:app/¦`, `<p class="{tei:app/¦}"/>`, `<xsl:value-of select="count(tei:app/(¦))"/>`, `<xsl:value-of select="tei:app[¦]"/>`, `<xsl:value-of select="tei:app[not(¦)]"/>`]) {
    const got = await names(`<xsl:template match="/">${body}`);
    assert.ok(got.fits.includes("tei:lem") && !got.fits.includes("tei:teiHeader"), `${body}: ${got.fits.join()}`);
  }
  assert.ok((await names(`<xsl:template match="/¦"/>`)).fits.includes("tei:TEI"));
  assert.ok((await names(`<xsl:template match="tei:pers¦"/>`)).others.includes("tei:persName"));
});

test("knows the context from the template or loop around", async () => {
  const fits = async (body: string) => (await names(body)).fits;
  assert.ok((await fits(`<xsl:template match="tei:app"><xsl:apply-templates select="¦"/>`)).includes("tei:lem"));
  assert.ok((await fits(`<xsl:template match="tei:p | tei:body/tei:app"><xsl:if test="1"><b>{¦}</b></xsl:if></xsl:template>`)).includes("tei:lem"));
  assert.ok((await fits(`<xsl:template match="tei:p"><xsl:for-each select="//tei:app"><xsl:value-of select="./¦"/>`)).includes("tei:lem"));
  assert.ok((await fits(`<xsl:template match="tei:p"><xsl:for-each-group select="tei:app" group-by="¦"/>`)).includes("tei:lem"));
  assert.ok((await fits(`<xsl:template match="tei:p"><xsl:apply-templates select="tei:app"><xsl:sort select="¦"/></xsl:apply-templates>`)).includes("tei:lem"));
  // Not known: a function's body, or a loop over anything.
  assert.deepEqual(await fits(`<xsl:function name="tei:f"><xsl:sequence select="¦"/></xsl:function>`), []);
  assert.deepEqual(await fits(`<xsl:template match="tei:app"><xsl:for-each select="$x"><xsl:value-of select="¦"/>`), []);
});

test("suggests attributes after @, those of the element first", async () => {
  const at = await names(`<xsl:template match="tei:ref"><a href="{@¦}"/></xsl:template>`);
  assert.ok(at.attributes.includes("target") && at.attributes.includes("xml:id"));
  assert.ok(!at.attributes.includes("lemma") && at.otherAttributes.includes("lemma"));
  assert.equal(at.start, at.offset);
  assert.deepEqual([at.fits, at.functions], [[], []]);
  assert.ok((await names(`<xsl:template match="tei:p[tei:ref/attribute::t¦]"/>`)).attributes.includes("target"));
});

test("offers no names where none can stand, and writes them as the stylesheet does", async () => {
  for (const body of [`<xsl:value-of select="tei:p ¦"/>`, `<xsl:value-of select="$¦"/>`, `<xsl:value-of select="'¦'"/>`, `<xsl:value-of select="$m?¦"/>`, `<xsl:value-of select="count(*)¦"/>`]) {
    const got = await names(`<xsl:template match="tei:app">${body}</xsl:template>`);
    assert.deepEqual([got.fits, got.others, got.attributes], [[], [], []], body);
  }
  const plain = await names(`<xsl:template match="app/¦"/>`, `xpath-default-namespace="${TEI_NS}"`);
  assert.ok(plain.fits.includes("lem"));
  // Without a schema, the names the stylesheet itself uses.
  const own = await names(`<xsl:template match="record/title"/><xsl:template match="ti¦"/>`, "", new Map());
  assert.deepEqual(own.others, ["record", "title"]);
});

test("picks the schemas of what is read", async () => {
  const bundled = (f: string) => `ext:/${f}`;
  const [m] = await parse(`${head(`xmlns="urn:out" xmlns:my="urn:my"`)}<xsl:template match="tei:p"/></xsl:stylesheet>`);
  const namespaces = readNamespaces(m!);
  assert.ok(namespaces.has(TEI_NS) && namespaces.has("urn:my") && !namespaces.has("urn:out"));
  assert.deepEqual(inputSchemas(namespaces, { "urn:my": "file:///my.rng" }, bundled).map((s) => [s.namespace, s.hint.uri]), [[TEI_NS, "ext:/tei_all.rng"], ["urn:my", "file:///my.rng"]]);
  assert.deepEqual(inputSchemas([XHTML_NS, TEI_NS], { [TEI_NS]: "file:///p.odd" }, bundled).map((s) => s.hint.uri), ["ext:/html5/xhtml5.rnc", "urdr-odd:rng:file:///p.odd"]);
});

test("explains a name", async () => {
  const text = `${head("")}<xsl:template match="tei:persName[@ref]"/></xsl:stylesheet>`;
  const [m] = await parse(text);
  assert.match(hoverName(m!, text.indexOf("persName"), await inputs())!.markdown, /\*\*<tei:persName>\*\*[\s\S]*personal name[\s\S]*Attributes: /);
  assert.match(hoverName(m!, text.indexOf("ref]") + 1, await inputs())!.markdown, /\*\*@ref\*\* on <persName>/);
});

const unknown = async (body: string, attributes = "") => unknownNames(await parse(`${head(attributes)}${body}</xsl:stylesheet>`), await inputs()).map((p) => p.message);

test("marks names the schema lacks, with the one likely meant", async () => {
  assert.deepEqual(await unknown(`<xsl:template match="tei:persname[@reff]"><a href="{tei:ref/@tagret}">{tei:nonsense}</a></xsl:template>`), [
    "The TEI schema has no element tei:persname. Did you mean tei:persName?",
    "The TEI schema has no attribute tagret. Did you mean target?",
    "The TEI schema has no element tei:nonsense.",
  ]);
  assert.deepEqual(await unknown(`<xsl:template match="p/persname"/>`, `xpath-default-namespace="${TEI_NS}"`), ["The TEI schema has no element persname. Did you mean persName?"]);
});

test("leaves alone what is right, not a name, or made by the stylesheet", async () => {
  for (const body of [
    `<xsl:template match="tei:div//tei:p[@xml:id][@n]/text()"/>`,
    `<xsl:template match="/">{//*:foo, //tei:*, @tei:foo, $m?foo, Q{urn:x}foo, processing-instruction(foo), 'tei:foo' (: tei:foo :)}</xsl:template>`,
    `<xsl:template match="/">{$x instance of element(tei:p), tei:foo(1), tei:foo#1, foo, $tei:foo}</xsl:template>`,
    `<xsl:template match="/"><xsl:variable name="t"><tei:entry2/></xsl:variable>{$t/tei:entry2/@anything}<xsl:element name="tei:entry3"/>{$t/tei:entry3}</xsl:template>`,
    `<xsl:template match="tei:p"><xsl:attribute name="mark" select="1"/>{tei:hi/@mark}</xsl:template>`,
    // Whose attribute it is can't be told.
    `<xsl:template match="/">{$x/@foo, */@foo, @foo}</xsl:template>`,
  ]) assert.deepEqual(await unknown(body), [], body);
  const [m] = await parse(`${head("")}<xsl:template match="tei:p[@n]" priority="1"/></xsl:stylesheet>`);
  assert.deepEqual(nameTests(m!).map((t) => [t.name[1], t.attribute]), [["p", false], ["n", true]]);
});
