// Quick fixes for names in stylesheets: the name likely meant, a
// declaration for what is missing, and removing what nothing uses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { load, type Loaded } from "../src/code-nav.ts";
import { builtins, check } from "../src/core.ts";
import type { Fix } from "../src/fixes.ts";
import { loadFrom } from "../src/node.ts";
import { xslFixes } from "../src/xsl-fixes.ts";
import { undefinedNames, unusedNames } from "../src/xsl-lint.ts";
import { xslModule } from "../src/xsl-symbols.ts";

loadFrom(join(dirname(fileURLToPath(import.meta.url)), "..", "wasm"));

const URI = "file:///x/a.xsl";
const sheet = (body: string) => `<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:f="urn:f" xmlns:math="http://www.w3.org/2005/xpath-functions/math" version="3.0" expand-text="yes">
  <xsl:output method="xml"/>

  <!-- All of it. -->
${body}
</xsl:stylesheet>
`;
const read = (text: string, files: Record<string, string> = {}): Promise<Loaded[]> => load(URI, text, async (u) => files[u], xslModule);

/** `text` with a fix applied. */
function apply(text: string, fix: Fix): string {
  return [...fix.edits].sort((a, b) => b.start - a.start).reduce((t, e) => t.slice(0, e.start) + e.text + t.slice(e.end), text);
}
async function fixes(text: string, files: Record<string, string> = {}): Promise<Fix[]> {
  const ms = await read(text, files);
  return [...(await undefinedNames(ms, builtins())), ...unusedNames(ms[0]!)].flatMap((p) => xslFixes(ms[0]!, p));
}
/** The body once the fix `title` is applied. The result must have no
 * problem left. */
async function fixed(body: string, title: string): Promise<string> {
  const text = sheet(body);
  const all = await fixes(text);
  const fix = all.find((f) => f.title === title);
  assert.ok(fix, `${title} is not among: ${all.map((f) => f.title).join("; ")}`);
  const after = apply(text, fix);
  assert.deepEqual((await undefinedNames(await read(after), builtins())).map((p) => p.message), [], after);
  assert.deepEqual((await check("xslt", URI, after, async () => undefined, {})).problems, [], after);
  return after.slice(after.indexOf("  <xsl:output"), after.lastIndexOf("\n</xsl:stylesheet>"));
}
const HEAD = `  <xsl:output method="xml"/>\n\n  <!-- All of it. -->\n`;

test("changes a name to the one likely meant", async () => {
  const lib = `  <xsl:variable name="title" select="1"/><xsl:function name="f:twice"><xsl:param name="n"/>{$n}</xsl:function><xsl:template name="footer"/><xsl:key name="ids" match="*" use="@id"/><xsl:attribute-set name="wide"/>`;
  for (const [wrong, title, right] of [
    [`{$titel}`, "Change to $title", `{$title}`],
    [`{f:twise(1)}`, "Change to f:twice", `{f:twice(1)}`],
    [`{twice(1)}`, "Change to f:twice", `{f:twice(1)}`],
    [`{substrng('a', 1)}`, "Change to substring", `{substring('a', 1)}`],
    [`{math:sqtr(4)}`, "Change to math:sqrt", `{math:sqrt(4)}`],
    [`{f:upper-case('a')}`, "Change to upper-case", `{upper-case('a')}`],
    [`<xsl:call-template name="foter"/>`, "Change to footer", `<xsl:call-template name="footer"/>`],
    [`{key('Ids', 1)}`, "Change to ids", `{key('ids', 1)}`],
    [`<a xsl:use-attribute-sets="wdie"/>`, "Change to wide", `<a xsl:use-attribute-sets="wide"/>`],
    [`<xsl:variable name="chapter" select="1"/>{$chaptr}`, "Change to $chapter", `<xsl:variable name="chapter" select="1"/>{$chapter}`],
  ] as const) {
    const body = (inner: string) => `${lib}<xsl:template match="/">${inner}</xsl:template>`;
    assert.equal(await fixed(body(wrong), title), HEAD + body(right));
  }
});

test("the warning says what was likely meant, when something is", async () => {
  const messages = async (inner: string) => (await undefinedNames(await read(sheet(`<xsl:variable name="title" select="1"/><xsl:function name="f:twice"><xsl:param name="n"/>{$n}</xsl:function><xsl:template match="/">${inner}</xsl:template>`)), builtins())).map((p) => p.message);
  assert.deepEqual(await messages(`{$titel}{$other}{f:twise(1)}{f:twise(1, 2)}{substrng('a', 1)}`), [
    "No variable or parameter $titel is declared. Did you mean $title?",
    "No variable or parameter $other is declared.",
    "No function f:twise() is declared. Did you mean f:twice()?",
    "No function f:twise() is declared.",
    "XPath and XSLT have no function substrng(). Did you mean substring()?",
  ]);
  // Not one that can't be seen there.
  assert.deepEqual(await messages(`<xsl:if test="1"><xsl:variable name="chapter" select="1"/>{$chapter}</xsl:if>{$chaptr}`), ["No variable or parameter $chaptr is declared."]);
});

test("declares a variable before the instruction that uses it", async () => {
  const here = (body: string) => fixed(body, "Declare the variable $x here");
  const x = `<xsl:variable name="x" select="()"/>`;
  assert.equal(
    await here(`  <xsl:template match="/">\n    <p>\n      <xsl:value-of select="$x"/>\n    </p>\n  </xsl:template>`),
    `${HEAD}  <xsl:template match="/">\n    <p>\n      ${x}\n      <xsl:value-of select="$x"/>\n    </p>\n  </xsl:template>`,
  );
  // Not between the branches of a choice, before a sort, or in a call.
  for (const inner of [
    `<xsl:choose><xsl:when test="$x">1</xsl:when><xsl:otherwise>2</xsl:otherwise></xsl:choose>`,
    `<xsl:for-each select="*"><xsl:sort select="$x"/>1</xsl:for-each>`,
    `<xsl:apply-templates><xsl:with-param name="a" select="$x"/></xsl:apply-templates>`,
    `<xsl:iterate select="*"><xsl:param name="a" select="$x"/>{$a}</xsl:iterate>`,
    `<a b="{$x}"/>`,
  ]) assert.equal(await here(`<xsl:template match="/">${inner}</xsl:template>`), `${HEAD}<xsl:template match="/">${x}${inner}</xsl:template>`);
  // Text right inside the template, after its parameters.
  assert.equal(await here(`<xsl:template match="/"><xsl:param name="p"/>{$p, $x}</xsl:template>`), `${HEAD}<xsl:template match="/"><xsl:param name="p"/>${x}{$p, $x}</xsl:template>`);
  assert.equal(await here(`  <xsl:template match="/">\n    {$x}\n  </xsl:template>`), `${HEAD}  <xsl:template match="/">\n    ${x}\n    {$x}\n  </xsl:template>`);
});

test("declares a parameter, or a global, above the templates", async () => {
  const body = `  <xsl:template match="/">\n    <xsl:param name="p"/>\n    <a>{$p, $x}</a>\n  </xsl:template>`;
  assert.equal(await fixed(body, "Add the parameter $x to this template"), HEAD + body.replace(`"p"/>`, `"p"/>\n    <xsl:param name="x"/>`));
  const global = (d: string) => (HEAD + body).replace(`"xml"/>`, `"xml"/>\n  ${d}`);
  assert.equal(await fixed(body, "Declare the global variable $x"), global(`<xsl:variable name="x" select="()"/>`));
  assert.equal(await fixed(body, "Declare the stylesheet parameter $x"), global(`<xsl:param name="x"/>`));
  // Used where only a global can be seen.
  const titles = async (b: string) => (await fixes(sheet(b))).map((f) => f.title);
  const globals = ["Declare the global variable $x", "Declare the stylesheet parameter $x"];
  assert.deepEqual(await titles(`<xsl:variable name="y" select="$x"/>`), globals);
  assert.deepEqual(await titles(`<xsl:template match="p[$x]"/>`), globals);
  assert.deepEqual(await titles(`<xsl:template match="/"><xsl:param name="a" select="$x"/>{$a}</xsl:template>`), globals);
});

test("creates the template or function that is called", async () => {
  const call = `  <xsl:template match="/">\n    <xsl:call-template name="foot">\n      <xsl:with-param name="page" select="1"/>\n    </xsl:call-template>\n  </xsl:template>`;
  assert.equal(await fixed(call, "Create the template foot"), `${HEAD}${call}\n\n  <xsl:template name="foot">\n    <xsl:param name="page"/>\n  </xsl:template>`);
  const f = (inner: string) => `  <xsl:function name="f:a"/>\n  <xsl:template match="/"><xsl:variable name="t" select="1"/>${inner}</xsl:template>`;
  assert.equal(await fixed(f(`{f:new($t)}`), "Create the function f:new() with 1 parameter"), `${HEAD}${f(`{f:new($t)}`)}\n\n  <xsl:function name="f:new">\n    <xsl:param name="t"/>\n  </xsl:function>`);
  assert.equal(await fixed(f(`{$t => f:new(2)}`), "Create the function f:new() with 2 parameters"), `${HEAD}${f(`{$t => f:new(2)}`)}\n\n  <xsl:function name="f:new">\n    <xsl:param name="arg1"/>\n    <xsl:param name="arg2"/>\n  </xsl:function>`);
  // Nothing can be declared for a function of XPath's own.
  assert.deepEqual(await fixes(sheet(`<xsl:template match="/">{nonsense-here(1)}{math:nonsense()}</xsl:template>`)), []);
});

test("keeps the file's line ends and its prefix for XSLT", async () => {
  const text = `<t:stylesheet xmlns:t="http://www.w3.org/1999/XSL/Transform" version="3.0">\r\n\t<t:template match="/">\r\n\t\t<t:value-of select="$x"/>\r\n\t</t:template>\r\n</t:stylesheet>`;
  const all = await fixes(text);
  assert.ok(apply(text, all[0]!).includes(`>\r\n\t\t<t:variable name="x" select="()"/>\r\n\t\t<t:value-of`));
  assert.ok(apply(text, all.find((f) => f.title.includes("global"))!).includes(`version="3.0">\r\n\t<t:variable name="x" select="()"/>\r\n\t<t:template`));
});

test("removes a variable or parameter nothing uses, unless a call names it", async () => {
  assert.equal(
    await fixed(`  <xsl:template match="/">\n    <xsl:variable name="a">\n      <b/>\n    </xsl:variable>\n    <c/>\n  </xsl:template>`, "Remove the unused variable $a"),
    `${HEAD}  <xsl:template match="/">\n    <c/>\n  </xsl:template>`,
  );
  assert.equal(await fixed(`<xsl:template name="t"><xsl:param name="a"/><c/></xsl:template>`, "Remove the unused parameter $a"), `${HEAD}<xsl:template name="t"><c/></xsl:template>`);
  assert.deepEqual(await fixes(sheet(`<xsl:template name="t"><xsl:param name="a"/></xsl:template><xsl:template match="/"><xsl:call-template name="t"><xsl:with-param name="a" select="1"/></xsl:call-template></xsl:template>`)), []);
  assert.deepEqual(await fixes(sheet(`<xsl:function name="f:x"><xsl:param name="a"/></xsl:function>`)), []);
  // A call in a stylesheet that includes this one.
  const part = sheet(`<xsl:template name="t"><xsl:param name="a"/></xsl:template>`);
  const main = sheet(`<xsl:include href="a.xsl"/><xsl:template match="/"><xsl:call-template name="t"><xsl:with-param name="a" select="1"/></xsl:call-template></xsl:template>`);
  const [here] = await read(part);
  const users = await load("file:///x/main.xsl", main, async () => part, xslModule);
  assert.equal(xslFixes(here!, unusedNames(here!)[0]!).length, 1);
  assert.deepEqual(xslFixes(here!, unusedNames(here!)[0]!, [here!, ...users]), []);
});
