// Hovers, argument hints and renaming in XQuery, and which variable a
// name means.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { definitions, load, type Loaded } from "../src/code-nav.ts";
import { builtins } from "../src/core.ts";
import { includersOf, queryImports } from "../src/includers.ts";
import { loadFrom } from "../src/node.ts";
import { hoverQuery, openQueryCall, querySignature } from "../src/xquery-hover.ts";
import { renameEdits, RenameError, renameRange, XQUERY } from "../src/xsl-rename.ts";
import { xqueryModule } from "../src/xquery-symbols.ts";

loadFrom(join(dirname(fileURLToPath(import.meta.url)), "..", "wasm"));

const MAIN = "file:///q/main.xq";
const LIB = "file:///q/lib.xqm";
const FILES: Record<string, string> = {
  [LIB]: `xquery version "3.1";
module namespace m = "urn:m";

(:~
 : Greets a person,
 : by name.
 :
 : @param $who the person's name
 : @return the greeting
 :)
declare function m:greet($who as xs:string, $how as xs:string?) as xs:string {
  $how || " " || $who || $m:end
};
declare function m:greet($who) { m:greet($who, "Hello") };
declare variable $m:end as xs:string := "!";`,
  [MAIN]: `import module namespace x = "urn:m" at "lib.xqm";
declare variable $limit external := 10;
x:greet("Ada", "Hi"), "Bea" => x:greet(), $x:end, $limit`,
  "file:///q/other.xq": `import module namespace m = "urn:m" at "lib.xqm"; m:greet("Cid")`,
};
const modules = (files: Record<string, string>, uri: string): Promise<Loaded[]> => load(uri, files[uri]!, async (u) => files[u], xqueryModule);

/** The query without `|`, and where it was. */
async function one(marked: string): Promise<{ ms: Loaded[]; offset: number }> {
  const offset = marked.indexOf("|");
  assert.ok(offset >= 0);
  return { ms: await modules({ ...FILES, [MAIN]: marked.slice(0, offset) + marked.slice(offset + 1) }, MAIN), offset };
}
const hover = async (marked: string) => {
  const { ms, offset } = await one(marked);
  return hoverQuery(ms, offset, builtins())?.markdown;
};
/** The line and word declaring the name at `|`: `2:$x`. */
const meant = async (marked: string) => {
  const { ms, offset } = await one(marked);
  return definitions(ms[0]!, offset, ms).map((d) => {
    const text = ms.find((m) => m.uri === d.uri)!.text;
    return text.slice(0, d.start).split("$").length - 1;
  })[0];
};

test("each variable reaches as far as its clause does", async () => {
  // The answers count the "$" up to the declaration.
  assert.equal(await meant("let $x := 1 return ((for $x in 1 to 3 return $x), $|x)"), 1);
  assert.equal(await meant("let $x := 1 return (for $x in 1 to 3 return $|x, $x)"), 2);
  assert.equal(await meant("let $x := 1 let $x := $|x + 1 return $x"), 1);
  assert.equal(await meant("let $x := 1 let $x := $x + 1 return $|x"), 2);
  assert.equal(await meant("let $x := 1 return (some $x in 2 satisfies $x = 2) and $|x = 1"), 1);
  assert.equal(await meant("let $x := 1 return (function($x) { $x }(2), $|x)"), 1);
  assert.equal(await meant("let $x := 1 return (function($x) { $|x }(2), $x)"), 2);
  assert.equal(await meant("for $x at $i in (4, 5) count $c group by $k := $x mod 2 return ($|i, $c, $k)"), 2);
  assert.equal(await meant("for $x in (4, 5) group by $k := $x mod 2 order by $|k return $k"), 2);
  assert.equal(await meant("typeswitch (1) case $n as xs:integer return $n default $n return $|n"), 3);
  assert.equal(await meant("for tumbling window $w in 1 to 9 start $s at $p when $s = 1 end $e when $e = $|s return $w"), 2);
  assert.equal(await meant("copy $c := <a/> modify insert node <b/> into $|c return $c"), 1);
  assert.equal(await meant("if (1) then for $a in 1 return $a else for $a in 2 return $|a"), 3);
  assert.equal(await meant("return $|nothing"), undefined);
});

test("the text of elements, strings and comments is no code, but what is enclosed in it is", async () => {
  assert.equal(await meant(`let $x := 1 return <p title="it's {$x}">Don't <b>say "{$|x}</b> {{$x}} <!-- ' --></p>`), 1);
  assert.equal(await meant("let $x := 1 return (<p>Don't {$x}</p>, $|x)"), 1);
  assert.equal(await meant("let $x := <a><b>1</b><b>2</b></a> return $|x/b"), 1);
  assert.equal(await meant("let $x := 1 return ``[It's `{$|x}`]``"), 1);
  assert.equal(await meant("let $x := 1 return (1 < $x, $|x)"), 1);
  assert.equal(await meant("let $x := 1 return <p>$|x</p>"), undefined);
  assert.equal(await meant(`let $x := 1 return "$|x"`), undefined);
});

test("half-typed queries are read as far as they go", async () => {
  assert.equal(await meant("let $x := 1 return ($|x, "), 1);
  assert.equal(await meant("declare function local:a($x) { if ($x) then ( }; declare function local:b($y) { $|y };"), 3);
  for (const text of ["", "$", "let $", "<a", "<a b='", "for $x in", "declare", "declare function", "(:", "}", "f(", "``["]) xqueryModule(text);
  assert.deepEqual(xqueryModule("(".repeat(100_000)).declarations, []);
});

test("hovers show what functions and variables are", async () => {
  const query = FILES[MAIN]!;
  const at = (needle: string, plus: number) => query.replace(needle, `${needle.slice(0, plus)}|${needle.slice(plus)}`);
  const greet = (await hover(at('x:greet("Ada"', 3)))!;
  assert.match(greet, /declare function m:greet\(\$who as xs:string, \$how as xs:string\?\) as xs:string/);
  assert.match(greet, /Greets a person, by name\.\n\nReturns: the greeting\n\n`\$who` the person's name\n\nDeclared in lib\.xqm\./);
  assert.match((await hover(at("=> x:greet", 6)))!, /m:greet\(\$who\)\n/);
  assert.match((await hover(at("$x:end", 3)))!, /declare variable \$m:end as xs:string := "!"/);
  assert.match((await hover(at(", $limit", 4)))!, /declare variable \$limit external := 10\n```\n\nIts value is given/);
  assert.match((await hover("for $a at $i in //p return $|a"))!, /for \$a in \/\/p/);
  assert.match((await hover("for $a at $i in //p return $|i"))!, /The position in the for clause/);
  assert.match((await hover("function($a as xs:integer) { $|a }"))!, /\$a as xs:integer\n```\n\nA parameter/);
  assert.match((await hover("sub|string('abc', 2)"))!, /substring\(\$sourceString as xs:string\?, \$start as xs:double\)[\s\S]*Part of a string/);
  assert.match((await hover("fn:sub|string('abc', 2)"))!, /Part of a string/);
  assert.match((await hover("map:g|et(map {}, 1)"))!, /The value of a key/);
  assert.match((await hover("ft:se|arch(//p, 'sea')"))!, /ft:search\(\$nodes as node\(\)\*, \$query as xs:string\)[\s\S]*the best first/);
  assert.match((await hover("try { 1 } catch * { $err:co|de }"))!, /The code of the error/);
  // XSLT's own functions, keywords and names of elements are none.
  for (const q of ["curr|ent-group()", "for $a in 1 ret|urn $a", "//te|xt()", "i|f (1) then 2 else 3"]) assert.equal(await hover(q), undefined, q);
});

test("argument hints follow the cursor through a call", async () => {
  const help = async (marked: string) => {
    const { ms, offset } = await one(marked);
    const h = querySignature(ms, offset, builtins());
    return h && `${h.signatures[h.activeSignature]!.label} ${h.activeParameter}`;
  };
  assert.match((await help("substring(|"))!, /^substring\(\$sourceString.* 0$/);
  assert.match((await help("substring('a', |"))!, / 1$/);
  assert.match((await help("substring('a', 2, |)"))!, /\$length as xs:double\) as xs:string 2$/);
  assert.match((await help("'abc' => substring(|"))!, / 1$/);
  assert.match((await help("concat('a', 'b', ('c', |"))! ?? "none", /none/);
  assert.match((await help(`import module namespace x = "urn:m" at "lib.xqm"; x:greet("a", |`))!, /^m:greet\(\$who as xs:string, \$how as xs:string\?\) as xs:string 1$/);
  assert.match((await help("declare function local:f($a, $b) { 1 }; <p>Don't {local:f(1, |)}</p>"))!, /^local:f\(\$a, \$b\) 1$/);
  assert.match((await help("ft:search(//p, |"))!, /ft:search.* 1$/);
  assert.equal(await help("if (|"), undefined);
  assert.equal(await help("substring('a', 1)|"), undefined);
  assert.equal(await help("substring(<p>a, |"), undefined);
  assert.deepEqual(openQueryCall(`f("a, b`), { qname: "f", start: 0, argument: 0 });
});

async function renamed(files: Record<string, string>, uri: string, needle: string, plus: number, to: string): Promise<Record<string, string>> {
  const all = new Map<string, Loaded>();
  const read = async (u: string) => files[u];
  for (const u of [uri, ...(await includersOf(uri, Object.keys(files), read, true, queryImports))]) for (const m of await modules(files, u)) if (!all.has(m.uri)) all.set(m.uri, m);
  const offset = files[uri]!.indexOf(needle) + plus;
  assert.ok(offset >= plus, needle);
  const out = { ...files };
  for (const e of renameEdits(all.get(uri)!, offset, [...all.values()], to, XQUERY).sort((a, b) => b.start - a.start)) out[e.uri] = out[e.uri]!.slice(0, e.start) + to + out[e.uri]!.slice(e.end);
  return out;
}

test("renames a function by its number of arguments, in every query that imports it", async () => {
  // From a use, whose prefix is another than the module's own.
  const out = await renamed(FILES, "file:///q/other.xq", "m:greet", 3, "hail");
  assert.match(out[LIB]!, /m:hail\(\$who\) \{ m:greet\(\$who, "Hello"\)/);
  assert.match(out[MAIN]!, /x:greet\("Ada", "Hi"\), "Bea" => x:hail\(\)/);
  assert.match(out["file:///q/other.xq"]!, /m:hail\("Cid"\)/);
  const end = await renamed(FILES, LIB, "$m:end as", 4, "stop");
  assert.match(end[LIB]!, /\|\| \$m:stop\n/);
  assert.match(end[MAIN]!, /\$x:stop, \$limit/);
});

test("renames a local variable where it is meant, and no other of its name", async () => {
  const q = { [MAIN]: "let $x := 1 return ((for $x in (1, $x) return <p>$x {$x}</p>), $x)" };
  assert.equal((await renamed(q, MAIN, "for $x", 5, "y"))[MAIN], "let $x := 1 return ((for $y in (1, $x) return <p>$x {$y}</p>), $x)");
  assert.equal((await renamed(q, MAIN, "let $x", 5, "y"))[MAIN], "let $y := 1 return ((for $x in (1, $y) return <p>$x {$x}</p>), $y)");
  // group by names a variable again.
  const g = { [MAIN]: "for $a in 1 to 3 let $k := $a mod 2 group by $k return $k" };
  assert.equal((await renamed(g, MAIN, "return $k", 8, "odd"))[MAIN], "for $a in 1 to 3 let $odd := $a mod 2 group by $odd return $odd");
});

test("renames local: functions, and parameters with their uses", async () => {
  const q = { [MAIN]: "declare function local:f($n) { if ($n) then local:f($n - 1) else local:f#1 }; local:f(2)" };
  assert.equal((await renamed(q, MAIN, "local:f(2)", 7, "g"))[MAIN], "declare function local:g($n) { if ($n) then local:g($n - 1) else local:g#1 }; local:g(2)");
  assert.equal((await renamed(q, MAIN, "($n)", 2, "count"))[MAIN], "declare function local:f($count) { if ($count) then local:f($count - 1) else local:f#1 }; local:f(2)");
  const { ms, offset } = await one("declare function loc|al:f() { 1 }; 1");
  assert.ok(renameRange(ms[0]!, offset));
});

test("refuses a rename that would change what the query does", async () => {
  const refuse = (query: string, needle: string, plus: number, to: string, why: RegExp) =>
    assert.rejects(renamed({ [MAIN]: query }, MAIN, needle, plus, to), (e) => e instanceof RenameError && why.test(e.message));
  await refuse("let $a := 1 for $b in 1 to 3 return $a + $b", "$a", 1, "b", /already has a meaning/);
  await refuse("let $a := 1 return $a", "$a", 1, "a b", /can't be a name in XQuery/);
  await refuse("declare variable $a := 1; declare variable $b := 2; $a", "$a", 1, "b", /already a variable named b/);
  await refuse("$a", "$a", 1, "b", /No declaration of a was found in this query or the modules it imports/);
  for (const q of ["map:g|et($m, 1)", "ft:sea|rch(//p, 'a')", "co|unt(1)"]) {
    const { ms, offset } = await one(q);
    assert.equal(renameRange(ms[0]!, offset), undefined, q);
  }
});
