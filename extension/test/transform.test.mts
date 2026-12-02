// XSLT transformations in the worker thread, and the preview page.
// Needs the bundled worker: run `npm run build` first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { TransformAnswer } from "../src/core.ts";
import { expand, hasScripts, inlineHttpStyles, paintsBackground, previewPage, stylesheetHref, stylesheetLinks } from "../src/preview-html.ts";
import { threads } from "../src/node.ts";
import { Transformer } from "../src/transforms.ts";

const here = dirname(fileURLToPath(import.meta.url));
const examples = join(here, "fixtures");
const uri = (path: string) => pathToFileURL(join(examples, path)).href;
const disk = (u: string) => readFile(fileURLToPath(u), "utf8").catch(() => undefined);
const worker = () => new Transformer(threads(join(here, "..", "out", "transformer.js")));

test("finds the XSLT named by <?xml-stylesheet?>, not CSS", () => {
  assert.equal(stylesheetHref(`<?xml-stylesheet type="text/css" href="a.css"?><?xml-stylesheet type="text/xsl" href="b.xsl"?><r/>`), "b.xsl");
  assert.equal(stylesheetHref(`<?xml-stylesheet href='c.xslt'?><r/>`), "c.xslt");
  assert.equal(stylesheetHref(`<r/>`), undefined);
});

test("fills in output paths", () => {
  assert.equal(expand("html/${fileBasenameNoExtension}.html", { fileBasenameNoExtension: "letter" }), "html/letter.html");
  assert.equal(expand("${unknown}/x", {}), "${unknown}/x");
});

test("the preview page allows no scripts and shows problems on top", () => {
  const answer: TransformAnswer = {
    results: [{ href: "", text: "<html><head><title>t</title></head><body class=x><p>Hi</p></body></html>", method: "html", mediaType: "text/html" }],
    messages: ["<done>"],
    problems: [],
    needed: [],
  };
  const page = previewPage(answer, { cspSource: "vscode-resource:", base: "vscode-resource:/e/" });
  assert.match(page, /^<html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none';/);
  assert.doesNotMatch(page, /script-src/);
  assert.match(page, /<base href="vscode-resource:\/e\/">/);
  assert.match(page, /<body class=x><div id="urdr-bar"[^>]*><div class="urdr-message">&lt;done&gt;<\/div><\/div><p>Hi<\/p>/);
  const text = previewPage({ ...answer, messages: [], results: [{ href: "", text: "<a/>", method: "xml", mediaType: "application/xml" }] }, { cspSource: "s", base: "b/" });
  assert.match(text, /<pre>&lt;a\/&gt;<\/pre>/);
  assert.doesNotMatch(text, /urdr-bar/);
});

test("the preview runs scripts only when they are allowed, and says when they are off", () => {
  const answer = (text: string): TransformAnswer => ({ results: [{ href: "", text, method: "html", mediaType: "text/html" }], messages: [], problems: [], needed: [] });
  const html = "<html><head></head><body><script>document.title = 'x'</script><p>Hi</p></body></html>";
  const off = previewPage(answer(html), { cspSource: "vscode-resource:", base: "b/" });
  assert.doesNotMatch(off, /script-src|connect-src/);
  assert.match(off, /<div class="urdr-note">This page has scripts, which are off\./);
  const on = previewPage(answer(html), { cspSource: "vscode-resource:", base: "b/", scripts: true });
  assert.match(on, /content="default-src 'none';[^"]* script-src vscode-resource: https: 'unsafe-inline'; connect-src vscode-resource: https:;"/);
  assert.doesNotMatch(on, /urdr-note/);
  // No note for a page without scripts, or for text results.
  assert.doesNotMatch(previewPage(answer("<p>Hi</p>"), { cspSource: "s", base: "b/" }), /urdr-bar/);
  const text = previewPage({ ...answer(html), results: [{ href: "", text: html, method: "xml", mediaType: "application/xml" }] }, { cspSource: "s", base: "b/" });
  assert.doesNotMatch(text, /urdr-note/);
});

test("finds scripts in an HTML result", () => {
  assert.ok(hasScripts(`<SCRIPT src="a.js"></SCRIPT>`));
  assert.ok(hasScripts(`<button type="button" onclick="go()">Go</button>`));
  assert.ok(hasScripts(`<a href="javascript:void(0)">x</a>`));
  assert.ok(!hasScripts(`<p>The script once said: one = two, and javascript: is a scheme.</p><a href="x.html">x</a>`));
});

test("the preview puts stylesheets linked by http in place", async () => {
  const css: Record<string, string> = {
    "http://static.example/a.css": "body { background: url(img/bg.png) } @font-face { src: url('http://fonts.example/f.woff') } i { x: url(data:x) }",
  };
  const html = `<html><head><link rel="stylesheet" href="http://static.example/a.css"></link><link rel="stylesheet" href="http://static.example/gone.css" /><link rel="stylesheet" href="https://ok.example/b.css"/><link rel="icon" href="http://x/i.png"/></head></html>`;
  const out = await inlineHttpStyles(html, async (u) => css[u]);
  assert.match(out, /<style>\n\/\* http:\/\/static.example\/a.css \*\/\nbody \{ background: url\(https:\/\/static.example\/img\/bg.png\) \} @font-face \{ src: url\('https:\/\/fonts.example\/f.woff'\) \} i \{ x: url\(data:x\) \}\n<\/style><link/);
  assert.doesNotMatch(out, /<\/link>/);
  assert.match(out, /<link rel="stylesheet" href="https:\/\/static.example\/gone.css" \/>/);
  assert.match(out, /href="https:\/\/ok.example\/b.css"/);
  assert.match(out, /<link rel="icon" href="http:\/\/x\/i.png"\/>/);
  assert.equal(await inlineHttpStyles("<p/>", async () => "x"), "<p/>");
});

test("runs a stylesheet in the worker, reading its include", async () => {
  const t = worker();
  try {
    const answer = await t.transform({ stylesheet: uri("xslt/letters-to-html.xsl"), source: uri("schemas/letters-valid.xml") }, disk, 30_000);
    assert.deepEqual(answer.problems, []);
    assert.match(answer.results[0]!.text, /<h2>Dorothy to Mary, 14 March 1802<\/h2>/);
    const pages = await t.transform({ stylesheet: uri("xslt/letter-pages.xsl"), initialTemplate: "main", parameters: { title: "All" } }, disk, 30_000);
    assert.deepEqual(pages.messages, ["1 letter(s) found"]);
    assert.deepEqual(pages.results.map((r) => r.href), ["", "letter-1.html"]);
  } finally {
    t.stop();
  }
});

test("stops a transformation that takes too long, then runs the next", async () => {
  const t = worker();
  const files: Record<string, string> = {
    "file:///t/slow.xsl": `<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="3.0"><xsl:template name="xsl:initial-template"><xsl:value-of select="sum(for $i in 1 to 100000000000 return $i)"/></xsl:template></xsl:stylesheet>`,
    "file:///t/deep.xsl": `<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="3.0"><xsl:template name="xsl:initial-template"><xsl:call-template name="down"><xsl:with-param name="n" select="100000000"/></xsl:call-template></xsl:template><xsl:template name="down"><xsl:param name="n"/><x><xsl:if test="$n gt 0"><xsl:call-template name="down"><xsl:with-param name="n" select="$n - 1"/></xsl:call-template></xsl:if></x></xsl:template></xsl:stylesheet>`,
    "file:///t/fast.xsl": `<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="3.0"><xsl:output method="text"/><xsl:template name="xsl:initial-template">ok</xsl:template></xsl:stylesheet>`,
  };
  const read = async (u: string) => files[u];
  try {
    const slow = await t.transform({ stylesheet: "file:///t/slow.xsl" }, read, 1_000);
    assert.match(slow.problems[0]?.message ?? "", /took longer than 1 seconds/);
    assert.equal((await t.transform({ stylesheet: "file:///t/fast.xsl" }, read, 30_000)).results[0]?.text, "ok");
    const deep = await t.transform({ stylesheet: "file:///t/deep.xsl" }, read, 30_000);
    assert.equal(deep.results.length, 0);
    assert.ok(deep.problems.length, "a problem is reported");
    assert.equal((await t.transform({ stylesheet: "file:///t/fast.xsl" }, read, 30_000)).results[0]?.text, "ok");
  } finally {
    t.stop();
  }
});

test("the package includes every bundle the build makes", async () => {
  const bundle = await readFile(join(here, "..", "scripts", "bundle.mjs"), "utf8");
  const ignore = (await readFile(join(here, "..", ".vscodeignore"), "utf8")).split("\n");
  const outs = [...bundle.matchAll(/outfile: "([^"]+)"/g)].map((m) => m[1]!);
  assert.ok(outs.includes("out/transformer.js"));
  assert.ok(outs.includes("out/web/server.js"));
  for (const o of outs) assert.ok(ignore.includes(`!${o}`), `${o} is left out of the package`);
});

test("the web bundles need nothing from Node", async () => {
  for (const name of ["client", "server", "transformer"]) {
    const code = await readFile(join(here, "..", "out", "web", `${name}.js`), "utf8");
    assert.doesNotMatch(code, /require\("(node:)?(fs|path|url|crypto|worker_threads|child_process|net|os)(\/[a-z]+)?"\)/, `out/web/${name}.js`);
  }
});

test("the preview shows an HTML result as a browser does", () => {
  const answer = (text: string): TransformAnswer => ({ results: [{ href: "", text, method: "xhtml", mediaType: "text/html" }], messages: [], problems: [], needed: [] });
  const options = { cspSource: "s", base: "b/" };
  // The editor's colours, font and padding are undone, and the window is
  // white, ahead of the page's own styles.
  const plain = previewPage(answer("<html><head><style>p{color:red}</style></head><body><p>Hi</p></body></html>"), options);
  assert.match(plain, /<base href="b\/"><style id="urdr-browser-defaults">:root\{color-scheme:light;color:#000;[^<]*body\{[^}]*padding:revert\}[^<]*:root\{background:#fff\}<\/style><style>p\{color:red\}/);
  // A page that colours its body keeps the colour on the whole window.
  const coloured = previewPage(answer("<html><head><style>/* body{background:red} */ html, body.Content { margin: 0; background-color: #f5f0e8 }</style></head><body/></html>"), options);
  assert.match(coloured, /urdr-browser-defaults/);
  assert.doesNotMatch(coloured, /:root\{background:#fff\}/);
  assert.doesNotMatch(previewPage(answer(`<html><body style="background: navy"/></html>`), options), /:root\{background:#fff\}/);
  assert.doesNotMatch(previewPage(answer("<html><head></head><body/></html>"), { ...options, linked: ["@media screen { body { background: url(x.png) } }"] }), /:root\{background:#fff\}/);
  // Other elements' backgrounds, and none, do not count.
  assert.equal(paintsBackground("<style>body div { background: red } .body { background: red } body { background: transparent }</style>"), false);
  assert.equal(paintsBackground("<style>main, :root { background-image: linear-gradient(red, blue) }</style>"), true);
  assert.deepEqual(stylesheetLinks(`<link rel="stylesheet" href="a.css?x=1&amp;y=2"><link rel=icon href=i.png><link href='https://x/b.css' rel='stylesheet'/>`), ["a.css?x=1&y=2", "https://x/b.css"]);
});
