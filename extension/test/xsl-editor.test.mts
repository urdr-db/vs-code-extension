// Hovers, argument hints, renaming and the warnings on names in XSLT.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { load, type Loaded } from "../src/code-nav.ts";
import { builtins, check, outline } from "../src/core.ts";
import { builtinDoc, documented, xsltFunction } from "../src/function-docs.ts";
import { includersOf, problemsInUse } from "../src/includers.ts";
import { loadFrom } from "../src/node.ts";
import { suggestXslt, XSLT_FUNCTIONS } from "../src/xsl-complete.ts";
import { XSL_ELEMENTS } from "../src/xsl-docs.ts";
import { hoverXslt, openCall, signatureHelp } from "../src/xsl-hover.ts";
import { undefinedNames, unusedNames } from "../src/xsl-lint.ts";
import { renameEdits, RenameError, renameRange } from "../src/xsl-rename.ts";
import { xslModule } from "../src/xsl-symbols.ts";

const extension = join(dirname(fileURLToPath(import.meta.url)), "..");
loadFrom(join(extension, "wasm"));

const sheet = (body: string, attributes = "") =>
  `<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:f="urn:f" xmlns:map="http://www.w3.org/2005/xpath-functions/map" version="3.0" expand-text="yes" ${attributes}>\n${body}\n</xsl:stylesheet>`;

type Files = Record<string, string>;
const modules = (files: Files, uri: string): Promise<Loaded[]> => load(uri, files[uri]!, async (u) => files[u], xslModule);
const schema = async () => (await outline([{ language: "rnc", uri: "file:///xslt30.rnc" }], async () => readFileSync(join(extension, "schemas", "xslt30.rnc"), "utf8"))).answer.outline ?? undefined;

/** The text without `|`, and where it was. */
const cursor = (text: string) => ({ text: text.replace("|", ""), offset: text.indexOf("|") });
async function one(marked: string): Promise<{ ms: Loaded[]; offset: number }> {
  const { text, offset } = cursor(marked);
  return { ms: await modules({ "file:///x/a.xsl": text }, "file:///x/a.xsl"), offset };
}

test("documents every element of the schema and every built-in function, the engine's own too", async () => {
  const names = (await schema())!.elements.filter((e) => e.name[0] === "http://www.w3.org/1999/XSL/Transform").map((e) => e.name[1]);
  assert.deepEqual(names.filter((n) => !XSL_ELEMENTS[n]), []);
  assert.deepEqual(Object.keys(XSL_ELEMENTS).filter((n) => !names.includes(n)), []);
  const docs = documented();
  for (const f of builtins()) {
    const name = f.prefix === "fn" ? f.name : `${f.prefix}:${f.name}`;
    // Most of urdr: is what the engine's XSLT runs on, not for people.
    if (f.prefix === "urdr" && !docs.has(name)) continue;
    assert.ok(docs.has(name), name);
    if (f.variadicFrom === null) {
      assert.equal(docs.get(name), Math.max(...f.arities), name);
      const last = builtinDoc(f).signatures.at(-1)!;
      assert.ok(last.parameters.every((p) => / as /.test(p)), `${name}: ${last.parameters.join()}`);
    }
    docs.delete(name);
  }
  assert.deepEqual([...docs.keys()], []);
  for (const [name, arities] of XSLT_FUNCTIONS) assert.deepEqual(xsltFunction(name)?.signatures.map((s) => s.parameters.length), arities, name);
});

const LIBRARY = `<!-- Doubles a number. -->
<xsl:function name="f:twice" as="xs:integer"><xsl:param name="n" as="xs:integer"/><xsl:sequence select="$n * 2"/></xsl:function>
<xsl:template name="footer"><xsl:param name="year" as="xs:integer" required="yes"/><xsl:param name="by"/><p>{$year} {$by}</p></xsl:template>
<xsl:variable name="title" as="xs:string" select="'T'"/>
`;

test("hovers show what elements, functions, templates and variables are", async () => {
  const s = await schema();
  const at = async (body: string) => {
    const { ms, offset } = await one(sheet(LIBRARY + body));
    return hoverXslt(ms, offset, s, builtins())?.markdown;
  };
  const element = await at(`<xsl:template match="/"><xsl:for-e|ach-group select="*" group-by="@n"/></xsl:template>`);
  assert.match(element!, /current-group\(\)/);
  assert.match(element!, /Attributes: .*group-starting-with/);
  assert.match((await at(`<xsl:template match="/"><xsl:if te|st="1"/></xsl:template>`))!, /condition/);
  assert.match((await at(`<xsl:template match="/">{f:tw|ice(1)}</xsl:template>`))!, /f:twice\(\$n as xs:integer\) as xs:integer[\s\S]*Doubles a number/);
  assert.match((await at(`<xsl:template match="/">{$ti|tle}</xsl:template>`))!, /variable \$title as xs:string := 'T'/);
  assert.match((await at(`<xsl:template match="/"><xsl:call-template name="foo|ter"/></xsl:template>`))!, /template footer\(\$year as xs:integer \(required\), \$by\)/);
  assert.match((await at(`<xsl:template match="/"><a b="{sub|string('a', 1)}"/></xsl:template>`))!, /substring\(\$sourceString as xs:string\?, \$start as xs:double, \$length as xs:double\) as xs:string/);
  assert.match((await at(`<xsl:template match="/">{map:g|et($m, 1)}</xsl:template>`))!, /map:get\(\$map as map\(\*\)/);
  assert.equal(await at(`<xsl:template match="/">pl|ain</xsl:template>`), undefined);
});

test("argument hints follow the cursor", async () => {
  assert.deepEqual(openCall("f:x(1, g(2, 3), "), { qname: "f:x", argument: 2 });
  assert.deepEqual(openCall("a => f:x("), { qname: "f:x", argument: 1 });
  assert.deepEqual(openCall("concat('a, (', "), { qname: "concat", argument: 1 });
  assert.deepEqual(openCall("concat('a, "), { qname: "concat", argument: 0 });
  assert.equal(openCall("f:x(1) + (2, "), undefined);
  const help = async (body: string) => {
    const { ms, offset } = await one(sheet(LIBRARY + body));
    const h = signatureHelp(ms, offset, builtins());
    return h && [h.signatures[h.activeSignature]!.label, h.signatures[h.activeSignature]!.parameters[h.activeParameter]];
  };
  assert.deepEqual(await help(`<xsl:template match="/"><xsl:value-of select="f:twice(|"/></xsl:template>`), ["f:twice($n as xs:integer) as xs:integer", "$n as xs:integer"]);
  assert.equal((await help(`<xsl:template match="/">{substring('a', 1, |)}</xsl:template>`))![1], "$length as xs:double");
  assert.equal((await help(`<xsl:template match="/">{concat('a', 1, 2, 3, |)}</xsl:template>`))![1], "...");
  assert.equal((await help(`<xsl:template match="/"><xsl:call-template name="footer"><xsl:with-param name="by|"/></xsl:call-template></xsl:template>`))![1], "$by");
  // Also while the tag is being typed, where its parameters are suggested.
  const { ms, offset } = await one(sheet(`${LIBRARY}<xsl:template match="/"><xsl:call-template name="footer"><xsl:with-param name="|`));
  assert.equal(signatureHelp(ms, offset, builtins())!.signatures[0]!.label, "footer($year as xs:integer (required), $by)");
  assert.deepEqual(suggestXslt(ms, offset, undefined, builtins()).map((x) => x.suggestion.label), ["year", "by"]);
  assert.equal(await help(`<xsl:template match="/"><p a="x|"/></xsl:template>`), undefined);
});

const PROJECT: Files = {
  "file:///x/main.xsl": sheet(`<xsl:import href="lib.xsl"/>
<xsl:variable name="title" select="'Main'"/>
<xsl:key name="by-id" match="*" use="@id"/>
<xsl:template match="/">
  <xsl:variable name="n" select="f:twice(1) + (1 => f:twice())"/>
  <h1 title="{$title}">{$n} {key('by-id', 'a')}</h1>
  <xsl:result-document href="{$title}.html"/>
  <xsl:call-template name="footer"><xsl:with-param name="year" select="$n"/></xsl:call-template>
  <xsl:for-each select="*"><xsl:variable name="title" select="@t"/><i>{$title}</i></xsl:for-each>
</xsl:template>`),
  "file:///x/lib.xsl": sheet(`<xsl:variable name="title" select="'Lib'"/>
<xsl:function name="f:twice"><xsl:param name="n"/><xsl:sequence select="$n * 2"/></xsl:function>
<xsl:function name="f:twice"><xsl:param name="n"/><xsl:param name="m"/><xsl:sequence select="$n * $m"/></xsl:function>
<xsl:template name="footer"><xsl:param name="year"/><p>{$title} {$year}</p></xsl:template>`),
  "file:///x/other.xsl": sheet(`<xsl:include href="lib.xsl"/><xsl:template match="/">{f:twice(3)}<xsl:call-template name="footer"><xsl:with-param name="year" select="1"/></xsl:call-template></xsl:template>`),
};
async function project(files: Files = PROJECT): Promise<Loaded[]> {
  const all = new Map<string, Loaded>();
  for (const uri of Object.keys(files)) for (const m of await modules(files, uri)) if (!all.has(m.uri)) all.set(m.uri, m);
  return [...all.values()];
}
/** The files after renaming what is at `needle` (plus `plus`). */
async function renamed(uri: string, needle: string, plus: number, to: string, files: Files = PROJECT): Promise<Files> {
  const all = await project(files);
  const here = all.find((m) => m.uri === uri)!;
  const out = { ...files };
  const offset = files[uri]!.indexOf(needle) + plus;
  assert.ok(offset >= plus, needle);
  for (const e of renameEdits(here, offset, all, to).sort((a, b) => b.start - a.start)) out[e.uri] = out[e.uri]!.slice(0, e.start) + to + out[e.uri]!.slice(e.end);
  return out;
}

test("renames a function by its number of arguments, in every stylesheet that uses it", async () => {
  const out = await renamed("file:///x/main.xsl", "f:twice(1)", 3, "double");
  assert.match(out["file:///x/main.xsl"]!, /f:double\(1\) \+ \(1 => f:double\(\)\)/);
  assert.match(out["file:///x/lib.xsl"]!, /name="f:double"><xsl:param name="n"\/><xsl:sequence/);
  assert.match(out["file:///x/lib.xsl"]!, /name="f:twice"><xsl:param name="n"\/><xsl:param name="m"\/>/);
  assert.match(out["file:///x/other.xsl"]!, /f:double\(3\)/);
});

test("renames a global variable with the one it overrides, and leaves local ones", async () => {
  const out = await renamed("file:///x/main.xsl", `title="{$title`, 9, "heading");
  const main = out["file:///x/main.xsl"]!;
  assert.match(main, /<xsl:variable name="heading" select="'Main'"/);
  assert.match(main, /title="\{\$heading\}"/);
  assert.match(main, /href="\{\$heading\}.html"/);
  assert.match(main, /<xsl:variable name="title" select="@t"\/><i>\{\$title\}/);
  assert.match(out["file:///x/lib.xsl"]!, /name="heading" select="'Lib'"[\s\S]*\{\$heading\} \{\$year\}/);
});

test("renames a template's parameter with the calls that set it, and a key", async () => {
  for (const [uri, needle, plus] of [["file:///x/lib.xsl", `name="year"`, 7], ["file:///x/lib.xsl", "{$year", 3], ["file:///x/other.xsl", `name="year"`, 7]] as const) {
    const out = await renamed(uri, needle, plus, "when");
    for (const f of Object.values(out)) assert.ok(!f.includes("year"), f);
  }
  const key = (await renamed("file:///x/main.xsl", "'by-id'", 2, "ids"))["file:///x/main.xsl"]!;
  assert.match(key, /<xsl:key name="ids"[\s\S]*key\('ids', 'a'\)/);
});

test("refuses a rename that would change what the stylesheet does", async () => {
  const refuse = (uri: string, needle: string, plus: number, to: string, why: RegExp, files?: Files) => assert.rejects(renamed(uri, needle, plus, to, files), (e) => e instanceof RenameError && why.test(e.message));
  await refuse("file:///x/lib.xsl", `name="footer"`, 7, "a b", /can't be a name/);
  await refuse("file:///x/lib.xsl", `f:twice`, 3, "g:x", /prefix stays/);
  // $n would then be the local $title's name.
  await refuse("file:///x/main.xsl", `<xsl:variable name="n"`, 20, "title", /already has a meaning/);
  await refuse("file:///x/a.xsl", `name="a"`, 6, "b", /already a variable/, { "file:///x/a.xsl": sheet(`<xsl:variable name="a"/><xsl:param name="b"/>`) });
  const applied = { "file:///x/a.xsl": sheet(`<xsl:template match="p"><xsl:param name="a"/>{$a}</xsl:template><xsl:template match="/"><xsl:apply-templates><xsl:with-param name="a" select="1"/></xsl:apply-templates></xsl:template>`) };
  await refuse("file:///x/a.xsl", `name="a"`, 6, "b", /apply-templates/, applied);
  await refuse("file:///x/a.xsl", `$value`, 1, "b", /XSLT itself/, { "file:///x/a.xsl": sheet(`<xsl:accumulator name="c" initial-value="0"><xsl:accumulator-rule match="p" select="$value + 1"/></xsl:accumulator>`) });
  const { ms, offset } = await one(sheet(`<xsl:template match="/">{map:g|et($m, 1)}</xsl:template>`));
  assert.equal(renameRange(ms[0]!, offset), undefined);
});

test("finds the stylesheets that include a module", async () => {
  const read = async (u: string) => PROJECT[u];
  assert.deepEqual((await includersOf("file:///x/lib.xsl", Object.keys(PROJECT), read)).sort(), ["file:///x/main.xsl", "file:///x/other.xsl"]);
  assert.deepEqual(await includersOf("file:///x/main.xsl", Object.keys(PROJECT), read), []);
  assert.deepEqual((await includersOf("file:///x/main.xsl", Object.keys(PROJECT), read, true)).sort(), ["file:///x/lib.xsl", "file:///x/other.xsl"]);
});

const wrong = async (body: string, attributes = "") => {
  const { ms } = await one(sheet(body, attributes));
  return (await undefinedNames(ms, builtins())).map((p) => `${p.code} ${ms[0]!.text.slice(p.start, p.end)}`);
};

test("warns of names that are not declared", async () => {
  assert.deepEqual(
    await wrong(`${LIBRARY}<xsl:template match="/">{$titel}{f:twice(1, 2)}{f:twise(1)}{substrng('a', 1)}{upper-case('a', 'b')}{map:gett($title, 1)}
      <xsl:call-template name="foter"/><a xsl:use-attribute-sets="s">{key('k', 1)}</a><xsl:if test="1"><xsl:variable name="in" select="1"/>{$in}</xsl:if>{$in}</xsl:template>`),
    ["XPST0008 titel", "XPST0017 f:twice", "XPST0017 f:twise", "XPST0017 substrng", "XPST0017 upper-case", "XPST0017 map:gett", "XTSE0650 foter", "XTSE0710 s", "XTDE1260 k", "XPST0008 in"],
  );
});

test("says nothing of names that may be declared, or are in ways that are easy to miss", async () => {
  for (const [body, attributes] of [
    [`<xsl:accumulator name="c" initial-value="0"><xsl:accumulator-rule match="p" select="$value + 1"/></xsl:accumulator>`],
    [`<xsl:template match="/"><xsl:try select="1"><xsl:catch select="$err:code, $err:description"/></xsl:try></xsl:template>`, `xmlns:err="http://www.w3.org/2005/xqt-errors"`],
    [`<xsl:template match="/">{for $a in 1 to 3, $b in $a return $b}{let $f := function($x as map(xs:string, item()), $y) { $x, $y } return $f(1, 2)}{some $s in * satisfies $s = 1}</xsl:template>`],
    [`<xsl:template match="/">{'a' => upper-case()}{(1, 2) => sum(0)}{if (true()) then (1) else (2)}{* except (b)}{a/text()}{. instance of element(p)}{Q{http://www.w3.org/2005/xpath-functions}upper-case('a')}</xsl:template>`],
    [`<xsl:template match="/">{ext:thing(1)}{xs:integer('1')}</xsl:template>`, `xmlns:ext="java:org.example.Ext"`],
    [`<xsl:template match="/"><xsl:sequence use-when="function-available('new-thing')" select="new-thing(1)"/></xsl:template>`],
    [`<xsl:param name="debug" static="yes" select="false()"/><xsl:template match="/" use-when="$debug"/>`],
    [`<f:data a="{$x}">{$x}</f:data><xsl:template match="/"><!-- {$x} --><style xsl:expand-text="no">p {$x}</style></xsl:template>`],
    [`<xsl:include href="missing.xsl"/><xsl:template match="/">{$x}</xsl:template>`],
    [`<xsl:use-package name="urn:p"/><xsl:template match="/">{$x}</xsl:template>`],
    // While a tag is being typed.
    [`<xsl:template match="/"><p>{$x}</xsl:template>`],
    [`<xsl:iterate select="*"><xsl:param name="a" select="0"/><xsl:next-iteration><xsl:with-param name="a" select="$a + 1"/></xsl:next-iteration></xsl:iterate>`],
  ] as const) assert.deepEqual(await wrong(body, attributes), [], body);
  // A later version may have more functions.
  const later = sheet(`<xsl:template match="/">{new-thing(1)}</xsl:template>`).replace(`version="3.0"`, `version="4.0"`);
  assert.deepEqual(await undefinedNames((await one(later)).ms, builtins()), []);
});

test("a module's names may come from the stylesheet that includes it", async () => {
  const files: Files = {
    "file:///x/part.xsl": sheet(`<xsl:template name="t">{$from-main}{$nowhere}</xsl:template>`),
    "file:///x/main.xsl": sheet(`<xsl:include href="part.xsl"/><xsl:variable name="from-main" select="1"/>`),
  };
  const part = await modules(files, "file:///x/part.xsl");
  const names = async (includers: Array<() => Promise<Loaded[]>>) => (await undefinedNames(part, builtins(), async () => includers)).map((p) => part[0]!.text.slice(p.start, p.end));
  assert.deepEqual(await names([]), ["from-main", "nowhere"]);
  assert.deepEqual(await names([() => modules(files, "file:///x/main.xsl")]), ["nowhere"]);
});

test("the engine's errors too are those of the module in use", async () => {
  const problems = async (part: string, ...mains: string[]) => {
    const files: Files = { "file:///x/part.xsl": sheet(part) };
    mains.forEach((m, i) => (files[`file:///x/main${i}.xsl`] = sheet(`<xsl:include href="part.xsl"/>${m}`)));
    const read = async (u: string) => files[u];
    const checked = (u: string) => check("xslt", u, files[u]!, read).then((a) => a.problems);
    const uri = "file:///x/part.xsl";
    const including = async () => (await includersOf(uri, Object.keys(files), read)).map((u) => () => checked(u));
    return (await problemsInUse(uri, new Set([uri]), await checked(uri), including)).map((p) => `${p.uri ?? ""}${p.code} ${p.message}`);
  };
  for (const [use, declaration, error] of [
    [`<xsl:template match="p"><xsl:call-template name="t"/></xsl:template>`, `<xsl:template name="t"/>`, "XTSE0650 no template is named t"],
    [`<xsl:template match="p"><a xsl:use-attribute-sets="s"/></xsl:template>`, `<xsl:attribute-set name="s"/>`, "XTSE0710 attribute set s is not declared"],
    [`<xsl:output use-character-maps="c"/>`, `<xsl:character-map name="c"/>`, "XTSE1590 character map c is not declared"],
  ] as const) {
    assert.deepEqual(await problems(use), [error]);
    assert.deepEqual(await problems(use, declaration), []);
    // One of the stylesheets that include it is enough.
    assert.deepEqual(await problems(use, "", declaration), []);
    // None declares it.
    assert.deepEqual(await problems(use, "", ""), [error]);
    // An error of the including stylesheet is not shown here.
    assert.deepEqual(await problems(use, `${declaration}<xsl:template match="q"><xsl:bogus/></xsl:template>`), []);
    // What the missing name hid is found.
    const [later, ...rest] = await problems(`${use}<xsl:template match="q"><xsl:call-template name="none"/></xsl:template>`, declaration);
    assert.match(later!, /^XTSE0650 no template is named none/);
    assert.deepEqual(rest, []);
  }
});

test("greys out local variables and parameters nothing uses", async () => {
  const { ms } = await one(
    sheet(`<xsl:variable name="global"/><xsl:template name="t"><xsl:param name="p"/><xsl:variable name="a" select="1"/><xsl:variable name="b" select="$a"/><xsl:variable name="c" select="1"/>
      <xsl:element name="{$c}"/><xsl:sort select="for $i in 1 to 3 return 'x'"/></xsl:template>`),
  );
  assert.deepEqual(unusedNames(ms[0]!).map((p) => p.message), ["$p is not used.", "$b is not used."]);
});
