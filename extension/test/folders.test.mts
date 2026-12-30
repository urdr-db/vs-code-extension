// Folders as collections: which may be listed, what is in them, and a
// transformation that reads one. Needs the bundled worker: run
// `npm run build` first.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { converse } from "../src/converse.ts";
import { folderOf, folderReader, type FolderRead } from "../src/folders.ts";
import { listFolder, realFolder, threads } from "../src/node.ts";
import { Transformer } from "../src/transforms.ts";

let root = "";
const at = (path: string) => pathToFileURL(join(root, path)).href;
before(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "urdr-folders-")));
  for (const d of ["work/letters/1802", "work-private"]) await mkdir(join(root, d), { recursive: true });
  for (const [f, text] of Object.entries({
    "work/letters/b (1).xml": "<l>b</l>",
    "work/letters/a.xml": "<l>a</l>",
    "work/letters/notes.txt": "n",
    "work/letters/1802/c.xml": "<l>c</l>",
    "work/letters/1802/bad.html": "<p>",
    "work-private/secret.xml": "<l>secret</l>",
  })) await writeFile(join(root, f), text);
  await symlink(join(root, "work-private"), join(root, "work/out"), "junction");
});
after(() => rm(root, { recursive: true, force: true }));

const disk = { listFolder, realFolder };
const text = (u: string) => readFile(fileURLToPath(u), "utf8").catch(() => undefined);
const reader = (seen?: FolderRead[], allowed = [at("work")]) => folderReader(text, disk, async () => allowed, seen);
const ask = async (key: string, allowed?: string[]) => JSON.parse((await reader(undefined, allowed)(`urdr-folder:${key}`))!) as { files?: Array<[string, string]>; error?: string };

test("lists a folder in the order of its paths, without links", async () => {
  const files = [["a.xml", at("work/letters/a.xml")], ["b (1).xml", `${at("work/letters")}/b%20%281%29.xml`], ["notes.txt", at("work/letters/notes.txt")]];
  assert.deepEqual(await ask(`files:${at("work/letters")}`), { files });
  assert.deepEqual(await ask(`files:${at("work/letters")}/`), { files });
  assert.deepEqual((await ask(`tree:${at("work")}`)).files!.map((f) => f[0]), ["bad.html", "c.xml", "a.xml", "b (1).xml", "notes.txt"]);
  // Anything else is read as before.
  assert.equal(await reader()(at("work/letters/a.xml")), "<l>a</l>");
});

test("lists only the project's folders", async () => {
  const outside = /outside the open workspace/;
  assert.match((await ask(`files:${at("work-private")}`)).error!, outside);
  assert.match((await ask(`files:${at("work")}/../work-private`)).error!, outside);
  assert.match((await ask(`files:${at("work")}/%2e%2e/work-private`)).error!, outside);
  // A link in the project that leads out of it.
  assert.match((await ask(`files:${at("work/out")}`)).error!, outside);
  assert.match((await ask(`files:${at("work")}/..%2fwork-private`)).error!, /not the address of a folder/);
  assert.match((await ask(`files:${at("work/nowhere")}`)).error!, /no such folder/);
  assert.match((await ask(`files:${at("work/letters/a.xml")}`)).error!, /no such folder/);
  assert.match((await ask(`files:${at("work/letters")}`, [])).error!, outside);
  assert.equal(folderOf("file:///a/b/c.xsl"), "file:///a/b/");
  assert.equal(folderOf("untitled:Untitled-1"), undefined);
});

test("a stylesheet reads a folder with collection()", async () => {
  const sheet = join(root, "work", "all.xsl");
  await writeFile(
    sheet,
    `<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="3.0"><xsl:output method="text"/><xsl:param name="from"/>
      <xsl:template name="xsl:initial-template"><xsl:value-of select="collection($from)/l, count(uri-collection($from))"/></xsl:template></xsl:stylesheet>`,
  );
  const t = new Transformer(threads(join(dirname(fileURLToPath(import.meta.url)), "..", "out", "transformer.js")));
  try {
    const seen: FolderRead[] = [];
    const run = (from: string) => t.transform({ stylesheet: pathToFileURL(sheet).href, initialTemplate: "Q{http://www.w3.org/1999/XSL/Transform}initial-template", parameters: { from } }, reader(seen), 30_000);
    const all = await run("letters?select=*.xml;recurse=yes");
    assert.deepEqual(all.problems, []);
    assert.equal(all.results[0]!.text, "c a b 3");
    assert.deepEqual(seen[0], { uri: `${at("work/letters")}/`, tree: true });
    assert.match((await run("../work-private")).problems[0]!.message, /cannot read the collection .*outside the open workspace/);
    assert.match((await run("letters/1802?select=*.html")).problems[0]!.message, /bad\.html is not well-formed/);
  } finally {
    t.stop();
  }
});

test("reads many files, some at a time", async () => {
  const wanted = Array.from({ length: 500 }, (_, k) => `f${k}`);
  let open = 0;
  let most = 0;
  const answer = await converse(
    (files) => ({ needed: wanted.filter((w) => !(w in files)), n: Object.keys(files).length }),
    async (u) => {
      most = Math.max(most, ++open);
      await new Promise((r) => setTimeout(r, 1));
      open--;
      return u;
    },
  );
  assert.equal(answer.n, 500);
  assert.ok(most <= 64, `${most} at once`);
});
