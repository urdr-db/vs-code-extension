// The schemas of what a stylesheet writes, for suggesting its literal
// result elements: picked by the namespaces the stylesheet writes in.
// TEI and HTML ship with the extension (schemas/); the setting
// `urdr.xslt.outputSchemas` maps any namespace to a schema of its own.
import { documentOutline } from "./document-outline.ts";
import type { OutlineLanguage, SchemaHint } from "./hints.ts";
import { ODD_RNG } from "./odd.ts";
import type { Name, Outline, OutlineElement } from "./suggest.ts";

export const XSLT_NS = "http://www.w3.org/1999/XSL/Transform";
export const TEI_NS = "http://www.tei-c.org/ns/1.0";
export const XHTML_NS = "http://www.w3.org/1999/xhtml";

/** Namespaces a stylesheet binds for its own use, not for its output. */
const NOT_OUTPUT = new Set([
  XSLT_NS,
  "http://www.w3.org/2001/XMLSchema",
  "http://www.w3.org/2001/XMLSchema-instance",
  "http://www.w3.org/2005/xpath-functions",
  "http://www.w3.org/2005/xpath-functions/math",
  "http://www.w3.org/2005/xpath-functions/map",
  "http://www.w3.org/2005/xpath-functions/array",
  "http://www.w3.org/2005/xqt-errors",
  "http://www.w3.org/XML/1998/namespace",
]);

/** Elements that tell HTML in no namespace (`method="html"`) apart. */
const HTML_NAMES = new Set(["html", "head", "body", "div", "p", "span", "a", "table", "ul", "ol", "li", "h1", "h2", "h3", "br", "img", "section", "article", "nav"]);

/** The namespaces `text` writes elements in: those of the literal result
 * elements it has, the default namespace of its root, and the prefixes
 * the root binds that `exclude-result-prefixes` does not leave out.
 * HTML written in no namespace counts as `""`. */
export function outputNamespaces(text: string): string[] {
  const out = new Set<string>();
  const used = documentOutline(text).elements;
  for (const e of used) {
    if (e.name[0] !== XSLT_NS && !NOT_OUTPUT.has(e.name[0])) out.add(e.name[0]);
  }
  const root = /<([\w.-]+:)?(stylesheet|transform|package)\b([^>]*)>?/.exec(text);
  if (root) {
    const attrs = [...root[3]!.matchAll(/([^\s=<>/"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1]!, m[2] ?? m[3] ?? ""] as const);
    const excluded = (attrs.find(([k]) => k === "exclude-result-prefixes")?.[1] ?? "").split(/\s+/).filter(Boolean);
    for (const [k, v] of attrs) {
      if (!v || NOT_OUTPUT.has(v)) continue;
      if (k === "xmlns") {
        if (!excluded.includes("#default") && !excluded.includes("#all")) out.add(v);
      } else if (k.startsWith("xmlns:")) {
        const prefix = k.slice(6);
        if (!excluded.includes(prefix) && !excluded.includes("#all")) out.add(v);
      }
    }
  }
  // HTML output in no namespace: offered from the start.
  if (/<([\w.-]+:)?output\b[^>]*\bmethod\s*=\s*["']\s*html\s*["']/.test(text) && !out.has(XHTML_NS)) out.add("");
  if (out.has("")) {
    // No namespace: HTML when the output method says so or the names
    // are HTML's; otherwise nothing to pick a schema by.
    const html = /<([\w.-]+:)?output\b[^>]*\bmethod\s*=\s*["']\s*html\s*["']/.test(text) || used.some((e) => e.name[0] === "" && HTML_NAMES.has(e.name[1]));
    if (!html) out.delete("");
  }
  return [...out];
}

/** The language of a schema, by how its address ends; an ODD compiles to
 * RELAX NG. */
export function schemaHint(uri: string): SchemaHint | undefined {
  const lower = uri.toLowerCase().replace(/[?#].*$/, "");
  const language: OutlineLanguage | undefined = lower.endsWith(".rnc") ? "rnc" : lower.endsWith(".rng") ? "rng" : lower.endsWith(".xsd") ? "xsd" : undefined;
  if (language) return { language, uri };
  if (lower.endsWith(".odd") || lower.endsWith(".odd.xml")) return { language: "rng", uri: ODD_RNG + uri };
  return undefined;
}

/** A schema to read for one namespace a stylesheet writes in. `as` is the
 * namespace its names go in, where that differs from the schema's own
 * (HTML in no namespace, from the XHTML schema). */
export interface OutputSchema {
  namespace: string;
  hint: SchemaHint;
  as?: string;
}

/** The schemas for the namespaces `text` writes in: the setting's own
 * mapping first (namespace to schema address, already absolute), else
 * the ones that ship (`bundled` gives a file's address in schemas/). */
export function outputSchemas(text: string, mapping: Record<string, string>, bundled: (file: string) => string): OutputSchema[] {
  return outputNamespaces(text).flatMap((ns): OutputSchema[] => {
    const found = schemaFor(ns, mapping, bundled);
    if (found) return [found];
    return ns === "" ? [{ namespace: ns, hint: { language: "rnc", uri: bundled("html5/xhtml5.rnc") }, as: "" }] : [];
  });
}

/** The schema for one namespace: the mapping's, else TEI's or XHTML's
 * that ships. */
function schemaFor(ns: string, mapping: Record<string, string>, bundled: (file: string) => string): OutputSchema | undefined {
  const hint = mapping[ns] ? schemaHint(mapping[ns]!) : undefined;
  if (hint) return { namespace: ns, hint };
  if (ns === TEI_NS) return { namespace: ns, hint: { language: "rng", uri: bundled("tei_all.rng") } };
  if (ns === XHTML_NS) return { namespace: ns, hint: { language: "rnc", uri: bundled("html5/xhtml5.rnc") } };
  return undefined;
}

/** The schemas of the documents a stylesheet reads, by the namespaces its
 * expressions can name elements in (`urdr.xslt.inputSchemas`, then as for
 * what it writes). */
export function inputSchemas(namespaces: Iterable<string>, mapping: Record<string, string>, bundled: (file: string) => string): OutputSchema[] {
  return [...new Set(namespaces)].flatMap((ns) => schemaFor(ns, mapping, bundled) ?? []);
}

const key = (n: Name) => `${n[0]}\u0000${n[1]}`;

/** `outline` with its names moved from namespace `from` to `to`, and
 * elements of the same name (a schema may define one in several
 * places, as HTML's `<a>` in flow and in phrasing) made one. */
export function normalizeOutline(outline: Outline, from?: string, to?: string): Outline {
  const move = (n: Name): Name => (to !== undefined && n[0] === from ? [to, n[1]] : n);
  const byName = new Map<string, OutlineElement>();
  for (const e of outline.elements) {
    const name = move(e.name);
    const children = e.children.map(move);
    const attributes = e.attributes.map((a) => ({ ...a, name: move(a.name) }));
    const had = byName.get(key(name));
    if (!had) {
      byName.set(key(name), { ...e, name, children, attributes });
      continue;
    }
    const kids = new Map(had.children.map((c) => [key(c), c] as const));
    for (const c of children) kids.set(key(c), c);
    const attrs = new Map(had.attributes.map((a) => [key(a.name), a] as const));
    for (const a of attributes) {
      const old = attrs.get(key(a.name));
      attrs.set(key(a.name), old ? { ...old, required: old.required && a.required, values: [...new Set([...old.values, ...a.values])] } : { ...a, required: false });
    }
    byName.set(key(name), {
      ...had,
      top: had.top || e.top,
      children: [...kids.values()],
      anyChildren: had.anyChildren || e.anyChildren,
      text: had.text || e.text,
      textValues: [...new Set([...had.textValues, ...e.textValues])],
      attributes: [...attrs.values()],
      anyAttributes: had.anyAttributes || e.anyAttributes,
    });
  }
  return { elements: [...byName.values()] };
}
