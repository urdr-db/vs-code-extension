// Suggestions in XSLT stylesheets: xsl: names from the XSLT 3.0 schema
// that ships with the extension, the literal result elements the
// stylesheet uses, and in XPath functions, variables, templates and modes.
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
import type { Outline } from "../src/suggest.ts";

const here = dirname(fileURLToPath(import.meta.url));
loadFrom(join(here, "..", "wasm"));
const schemaUri = pathToFileURL(join(here, "..", "schemas", "xslt30.rnc")).href;
let schema: Outline | undefined;
async function xslt(): Promise<Outline> {
  if (!schema) {
    const { answer } = await outline([{ language: "rnc", uri: schemaUri }], (u) => readFile(fileURLToPath(u), "utf8").catch(() => undefined));
    assert.ok(answer.outline, answer.note);
    schema = answer.outline;
  }
  return schema;
}

const LIB = `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:f="urn:f">
  <xsl:param name="lang" select="'en'"/>
  <xsl:function name="f:title"><xsl:param name="n"/><xsl:sequence select="$n"/></xsl:function>
  <xsl:template name="footer"/>
</xsl:stylesheet>`;
const files: Record<string, string> = { "file:///s/lib.xsl": LIB };

/** The labels suggested at `|` of a stylesheet. */
async function labels(marked: string): Promise<string[]> {
  const i = marked.indexOf("|");
  const text = marked.slice(0, i) + marked.slice(i + 1);
  const modules = await load("file:///s/main.xsl", text, async (u) => files[u], xslModule);
  return suggestXslt(modules, i, await xslt(), builtins()).map((s) => s.suggestion.label);
}

const HEAD = `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:f="urn:f">
  <xsl:include href="lib.xsl"/>
  <xsl:variable name="title" select="'T'"/>
`;

test("top-level xsl: elements under the stylesheet", async () => {
  const got = await labels(`${HEAD}<|`);
  for (const n of ["xsl:template", "xsl:function", "xsl:variable", "xsl:output", "xsl:key"]) assert.ok(got.includes(n), `${n} in ${got.join()}`);
  assert.ok(!got.includes("xsl:value-of"), "instructions are not top-level");
});

test("instructions and the stylesheet's literal result elements inside a template", async () => {
  const got = await labels(`${HEAD}<xsl:template match="/"><html><body/></html></xsl:template>
  <xsl:template match="p"><|</xsl:template></xsl:stylesheet>`);
  for (const n of ["xsl:apply-templates", "xsl:value-of", "xsl:for-each", "html", "body"]) assert.ok(got.includes(n), `${n} in ${got.join()}`);
  // Inside a literal result element too.
  const inside = await labels(`${HEAD}<xsl:template match="/"><html><|</html></xsl:template></xsl:stylesheet>`);
  assert.ok(inside.includes("xsl:apply-templates") && inside.includes("html"), inside.join());
});

test("an instruction's attributes, without the shadow attributes", async () => {
  const got = await labels(`${HEAD}<xsl:template match="/"><xsl:apply-templates |`);
  assert.ok(got.includes("select") && got.includes("mode"), got.join());
  assert.ok(!got.some((l) => l.startsWith("_")), got.join());
});

test("functions in select, test and match, and in attribute value templates", async () => {
  const sel = await labels(`${HEAD}<xsl:template match="/"><xsl:value-of select="con|`);
  assert.ok(sel.includes("concat") && sel.includes("count"), sel.join());
  assert.ok((await labels(`${HEAD}<xsl:template match="/"><xsl:if test="curr|`)).includes("current-group"));
  assert.ok((await labels(`${HEAD}<xsl:template match="item[k|`)).includes("key"));
  assert.ok((await labels(`${HEAD}<xsl:template match="/"><a href="{f:|`)).includes("f:title"));
  // Not in strings, nor after @.
  assert.deepEqual(await labels(`${HEAD}<xsl:template match="/"><xsl:value-of select="'con|`), []);
  assert.deepEqual(await labels(`${HEAD}<xsl:template match="/"><xsl:value-of select="@con|`), []);
});

test("variables and parameters in scope, also those included", async () => {
  const got = await labels(`${HEAD}<xsl:template match="/"><xsl:param name="p"/><xsl:variable name="v" select="1"/><xsl:value-of select="$|`);
  assert.deepEqual(got.slice(0, 2), ["$v", "$p"]);
  assert.ok(got.includes("$title") && got.includes("$lang"), got.join());
  // A template's local variable is gone in the next template.
  const next = await labels(`${HEAD}<xsl:template match="a"><xsl:variable name="v" select="1"/></xsl:template><xsl:template match="b"><xsl:value-of select="$|`);
  assert.ok(!next.includes("$v"), next.join());
});

test("template and mode names", async () => {
  assert.deepEqual(await labels(`${HEAD}<xsl:template match="/"><xsl:call-template name="|`), ["footer"]);
  const modes = await labels(`${HEAD}<xsl:template match="a" mode="toc"/><xsl:template match="/"><xsl:apply-templates mode="|`);
  assert.ok(modes.includes("toc") && modes.includes("#current"), modes.join());
});
