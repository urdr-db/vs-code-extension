// XPath colours inside XSLT and Schematron attributes: the injections run
// with VS Code's own XML and XSL grammars, as VS Code runs them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import textmate from "vscode-textmate";
import oniguruma from "vscode-oniguruma";
import { encodeTokens, textTemplateTokens, TOKEN_TYPES, xpathTokens } from "../src/xpath-tokens.ts";
import { xslModule } from "../src/xsl-symbols.ts";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const FILES: Record<string, string> = {
  "text.xml": "test/fixtures/grammars/xml.tmLanguage.json",
  "text.xml.xsl": "test/fixtures/grammars/xsl.tmLanguage.json",
  "source.xpath": "syntaxes/xpath.tmLanguage.json",
  "xpath-attributes.injection.urdr": "syntaxes/xpath-attributes.injection.json",
  "xpath-avt.injection.urdr": "syntaxes/xpath-avt.injection.json",
  "xsl-tags.injection.urdr": "syntaxes/xsl-tags.injection.json",
};

async function registry() {
  const wasm = readFileSync(join(dirname(require.resolve("vscode-oniguruma")), "onig.wasm"));
  await oniguruma.loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength)).catch(() => undefined);
  // The injections as package.json gives them.
  const pkg = JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8"));
  const grammars: Array<{ scopeName: string; injectTo?: string[] }> = pkg.contributes.grammars;
  return new textmate.Registry({
    onigLib: Promise.resolve({
      createOnigScanner: (sources: string[]) => new oniguruma.OnigScanner(sources),
      createOnigString: (s: string) => new oniguruma.OnigString(s),
    }),
    loadGrammar: async (scope) => {
      const file = FILES[scope];
      return file ? textmate.parseRawGrammar(readFileSync(join(here, "..", file), "utf8"), file) : null;
    },
    getInjections: (scope) => grammars.filter((g) => g.injectTo?.includes(scope)).map((g) => g.scopeName),
  });
}

/** Each token's text with its innermost scope. */
async function tokens(scope: string, text: string): Promise<Array<[string, string]>> {
  const g = await (await registry()).loadGrammar(scope);
  assert.ok(g);
  let stack = textmate.INITIAL;
  const out: Array<[string, string]> = [];
  for (const line of text.split("\n")) {
    const r = g.tokenizeLine(line, stack);
    for (const t of r.tokens) {
      const s = line.slice(t.startIndex, t.endIndex);
      if (s.trim()) out.push([s, t.scopes[t.scopes.length - 1]!]);
    }
    stack = r.ruleStack;
  }
  return out;
}

const scopeOf = (ts: Array<[string, string]>, text: string, nth = 0) => ts.filter(([s]) => s === text)[nth]?.[1];

test("colours the XPath in XSLT attributes and attribute value templates", async () => {
  const ts = await tokens(
    "text.xml.xsl",
    `<xsl:template match="tei:p[@rend = 'i']">
  <xsl:if test="count($items) &gt; 2 and not(child::*) (: note :)">
    <a href="{$base}/{@n}.html" class="x{{y}}"><xsl:value-of select="if (. eq &quot;a&quot;) then f:x(.) else //div"/></a>
  </xsl:if>
</xsl:template>`,
  );
  assert.equal(scopeOf(ts, "@rend"), "entity.other.attribute-name.xpath");
  assert.equal(scopeOf(ts, "'"), "string.quoted.single.xpath");
  assert.equal(scopeOf(ts, "count"), "support.function.xpath");
  assert.equal(scopeOf(ts, "$items"), "variable.other.xpath");
  assert.equal(scopeOf(ts, "&gt;"), "constant.character.entity.xml");
  assert.equal(scopeOf(ts, "and"), "keyword.operator.xpath");
  assert.equal(scopeOf(ts, "child"), "keyword.other.axis.xpath");
  assert.equal(scopeOf(ts, "(:"), "comment.block.xpath");
  assert.equal(scopeOf(ts, "$base"), "variable.other.xpath");
  assert.equal(scopeOf(ts, "{{"), "constant.character.escape.xpath");
  assert.equal(scopeOf(ts, "if", 1), "keyword.operator.xpath");
  assert.equal(scopeOf(ts, "&quot;"), "string.quoted.double.xpath");
  // After a slash, div is an element name, not the operator.
  assert.equal(scopeOf(ts, "div"), "entity.name.tag.xpath");
  // Other attributes keep the XML colours.
  assert.equal(scopeOf(ts, '"', 0), "punctuation.definition.string.begin.xml");
});

test("colours Schematron tests in an XML file, and leaves TEI text alone", async () => {
  const ts = await tokens("text.xml", `<sch:assert test='@when castable as xs:date'>Dates</sch:assert><p rend="count(x)">and</p>`);
  assert.equal(scopeOf(ts, "@when"), "entity.other.attribute-name.xpath");
  assert.equal(scopeOf(ts, "castable"), "keyword.operator.xpath");
  assert.equal(scopeOf(ts, "count(x)"), "string.quoted.double.xml");
  // No value templates outside XSLT.
  const plain = await tokens("text.xml", `<a href="{$x}"/>`);
  assert.equal(scopeOf(plain, "{$x}"), "string.quoted.double.xml");
});

test("gives xsl: tags a colour of their own, and keeps the rest of the tag", async () => {
  const ts = await tokens(
    "text.xml.xsl",
    `<xsl:template match="p" mode='m'
    priority="2"><p class="a"><xsl:value-of select="$x"/></p><xsl:param name="n"></xsl:param></xsl:template>
<!-- <xsl:if> --><![CDATA[<xsl:if>]]>`,
  );
  const instructions = ts.filter(([, scope]) => scope === "keyword.control.xsl").map(([s]) => s);
  assert.deepEqual(instructions, ["template", "value-of", "param", "param", "template"].flatMap((name) => ["xsl:", name]));
  assert.equal(scopeOf(ts, "priority"), "entity.other.attribute-name.localname.xml");
  assert.equal(scopeOf(ts, "m"), "string.quoted.single.xml");
  assert.equal(scopeOf(ts, "$x"), "variable.other.xpath");
  assert.equal(scopeOf(ts, "p", 1), "entity.name.tag.localname.xml");
  // Other XML files keep their colours.
  const plain = await tokens("text.xml", `<xsl:if/>`);
  assert.ok(plain.every(([, scope]) => scope !== "keyword.control.xsl"));
});

test("colours an expression in text as the grammar colours it in an attribute", async () => {
  const pkg = JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8"));
  const scopes: Record<string, string[]> = pkg.contributes.semanticTokenScopes[0].scopes;
  assert.deepEqual(pkg.contributes.semanticTokenTypes.map((t: { id: string }) => t.id), [...TOKEN_TYPES]);
  assert.deepEqual(Object.keys(scopes), [...TOKEN_TYPES]);
  for (const expr of [
    "if (count($a/tei:p[@n = 'x']) ge 2) then f:x(1.5) => upper-case() else child::p/text()",
    "for $x in (1 to 3) return $x * 2 (: a (: nested :) note :)",
    "map { 'a': 1 }?a, element(p), été/@xml:id, $a.b-c/div div 2",
    "a &lt; b and @when castable as xs:date",
  ]) {
    const byGrammar = (await tokens("source.xpath", expr)).filter(([, scope]) => !/^(source|meta)/.test(scope));
    const own = xpathTokens(expr);
    // The grammar splits strings and comments into parts: compare what
    // colour each character that has one gets.
    const colours = (parts: Array<[string, string]>) => parts.map(([s, scope]) => `${s.trim()} ${scope}`);
    const simple = (scope: string) => !/^(string|comment)/.test(scope);
    assert.deepEqual(
      colours(own.map((t): [string, string] => [expr.slice(t.start, t.end), scopes[t.type]![0]!]).filter(([, s]) => simple(s))),
      colours(byGrammar.map(([s, scope]): [string, string] => [s, scope === "constant.character.entity.xml" ? "constant.character.escape.xpath" : scope]).filter(([, s]) => simple(s))),
      expr,
    );
    assert.equal(own.filter((t) => t.type === "xpathString").length > 0, byGrammar.some(([, s]) => s.startsWith("string")), expr);
  }
});

test("finds the expressions in text only where expand-text applies", () => {
  const text = `<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="3.0" expand-text="yes">
<xsl:template match="/"><p>{$a} {{b}} <!-- {$c} --> {string-join($d,
  '}')}</p><style xsl:expand-text="no">p { color: red }</style></xsl:template></xsl:stylesheet>`;
  const templates = xslModule(text).textTemplates!;
  assert.deepEqual(templates.map((t) => text.slice(t.start, t.end)), ["$a", "string-join($d,\n  '}')"]);
  const data = encodeTokens(text, textTemplateTokens(text, templates));
  // Read back as the client does.
  const lines = text.split("\n");
  let line = 0;
  let column = 0;
  const seen: string[] = [];
  for (let i = 0; i < data.length; i += 5) {
    column = data[i] ? data[i + 1]! : column + data[i + 1]!;
    line += data[i]!;
    seen.push(lines[line]!.slice(column, column + data[i + 2]!));
  }
  assert.deepEqual(seen, ["{", "$a", "}", "{", "string-join", "$d", "'}'", "}"]);
  const off = text.replace('expand-text="yes"', "");
  assert.deepEqual(xslModule(off).textTemplates, []);
});
