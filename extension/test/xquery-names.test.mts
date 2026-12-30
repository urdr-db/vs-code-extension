// Element and attribute names in the paths of an XQuery file, suggested
// from the schema of the documents it reads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { load } from "../src/code-nav.ts";
import { builtins, outline } from "../src/core.ts";
import { readDocs } from "../src/docs.ts";
import { loadFrom } from "../src/node.ts";
import { normalizeOutline, TEI_NS, XHTML_NS } from "../src/output-schemas.ts";
import { Index } from "../src/suggest.ts";
import type { Inputs } from "../src/xpath-names.ts";
import { suggestQuery } from "../src/xquery-complete.ts";
import { queryNamespaces } from "../src/xquery-names.ts";
import { xqueryModule } from "../src/xquery-symbols.ts";

const extension = join(dirname(fileURLToPath(import.meta.url)), "..");
loadFrom(join(extension, "wasm"));

let tei: Promise<Inputs> | undefined;
const schema = (): Promise<Inputs> =>
  (tei ??= outline([{ language: "rng", uri: pathToFileURL(join(extension, "schemas", "tei_all.rng")).href }], (u) => readFile(fileURLToPath(u), "utf8").catch(() => undefined)).then(({ answer, files }) => {
    assert.ok(answer.outline, answer.note);
    return new Map([[TEI_NS, new Index(normalizeOutline(answer.outline), readDocs(Object.values(files)))]]);
  }));

const TEI = `declare namespace tei = "${TEI_NS}";\n`;

/** What is suggested at `¦` as one types: the names that fit there, the
 * other names, and the rest. */
async function at(marked: string, explicit = false, prolog = TEI) {
  const offset = (prolog + marked).indexOf("¦");
  const text = (prolog + marked).replace("¦", "");
  const inputs = new Map([...(await schema())].filter(([ns]) => queryNamespaces(text, offset).has(ns)));
  const all = suggestQuery(await load("file:///q/a.xq", text, async () => undefined, xqueryModule), offset, builtins(), explicit, inputs);
  const of = (kind: string, rank?: number) => all.filter((s) => s.kind === kind && (rank === undefined || s.rank === rank)).map((s) => s.label);
  return { fits: of("element", 0), others: of("element", 1), attributes: of("attribute", 0), otherAttributes: of("attribute", 1), functions: of("function"), keywords: of("keyword"), all, text };
}

test("suggests a schema's elements after a slash, an axis and a prefix", async () => {
  for (const query of ["//¦", "//tei:¦", "//tei:pers¦", "collection('letters')//tei:¦", "descendant::¦", "for $x in tei:¦", "$unknown/¦", "f(//tei:p, tei:¦)", "<p>Don't {//tei:¦}</p>", "//tei:p[1] | //¦"]) {
    const got = await at(query);
    assert.ok(got.others.includes("tei:persName"), query);
    assert.deepEqual(got.fits, [], query);
  }
  assert.ok((await at("/¦")).fits.includes("tei:TEI"));
  assert.ok((await at("//tei:p¦")).all.every((s) => s.kind !== "element" || s.start === TEI.length + 2));
  // What a name is, from the schema.
  assert.match((await at("//tei:¦")).all.find((s) => s.label === "tei:persName")!.documentation!, /name/);
  // Functions may follow a slash too, but not an axis.
  assert.ok((await at("//tei:p/¦")).functions.includes("string"));
  assert.deepEqual((await at("//tei:p/child::¦")).functions, []);
});

test("offers first what may stand under the step before", async () => {
  for (const query of [
    "//tei:app/¦",
    "//tei:app/tei:l¦",
    "//tei:app[@n = ']'][1]/¦",
    "//tei:app[¦]",
    "//tei:app[not(tei:¦)]",
    "//tei:app[@n and tei:¦]",
    "//tei:app/(¦",
    "//tei:app/(tei:rdg | ¦)",
    "(//tei:app)[1]/¦",
    "head(//tei:app)/¦",
    "//tei:app ! ¦",
    "//tei:app/./¦",
    "//tei:p/descendant::tei:app/¦",
    "//Q{" + TEI_NS + "}app/¦",
    "/tei:TEI//tei:app/count(¦)",
  ]) {
    const got = await at(query, /[[(!] ?¦|\| ¦/.test(query));
    assert.ok(got.fits.includes("tei:lem") && !got.fits.includes("tei:teiHeader"), `${query}: ${got.fits.join()}`);
    if (!/tei:¦|tei:l¦/.test(query)) assert.ok(got.others.includes("tei:teiHeader"), query);
  }
  const both = await at("(//tei:app | //tei:teiHeader)/¦");
  assert.ok(both.fits.includes("tei:lem") && both.fits.includes("tei:fileDesc"));
});

test("follows a variable to what it was given", async () => {
  for (const query of [
    "for $a in collection('x')//tei:app return $a/¦",
    "for $a at $i in //tei:app where $a/¦",
    "for $a as element() in //tei:app order by $a/¦",
    "let $all := //tei:app for $a in $all[1] return $a/¦",
    "let $a := (//tei:app)[1] return <b>{$a/¦}</b>",
    "some $a in //tei:app satisfies $a/¦",
    "declare variable $a := //tei:app; $a/¦",
    "declare function local:f($a as element(tei:app)*) { $a/¦ };",
    "let $a as element(tei:app) := f() return $a/¦",
    "for $a in //tei:p let $a := //tei:app return $a/¦",
  ]) {
    const got = await at(query);
    assert.ok(got.fits.includes("tei:lem") && !got.fits.includes("tei:teiHeader"), `${query}: ${got.fits.join()}`);
  }
  // Not a path, or not known: the names all have the same standing.
  for (const query of [
    "let $a := if (1) then //tei:p else //tei:app return $a/¦",
    "let $a := f(//tei:app) return $a/¦",
    "for $a at $i in //tei:app return $i/¦",
    "let $a := count(//tei:app) + 1 return $a/¦",
    "let $a := for $b in //tei:p return $b/tei:app return $a/¦",
    "let $a := //tei:app/@n return $a/¦",
    "let $a := $a return $a/¦",
    "declare function local:f($a) { $a/¦ };",
  ]) {
    const got = await at(query);
    assert.deepEqual(got.fits, [], query);
    assert.ok(got.others.includes("tei:lem"), query);
  }
});

test("suggests attributes after @, those of the element first", async () => {
  const got = await at("//tei:app/@¦");
  assert.ok(got.attributes.includes("from") && got.attributes.includes("xml:id"));
  assert.ok(got.otherAttributes.includes("when"));
  assert.ok(got.all.every((s) => s.kind === "attribute"));
  assert.ok((await at("//tei:app[@¦]")).attributes.includes("from"));
  assert.ok((await at("for $d in //tei:date where $d/@wh¦")).attributes.includes("when"));
  assert.ok((await at("//tei:date/attribute::¦")).attributes.includes("when"));
  assert.ok((await at("//@¦")).otherAttributes.includes("when"));
});

test("keeps out of places where no step can stand", async () => {
  for (const query of ["//tei:p ¦", "'//tei:¦'", "(: //tei:¦ :)", "<p>//tei:¦</p>", "$tei:¦", "$map?¦", "declare function tei:¦", "let $x as tei:¦", "tei:p/namespace::¦", "<tei:¦"]) {
    const got = await at(query, true);
    assert.deepEqual([...got.fits, ...got.others, ...got.attributes, ...got.otherAttributes], [], query);
  }
  // Where an expression starts, names without a prefix would only be in
  // the way of functions and keywords.
  assert.deepEqual((await at("¦", true)).others, []);
  assert.ok((await at("le¦")).keywords.includes("let"));
});

test("writes names as the query's namespaces have them", async () => {
  const bare = await at("//app/¦", false, `declare default element namespace "${TEI_NS}";\n`);
  assert.ok(bare.fits.includes("lem") && bare.others.includes("teiHeader"));
  assert.ok(bare.all.every((s) => !s.also));
  const own = await at("//t:app/¦", false, `declare namespace t = "${TEI_NS}";\n`);
  assert.ok(own.fits.includes("t:lem"));
  // No TEI in sight: nothing of it.
  assert.deepEqual((await at("//¦", false, "")).others, []);
  assert.deepEqual([...queryNamespaces(`import schema namespace a = "urn:a"; import module namespace b = "urn:b"; <c xmlns:d="urn:d">{1}</c>`, 86)].sort(), ["urn:b", "urn:d"].concat("urn:a").sort());
  // A namespace no schema is known for: the names the query uses.
  const used = await at("//l:letter[@to = 'x']/l:date, //l:¦", false, `declare namespace l = "urn:l";\n`);
  assert.deepEqual(used.others, ["l:letter", "l:date"]);
  assert.deepEqual((await at("//letter/date[@when], //letter/@¦", false, "")).otherAttributes, ["when"]);
  assert.deepEqual((await at("//letter/string(date), //¦", false, "")).others, ["letter"]);
});

test("declares tei: with the name when the query does not", async () => {
  const taken = async (marked: string, prolog: string) => {
    const got = await at(marked, false, prolog);
    const s = got.all.find((x) => x.label === "tei:persName")!;
    return s.also && got.text.slice(0, s.also.at) + s.also.text + got.text.slice(s.also.at);
  };
  const declaration = `declare namespace tei = "${TEI_NS}";`;
  assert.equal(await taken("//tei:¦", ""), `${declaration}\n//tei:`);
  assert.equal(await taken("//tei:¦", `xquery version "3.1";\n\n`), `xquery version "3.1";\n${declaration}\n\n//tei:`);
  assert.equal(await taken("declare variable $x := //tei:¦", `module namespace m = "urn:m";\n`), `module namespace m = "urn:m";\n${declaration}\ndeclare variable $x := //tei:`);
  assert.equal(await taken("//tei:¦", TEI), undefined);
  assert.ok(queryNamespaces("//html:", 7).has(XHTML_NS));
});

test("half-typed text is no trouble", async () => {
  const query = `${TEI}for $a in (//tei:app[@n = "1"]/tei:rdg | //tei:lem)[1] let $b := $a/.. where $b/@n and <x y="{$a/tei:w}">{$b ! (tei:p)}</x> return $a/`;
  for (let i = 0; i <= query.length; i++) {
    const [ms] = await load("file:///q/a.xq", query.slice(0, i), async () => undefined, xqueryModule);
    suggestQuery([ms!], i, builtins(), true, await schema());
  }
});
