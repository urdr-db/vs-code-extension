// Copies the HTML schema of the Nu Html Checker (validator/validator,
// schema/html5, MIT licence) into schemas/html5, with its own datatype
// library (http://whattf.org/datatype-draft) read as plain strings: the
// schema outline knows only the XSD and RELAX NG built-in datatypes, and
// suggestions need only names and listed values.
//   node scripts/html5-schema.mjs
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = "https://raw.githubusercontent.com/validator/validator/main/";
const FILES = ["xhtml5", "common", "meta", "phrase", "block", "sectional", "structural", "revision", "embed", "ruby", "media", "core-scripting", "tables", "form-datatypes", "web-forms", "web-forms2", "applications", "data", "aria", "microdata", "web-components"];
const out = join(dirname(fileURLToPath(import.meta.url)), "..", "schemas", "html5");
await mkdir(out, { recursive: true });
const get = async (path) => {
  const r = await fetch(BASE + path);
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.text();
};
for (const f of FILES) {
  const text = (await get(`schema/html5/${f}.rnc`))
    .replace(/^datatypes w = .*\n/gm, "")
    .replace(/w:string /g, "string ")
    .replace(/\bw:[A-Za-z0-9.-]+/g, "string");
  await writeFile(join(out, `${f}.rnc`), text);
}
await writeFile(join(out, "LICENSE"), await get("LICENSE"));
console.log(`${FILES.length} files in schemas/html5`);
