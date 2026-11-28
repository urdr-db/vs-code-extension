// Compiles schemas/tei_all.odd to schemas/tei_all.rng with the TEI
// stylesheets that ship with the extension, on Urðr's XSLT engine.
// Run after `npm run build`, when tei-stylesheets/ is updated:
//   node --experimental-strip-types scripts/tei-all.mts
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirStore, loadFrom, threads } from "../src/node.ts";
import { OddCompiler } from "../src/odd.ts";
import { Transformer } from "../src/transforms.ts";

const ext = join(dirname(fileURLToPath(import.meta.url)), "..");
loadFrom(join(ext, "wasm"));
const stylesheets = pathToFileURL(join(ext, "tei-stylesheets")).href + "/";
const transformer = new Transformer(threads(join(ext, "out", "transformer.js")));
const cache = await mkdtemp(join(tmpdir(), "urdr-tei-all-"));
try {
  const compiler = new OddCompiler(transformer, {
    stylesheets: () => stylesheets,
    source: () => new URL("source/p5subset.xml", stylesheets).href,
    store: dirStore(() => cache),
  });
  const read = (u: string) => readFile(fileURLToPath(u), "utf8").catch(() => undefined);
  const { rng } = await compiler.compile(pathToFileURL(join(ext, "schemas", "tei_all.odd")).href, read);
  await writeFile(join(ext, "schemas", "tei_all.rng"), rng);
  console.log(`schemas/tei_all.rng: ${rng.length} characters`);
} finally {
  transformer.stop();
  await rm(cache, { recursive: true, force: true });
}
