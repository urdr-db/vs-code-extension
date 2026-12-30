// Which stylesheets include or import another, and which queries import a
// module. Read from the xsl:include and xsl:import tags alone, as there may be many stylesheets to look
// through; those found are then read in full.
import type { CoreProblem } from "./core.ts";
import type { Reader } from "./converse.ts";
import { xqueryModule } from "./xquery-symbols.ts";

const HREF = /<(?:[\w.-]+:)?(?:include|import)\s[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** The modules the stylesheet `text` at `uri` includes or imports. */
function imports(uri: string, text: string): string[] {
  return [...text.replace(/<!--[\s\S]*?-->/g, "").matchAll(HREF)].flatMap((m) => {
    const href = m[1] ?? m[2]!;
    return URL.canParse(href, uri) ? [new URL(href, uri).href] : [];
  });
}

/** The modules the XQuery module `text` at `uri` imports. */
export function queryImports(uri: string, text: string): string[] {
  if (!/\bimport\s+module\b/.test(text)) return [];
  return xqueryModule(text).imports.flatMap((href) => (URL.canParse(href, uri) ? [new URL(href, uri).href] : []));
}

/** Those of `stylesheets` that include or import `uri`, directly or
 * through others. With `related`, also those that share a module with
 * one of them or with `uri`: a name may be used across them.
 * `importsOf` reads what a module names; `queryImports` for XQuery. */
export async function includersOf(uri: string, stylesheets: string[], read: Reader, related = false, importsOf = imports): Promise<string[]> {
  const uses = new Map<string, string[]>();
  await Promise.all(
    [...new Set([...stylesheets, uri])].map(async (u) => {
      const text = await read(u).catch(() => undefined);
      if (text !== undefined) uses.set(u, importsOf(u, text));
    }),
  );
  const found = new Set<string>([uri]);
  for (let size = 0; size !== found.size; ) {
    size = found.size;
    for (const [u, targets] of uses) {
      if (targets.some((t) => found.has(t))) found.add(u);
      if (related && found.has(u)) for (const t of targets) found.add(t);
    }
  }
  found.delete(uri);
  return [...found].filter((u) => uses.has(u));
}

/** What the engine says of a name declared in none of the modules it was
 * given: a template, an attribute set, a character map. */
const UNDECLARED = new Set(["XTSE0650", "XTSE0710", "XTSE1590"]);

/** The problems of a module that others include, from those of the module
 * checked `alone`. A name it lacks may be declared by a stylesheet that
 * includes it, so then those are checked instead, one by one: `includers`
 * checks each. The engine stops at the first error, so theirs may also be
 * a later one in this module. `own` are the addresses of the module and
 * of what it includes itself. */
export async function problemsInUse(uri: string, own: ReadonlySet<string>, alone: CoreProblem[], includers: () => Promise<Array<() => Promise<CoreProblem[]>>>): Promise<CoreProblem[]> {
  if (!alone.some((p) => UNDECLARED.has(p.code))) return alone;
  const key = (p: CoreProblem) => `${p.code} ${p.uri ?? uri} ${p.line}:${p.column}`;
  const same = new Set(alone.map(key));
  const all = await includers();
  if (!all.length) return alone;
  let later: CoreProblem[] | undefined;
  let repeated = true;
  for (const check of all) {
    const found = await check();
    if (!found.length) return [];
    const here = found.filter((p) => p.uri !== null && own.has(p.uri)).map((p) => (p.uri === uri ? { ...p, uri: null } : p));
    if (here.some((p) => same.has(key(p)))) continue;
    // This one declares the name, or stops at an error of its own.
    repeated = false;
    if (here.length) later ??= here;
  }
  return repeated ? alone : (later ?? []);
}
