// What an XSLT stylesheet suggests: the `xsl:` elements, attributes and
// values of the XSLT 3.0 schema that ships with the extension
// (schemas/xslt30.rnc), the literal result elements and attributes of
// the output schemas (output-schemas.ts) and those the stylesheet
// already uses, and inside the
// attributes that hold XPath (and the `{…}` of attribute value
// templates) the functions, and the variables and parameters in scope.
// Where a template or a mode is named, the stylesheet's templates and
// modes, also from the modules it includes or imports.
import { expand, type Loaded } from "./code-nav.ts";
import { attributeName, contextAt } from "./context.ts";
import type { Docs } from "./docs.ts";
import { documentOutline } from "./document-outline.ts";
import { elements } from "./elements.ts";
import { Index, suggest, type Name, type Outline, type OutlineAttribute, type OutlineElement, type Suggestion } from "./suggest.ts";
import { arityText, call, escapeSnippet, inCommentOrString, URDR_PREFIXES, type Builtin, type QuerySuggestion } from "./xquery-complete.ts";
import { suggestNames, type Inputs } from "./xpath-names.ts";
import { plainAttribute, XPATH, xslModule } from "./xsl-symbols.ts";

export const XSLT_NS = "http://www.w3.org/1999/XSL/Transform";

/** The functions XSLT 3.0 adds to XPath's, with the counts of arguments
 * they take; the engine's table (`builtins`) has XPath's own. */
export const XSLT_FUNCTIONS: ReadonlyArray<[string, number[]]> = [
  ["accumulator-after", [1]],
  ["accumulator-before", [1]],
  ["available-system-properties", [0]],
  ["copy-of", [0, 1]],
  ["current", [0]],
  ["current-group", [0]],
  ["current-grouping-key", [0]],
  ["current-merge-group", [0, 1]],
  ["current-merge-key", [0]],
  ["current-output-uri", [0]],
  ["document", [1, 2]],
  ["element-available", [1]],
  ["function-available", [1, 2]],
  ["key", [2, 3]],
  ["regex-group", [1]],
  ["snapshot", [0, 1]],
  ["stream-available", [1]],
  ["system-property", [1]],
  ["type-available", [1]],
  ["unparsed-entity-public-id", [1, 2]],
  ["unparsed-entity-uri", [1, 2]],
];

/** The xsl: attributes a literal result element may have. */
const LITERAL_ATTRIBUTES = ["default-collation", "default-mode", "default-validation", "exclude-result-prefixes", "expand-text", "extension-element-prefixes", "inherit-namespaces", "type", "use-attribute-sets", "use-when", "validation", "version", "xpath-default-namespace"].map(
  (local): OutlineAttribute => ({ name: [XSLT_NS, local], required: false, values: local === "expand-text" || local === "inherit-namespaces" ? ["no", "yes"] : local === "validation" ? ["lax", "preserve", "strict", "strip"] : [] }),
);

const NO_DOCS: Docs = { elements: new Map(), attributes: new Map() };

const key = (n: Name) => `${n[0]}\u0000${n[1]}`;

/** The XSLT schema's outline with what the stylesheet writes merged in:
 * the elements of the output schemas (`outputs`, picked by the
 * namespaces it writes in) and the literal result elements it already
 * uses. They may stand wherever a sequence constructor does, and hold
 * the instructions a template holds. The schema's shadow attributes
 * (`_select`) are left out: they are rarely meant. */
export function stylesheetIndex(schema: Outline, text: string, offset?: number, outputs: Outline[] = [], docs: Docs = NO_DOCS): Index {
  const own = documentOutline(text, offset).elements.filter((e) => e.name[0] !== XSLT_NS);
  const ownByName = new Map(own.map((e) => [key(e.name), e] as const));
  const output = outputs.flatMap((o) => o.elements);
  // The names to offer where a literal result element may go: those the
  // stylesheet uses first, then the rest of the output schemas'.
  const literal = new Map<string, Name>();
  for (const e of own) literal.set(key(e.name), e.name);
  for (const e of output) literal.set(key(e.name), e.name);
  const literals = [...literal.values()];
  const template = schema.elements.find((e) => e.name[0] === XSLT_NS && e.name[1] === "template");
  const instructions = (template?.children ?? []).filter((c) => c[0] === XSLT_NS);
  const elements: OutlineElement[] = schema.elements.map((e) => ({
    ...e,
    attributes: e.attributes.filter((a) => !a.name[1].startsWith("_")),
    children: e.anyChildren && e.children.some((c) => c[0] === XSLT_NS) ? [...e.children, ...literals] : e.children,
  }));
  const known = new Set(elements.map((e) => key(e.name)));
  // An output schema's element: what the schema allows in it, what the
  // stylesheet already put in it, and the instructions.
  for (const e of output) {
    if (known.has(key(e.name))) continue;
    known.add(key(e.name));
    const seen = ownByName.get(key(e.name));
    const children = new Map<string, Name>();
    for (const c of [...e.children, ...(seen?.children ?? []).filter((c) => c[0] !== e.name[0]), ...instructions]) children.set(key(c), c);
    const attributes = new Map(e.attributes.map((a) => [key(a.name), a] as const));
    for (const a of [...(seen?.attributes ?? []), ...LITERAL_ATTRIBUTES]) if (!attributes.has(key(a.name))) attributes.set(key(a.name), a);
    elements.push({ ...e, top: false, children: [...children.values()], text: true, attributes: [...attributes.values()] });
  }
  for (const e of own) {
    if (known.has(key(e.name))) continue;
    const children = new Map<string, Name>();
    for (const c of [...instructions, ...e.children, ...literals]) children.set(key(c), c);
    const attributes = new Map(e.attributes.map((a) => [key(a.name), a] as const));
    for (const a of LITERAL_ATTRIBUTES) if (!attributes.has(key(a.name))) attributes.set(key(a.name), a);
    elements.push({ ...e, top: false, children: [...children.values()], text: true, attributes: [...attributes.values()] });
  }
  return new Index({ elements }, docs);
}

/** Where the cursor is in an expression, if it is in one: the
 * expression's text before the cursor. In an XSLT element's attribute
 * that holds XPath, the whole value; elsewhere in an attribute, the part
 * after an unclosed `{` (an attribute value template). */
function expressionAt(text: string, offset: number): string | undefined {
  const { place } = contextAt(text, offset);
  if (place.kind !== "value") return undefined;
  const isXsl = place.element.namespace === XSLT_NS;
  const attr = attributeName(place.attribute, place.element);
  if (isXsl && attr[0] === "" && XPATH.has(attr[1])) return place.partial;
  // An attribute value template: the text after the last `{` not closed
  // and not doubled.
  const v = place.partial.replace(/\{\{|\}\}/g, "  ");
  const open = v.lastIndexOf("{");
  if (open < 0 || v.indexOf("}", open) >= 0) return undefined;
  // xsl: attributes that are not templates hold names, not expressions.
  if (isXsl && plainAttribute(place.element.local, attr[1])) return undefined;
  return place.partial.slice(open + 1);
}

/** The expression's text before `offset`, in an attribute or in a text
 * value template; undefined outside expressions. */
export function expressionBefore(self: Loaded, offset: number): string | undefined {
  const inText = self.module.textTemplates?.find((t) => t.start <= offset && offset <= t.end);
  return inText ? self.text.slice(inText.start, offset) : expressionAt(self.text, offset);
}

/** The template called where `offset` is in the start tag of an
 * `xsl:with-param`, and the parameter that names, as expanded names. */
export function calledTemplate(text: string, offset: number): { template: string; param?: string } | undefined {
  const { place } = contextAt(text, offset);
  if ((place.kind !== "value" && place.kind !== "attribute") || place.element.namespace !== XSLT_NS || place.element.local !== "with-param") return undefined;
  // The tag being written is not finished, so the element around it is
  // the innermost still open before it.
  const tag = text.lastIndexOf("<", offset - 1);
  const around = elements(text.slice(0, tag)).filter((e) => !e.close && e.open.kind === "start").at(-1);
  if (!around || !/(?:^|:)call-template$/.test(around.open.name)) return undefined;
  const nameIn = (from: number, to: number) => /\sname\s*=\s*(?:"\s*([^"\s]*)|'\s*([^'\s]*))/.exec(text.slice(from, to));
  const called = nameIn(around.open.nameEnd, around.open.end);
  const own = nameIn(tag, Math.max(offset, text.indexOf(">", offset)));
  const ns = (p: string) => place.element.scope.get(p);
  const template = called?.[1] ?? called?.[2];
  const param = own?.[1] ?? own?.[2];
  return template ? { template: expand(template, ns), param: param ? expand(param, ns) : undefined } : undefined;
}

/** What a named attribute names, for `name` on `xsl:call-template` and
 * `mode` on `xsl:apply-templates`, `xsl:template` and the like. */
function nameListAt(text: string, offset: number): { kind: "template" | "mode"; typed: string } | undefined {
  const { place } = contextAt(text, offset);
  if (place.kind !== "value" || place.element.namespace !== XSLT_NS) return undefined;
  const local = place.element.local;
  const typed = /\S*$/.exec(place.partial)![0];
  if (place.attribute === "name" && local === "call-template") return { kind: "template", typed };
  if (place.attribute === "mode" && ["apply-templates", "template", "apply-imports", "next-match"].includes(local)) return { kind: "mode", typed };
  if (place.attribute === "initial-mode" || (place.attribute === "default-mode" && local !== "template")) return { kind: "mode", typed };
  return undefined;
}

const VAR = /\$([\w.-]+(?::[\w.-]*)?)?$/;
const WORD = /[A-Za-z_][\w.-]*(?::[\w.-]*)?$/;

/** The element and attribute names after `expr`, the expression before
 * `offset`. The text is read as if the expression ended there, as the
 * tag it is in may not be finished. */
function pathNames(modules: Loaded[], offset: number, inputs: Inputs): ReturnType<typeof suggestNames> {
  const self = modules[0]!;
  const { place } = contextAt(self.text, offset);
  const end = place.kind === "value" ? `${self.text[place.start - 1]}/>` : "}";
  const text = self.text.slice(0, offset) + end;
  const here: Loaded = { uri: self.uri, text, module: xslModule(text) };
  const e = here.module.expressions!.filter((x) => x.start <= offset && x.end === offset).at(-1);
  return e && suggestNames(here, e, inputs, modules);
}

/** The XPath suggestions after `expr`, the expression before `offset`:
 * functions, or variables after `$`. With `always`, also before a letter
 * is typed. */
function expressionSuggestions(modules: Loaded[], offset: number, expr: string, builtins: readonly Builtin[], always: boolean): QuerySuggestion[] {
  if (inCommentOrString(expr)) return [];
  const self = modules[0]!;
  const v = VAR.exec(expr);
  if (v) {
    const start = offset - v[0].length;
    const seen = new Set<string>();
    const out: QuerySuggestion[] = [];
    const locals = self.module.declarations
      .filter((d) => (d.kind === "variable" || d.kind === "param") && d.scope && d.scope.start <= offset && offset <= d.scope.end)
      .sort((a, b) => b.start - a.start);
    const globals = modules.flatMap((m, i) => m.module.declarations.filter((d) => (d.kind === "variable" || d.kind === "param") && !d.scope).map((d) => ({ d, own: i === 0 })));
    for (const d of locals) {
      const label = `$${d.label}`;
      if (seen.has(label)) continue;
      seen.add(label);
      out.push({ label, kind: "variable", insert: escapeSnippet(label), detail: d.kind === "param" ? "parameter" : "variable", start, rank: 0 });
    }
    for (const { d, own } of globals) {
      const label = `$${d.label}`;
      if (seen.has(label)) continue;
      seen.add(label);
      out.push({ label, kind: "variable", insert: escapeSnippet(label), detail: `${own ? "global" : "imported"} ${d.kind === "param" ? "parameter" : "variable"}`, start, rank: 1 });
    }
    return out;
  }
  const w = WORD.exec(expr);
  const word = w?.[0] ?? "";
  const start = offset - word.length;
  const before = expr.slice(0, expr.length - word.length);
  // After `@` or `::` a name is a node test, not a function.
  if (/(@|::)\s*$/.test(before)) return [];
  const builtin = (f: Builtin, prefixed: boolean): QuerySuggestion => {
    const name = prefixed ? `${f.prefix}:${f.name}` : f.name;
    const takesNone = f.variadicFrom === null && f.arities.length === 1 && f.arities[0] === 0;
    const where = URDR_PREFIXES.has(f.prefix) ? "Urðr's own function: it does its work in the database." : `In ${f.namespace}.`;
    return { label: name, kind: "function", insert: call(name, takesNone), detail: arityText(f.arities, f.variadicFrom), documentation: `${f.prefix}:${f.name}. ${where}`, start, rank: 2 };
  };
  const xslt = XSLT_FUNCTIONS.map(([name, arities]): QuerySuggestion => ({
    label: name,
    kind: "function",
    insert: call(name, arities.length === 1 && arities[0] === 0),
    detail: arityText(arities, null),
    documentation: `An XSLT function: ${name}.`,
    start,
    rank: 2,
  }));
  const declared = modules.flatMap((m, i) =>
    m.module.declarations
      .filter((d) => d.kind === "function")
      .map((d): QuerySuggestion => {
        const name = d.label.replace(/#\d+$/, "");
        return {
          label: name,
          kind: "function",
          insert: call(name, d.arity === 0),
          detail: arityText([d.arity ?? 0], null),
          documentation: i === 0 ? "Declared in this stylesheet." : `Declared in ${m.uri.slice(m.uri.lastIndexOf("/") + 1)}.`,
          start,
          rank: 1,
        };
      }),
  );
  const colon = word.indexOf(":");
  if (colon >= 0) {
    const prefix = word.slice(0, colon);
    return [...builtins.filter((f) => f.prefix === prefix).map((f) => builtin(f, true)), ...declared.filter((d) => d.label.startsWith(`${prefix}:`))];
  }
  if (!word && !always) return [];
  return [...declared, ...xslt, ...builtins.filter((f) => f.prefix === "fn").map((f) => builtin(f, false))];
}

/** Template or mode names where an attribute names one. */
function nameSuggestions(modules: Loaded[], offset: number, kind: "template" | "mode", typed: string): QuerySuggestion[] {
  const start = offset - typed.length;
  const names = new Map<string, string>();
  for (const [i, m] of modules.entries()) {
    for (const d of m.module.declarations) if (d.kind === kind) names.set(d.label, i === 0 ? "in this stylesheet" : `in ${m.uri.slice(m.uri.lastIndexOf("/") + 1)}`);
    if (kind === "mode") {
      for (const r of m.module.references) if (r.kind === "mode") names.set(m.text.slice(r.start, r.end), names.get(m.text.slice(r.start, r.end)) ?? "used in templates");
    }
  }
  const out: QuerySuggestion[] = [...names].filter(([n]) => n && !n.startsWith("#")).map(([label, detail]) => ({ label, kind: "variable", insert: escapeSnippet(label), detail, start, rank: 0 }));
  if (kind === "mode") for (const m of ["#default", "#current", "#unnamed", "#all"]) out.push({ label: m, kind: "keyword", insert: m, start, rank: 1 });
  return out;
}

export type XsltSuggestion = { kind: "xml"; suggestion: Suggestion } | { kind: "query"; suggestion: QuerySuggestion };

/** The suggestions at `offset` of `modules[0]` (the open stylesheet; the
 * rest are what it includes or imports), with `schema` the outline of
 * the XSLT schema, `outputs` those of the output schemas, `docs` what
 * they document, and `inputs` the schemas of the documents it reads. */
export function suggestXslt(modules: Loaded[], offset: number, schema: Outline | undefined, builtins: readonly Builtin[], outputs: Outline[] = [], docs?: Docs, inputs: Inputs = new Map()): XsltSuggestion[] {
  const self = modules[0];
  if (!self) return [];
  const text = self.text;
  const expr = expressionBefore(self, offset);
  if (expr !== undefined) {
    const found = pathNames(modules, offset, inputs);
    const names = (found?.names ?? []).map((n): QuerySuggestion => ({ ...n, insert: escapeSnippet(n.label) }));
    // Once names are listed the list stays open while a name is typed, so
    // it has the functions too.
    const rest = found?.only ? [] : expressionSuggestions(modules, offset, expr, builtins, names.length > 0);
    return [...names, ...rest].map((s) => ({ kind: "query", suggestion: s }));
  }
  const { place } = contextAt(text, offset);
  const called = place.kind === "value" && place.attribute === "name" ? calledTemplate(text, offset) : undefined;
  if (called && place.kind === "value") {
    const start = offset - place.partial.length;
    const params = modules.flatMap((m) => m.module.declarations).find((d) => d.kind === "template" && d.name === called.template)?.params ?? [];
    return params.map((p) => ({
      kind: "query",
      suggestion: { label: p.label, kind: "variable", insert: escapeSnippet(p.label), detail: `${p.type ?? "parameter"}${p.required ? ", required" : ""}`, start, rank: p.required ? 0 : 1 },
    }));
  }
  const named = nameListAt(text, offset);
  if (named) return nameSuggestions(modules, offset, named.kind, named.typed).map((s) => ({ kind: "query", suggestion: s }));
  const index = schema ? stylesheetIndex(schema, text, offset, outputs, docs) : new Index(documentOutline(text, offset), { elements: new Map(), attributes: new Map() });
  return suggest(text, offset, index).map((s) => ({ kind: "xml", suggestion: s }));
}
