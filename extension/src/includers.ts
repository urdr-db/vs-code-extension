// Which stylesheets include or import another. Read from the xsl:include
// and xsl:import tags alone, as there may be many stylesheets to look
// through; those found are then read in full.
import type { Reader } from "./converse.ts";

const HREF = /<(?:[\w.-]+:)?(?:include|import)\s[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** The modules the stylesheet `text` at `uri` includes or imports. */
function imports(uri: string, text: string): string[] {
  return [...text.replace(/<!--[\s\S]*?-->/g, "").matchAll(HREF)].flatMap((m) => {
    const href = m[1] ?? m[2]!;
    return URL.canParse(href, uri) ? [new URL(href, uri).href] : [];
  });
}

/** Those of `stylesheets` that include or import `uri`, directly or
 * through others. With `related`, also those that share a module with
 * one of them or with `uri`: a name may be used across them. */
export async function includersOf(uri: string, stylesheets: string[], read: Reader, related = false): Promise<string[]> {
  const uses = new Map<string, string[]>();
  await Promise.all(
    [...new Set([...stylesheets, uri])].map(async (u) => {
      const text = await read(u).catch(() => undefined);
      if (text !== undefined) uses.set(u, imports(u, text));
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
