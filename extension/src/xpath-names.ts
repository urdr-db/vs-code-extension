// The element and attribute names in the XPath of a stylesheet: which
// to suggest where a path is being written, what one means, and those
// the schema of the documents does not have. Where a step stands under
// another whose name is given (`tei:div/`), or in a template that matches
// one, the names the schema allows there come first; the others stay on
// offer, as documents and schemas differ.
import { expand, type Expression, type Loaded } from "./code-nav.ts";
import { documentOutline } from "./document-outline.ts";
import { distance } from "./fixes.ts";
import { TEI_NS, XHTML_NS } from "./output-schemas.ts";
import type { Index, Name, OutlineElement } from "./suggest.ts";
import { xpathTokens } from "./xpath-tokens.ts";

/** Schemas of the documents read, by namespace. */
export type Inputs = ReadonlyMap<string, Index>;

const XML_NS = "http://www.w3.org/XML/1998/namespace";
const NC = "[\\p{L}_][\\p{L}\\p{N}\\p{M}_.\\-·]*";

/** `expr` with its strings and comments blanked out, so that offsets are
 * unchanged. */
function mask(expr: string): string {
  let out = expr;
  for (const t of xpathTokens(expr)) {
    if (t.type === "xpathString" || t.type === "xpathComment") out = out.slice(0, t.start) + (t.type === "xpathString" ? "'" : " ").repeat(t.end - t.start) + out.slice(t.end);
  }
  return out;
}

/** What a step may stand under: elements by name, the document, or
 * unknown. */
type Parents = Name[] | "root" | undefined;

const nameOf = (qname: string, e: Expression): Name | undefined => {
  const m = /^Q\{([^}]*)\}(.*)$/.exec(expand(qname, (p) => e.scope.get(p), e.elementNamespace));
  return m && !m[1]!.startsWith("urn:unbound:") ? [m[1]!, m[2]!] : undefined;
};

/** Where the bracket that `at` (a closing one) ends begins; -1 if it
 * does not. */
function opening(text: string, at: number): number {
  let depth = 0;
  for (let i = at; i >= 0; i--) {
    if (")]}".includes(text[i]!)) depth++;
    else if ("([{".includes(text[i]!) && --depth === 0) return i;
  }
  return -1;
}

const STEP = new RegExp(`(?:([a-z-]+)::\\s*|(@)\\s*)?((?:${NC}:)?${NC}|\\.)$`, "u");

/** The elements the step that ends `text` (masked) gives. */
function lastStep(text: string, e: Expression, context: Parents): Parents {
  let t = text.trimEnd();
  while (t.endsWith("]")) t = t.slice(0, Math.max(0, opening(t, t.length - 1))).trimEnd();
  const m = STEP.exec(t);
  if (!m) return undefined;
  const before = t[m.index - 1] ?? "";
  if (/[$}:?@\w.*]/.test(before)) return undefined;
  if (m[3] === ".") return before === "/" ? undefined : context;
  if (m[2] || (m[1] && !["child", "descendant", "descendant-or-self", "self", "parent", "ancestor", "ancestor-or-self", "following-sibling", "preceding-sibling", "following", "preceding"].includes(m[1]))) return undefined;
  const name = nameOf(m[3]!, e);
  return name && [name];
}

/** What an expression's result, or what a pattern matches, is: the
 * elements its alternatives end in, when all are given by name. */
function results(text: string, e: Expression, context: Parents): Parents {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if ("([{".includes(text[i]!)) depth++;
    else if (")]}".includes(text[i]!)) depth--;
    else if (!depth && text[i] === "|" && text[i + 1] !== "|" && text[i - 1] !== "|") (parts.push(text.slice(from, i)), (from = i + 1));
    // A comma, or an operator: the last name need not be the result.
    else if (!depth && (text[i] === "," || text[i] === "!" || /^\s(?:return|else|then|union|except|intersect)\s/.test(text.slice(i, i + 12)))) return undefined;
  }
  parts.push(text.slice(from));
  const all = parts.map((p) => lastStep(p, e, context));
  return all.every((p): p is Name[] => Array.isArray(p)) ? all.flat() : undefined;
}

// The expressions of a module by where they start, and what each gives.
const byStart = new WeakMap<Loaded, Map<number, Expression>>();
const given = new WeakMap<Expression, { is: Parents }>();

/** The context node of an expression, from the template or loop around
 * it. */
function contextOf(here: Loaded, e: Expression): Parents {
  if (!e.context) return undefined;
  let all = byStart.get(here);
  if (!all) byStart.set(here, (all = new Map((here.module.expressions ?? []).map((x) => [x.start, x]))));
  const around = all.get(e.context.start);
  if (!around || around === e) return undefined;
  let found = given.get(around);
  if (!found) given.set(around, (found = { is: results(mask(here.text.slice(around.start, around.end)), around, contextOf(here, around)) }));
  return found.is;
}

/** For the name that starts at `at` in `text` (masked): the axis it is
 * on, and what its step stands under. */
function stepAt(text: string, at: number, e: Expression, context: Parents): { axis: string; parents: Parents } {
  let before = text.slice(0, at).trimEnd();
  let axis = "child";
  const named = /([a-z-]+)::$/.exec(before);
  if (named) (axis = named[1]!), (before = before.slice(0, named.index).trimEnd());
  else if (before.endsWith("@")) (axis = "attribute"), (before = before.slice(0, -1).trimEnd());
  const under = (): Parents => {
    let end = before.length;
    for (;;) {
      const t = text.slice(0, end).trimEnd();
      if (t.endsWith("//")) return undefined;
      if (t.endsWith("/")) {
        const step = t.slice(0, -1).trimEnd();
        return !step || /[([{,|=<>!+*-]$/.test(step) ? "root" : lastStep(step, e, context);
      }
      // Not after a slash: the step starts a path, whose context is that
      // of the bracket it is in.
      let depth = 0;
      let i = t.length - 1;
      for (; i >= 0; i--) {
        if (")]}".includes(t[i]!)) depth++;
        else if ("([{".includes(t[i]!) && depth-- === 0) break;
      }
      if (i < 0) return context;
      if (t[i] === "{") return undefined;
      if (t[i] === "[") return lastStep(t.slice(0, i), e, context);
      end = i;
    }
  };
  return { axis, parents: ["child", "attribute"].includes(axis) ? under() : undefined };
}

/** Whether what ends `text` (masked) is complete, so that an operator,
 * not a step, comes next. */
function afterOperand(text: string): boolean {
  const t = text.trimEnd();
  if (!t) return false;
  const last = xpathTokens(t).at(-1);
  if (last && last.end === t.length) return ["xpathString", "xpathNumber", "xpathVariable", "xpathName", "xpathAttribute", "xpathFunction"].includes(last.type);
  return /[)\]}.'?]$/.test(t);
}

export interface NameSuggestion {
  label: string;
  kind: "element" | "attribute";
  detail?: string;
  documentation?: string;
  start: number;
  /** 0 for what the schema allows there, 1 for the rest. */
  rank: number;
}

const written = (n: Name, e: Expression, attribute: boolean): string | undefined => {
  if (n[0] === XML_NS) return `xml:${n[1]}`;
  if (n[0] === (attribute ? "" : e.elementNamespace)) return n[1];
  for (const [p, uri] of e.scope) if (p && uri === n[0]) return `${p}:${n[1]}`;
  return undefined;
};

const key = (n: Name) => `${n[0]}\u0000${n[1]}`;

/** The namespaces the expressions of `modules` can name elements in. */
export function readNamespaces(here: Loaded): Set<string> {
  const out = new Set<string>();
  const seen = new Set<Map<string, string>>();
  for (const e of here.module.expressions ?? []) {
    if (e.elementNamespace) out.add(e.elementNamespace);
    if (seen.has(e.scope)) continue;
    seen.add(e.scope);
    for (const [p, uri] of e.scope) if (p) out.add(uri);
  }
  return out;
}

/** The names to suggest at the end of the expression `e`, which `here`
 * has up to the cursor. `used` are the stylesheet's modules, whose own
 * names are offered in namespaces without a schema. Undefined where no
 * step can stand. */
export function suggestNames(here: Loaded, e: Expression, inputs: Inputs, used: Loaded[]): { names: NameSuggestion[]; only: boolean } | undefined {
  const raw = here.text.slice(e.start, e.end);
  const text = mask(raw);
  if (text !== raw && /['"]$/.test(raw) === false && xpathTokens(raw).at(-1)?.type === "xpathComment") return undefined;
  const word = new RegExp(`(?:${NC}:)?(?:${NC})?$`, "u").exec(text)![0];
  const at = text.length - word.length;
  const before = text.slice(0, at);
  if (/[$?}#]\s*$/.test(before) || (afterOperand(before) && !/[/@:]\s*$/.test(before))) return undefined;
  const { axis, parents } = stepAt(text, at, e, contextOf(here, e));
  if (axis === "namespace") return undefined;
  const attribute = axis === "attribute";
  const elements = Array.isArray(parents) ? parents.map((n) => inputs.get(n[0])?.element(n)).filter((x): x is OutlineElement => x !== undefined) : [];
  const start = e.start + at;
  const out = new Map<string, NameSuggestion>();
  const add = (n: Name, rank: number, index: Index | undefined, detail?: string) => {
    const label = written(n, e, attribute);
    if (!label || out.has(key(n))) return;
    out.set(key(n), { label, kind: attribute ? "attribute" : "element", detail, documentation: (attribute ? index?.docs.attributes : index?.docs.elements)?.get(n[1]), start, rank });
  };
  const bare = (s: string) => `<${s}>`;
  for (const el of elements) {
    const index = inputs.get(el.name[0]);
    if (attribute) for (const a of el.attributes) add(a.name, 0, index, a.values.length ? a.values.slice(0, 6).join(" | ") : `on ${bare(el.name[1])}`);
    else for (const c of el.children) add(c, 0, inputs.get(c[0]), `in ${bare(el.name[1])}`);
  }
  for (const index of new Set(inputs.values())) {
    for (const el of index.outline.elements) {
      if (attribute) for (const a of el.attributes) add(a.name, 1, index);
      else if (inputs.get(el.name[0]) === index) add(el.name, parents === "root" && el.top ? 0 : 1, index);
    }
  }
  for (const m of used) {
    for (const t of nameTests(m)) {
      // Not the word being typed.
      if (m.uri === here.uri && t.start === start) continue;
      if (t.attribute === attribute && (attribute ? !inputs.size : !inputs.has(t.name[0]))) add(t.name, 1, undefined, "used in this stylesheet");
    }
  }
  return { names: [...out.values()], only: attribute || /::\s*$/.test(before) };
}

export interface NameTest {
  name: Name;
  attribute: boolean;
  start: number;
  end: number;
  expression: Expression;
  /** For an attribute: the elements its step stands under. */
  parents?: Parents;
}

/** The names of elements and attributes in the expressions of `m`. */
export function nameTests(m: Loaded): NameTest[] {
  const out: NameTest[] = [];
  for (const e of m.module.expressions ?? []) {
    const raw = m.text.slice(e.start, e.end);
    if (!/[\p{L}_]/u.test(raw)) continue;
    let masked: string | undefined;
    for (const t of xpathTokens(raw)) {
      if (t.type !== "xpathName" && t.type !== "xpathAttribute") continue;
      const before = raw.slice(0, t.start);
      const after = raw.slice(t.end);
      // Not `$map?key`, `*:name`, `name:*`, `f#1`, `Q{…}name`, a
      // function's or type's name, or the target of an instruction.
      if (/[?}]\s*$|(?:^|[^:]):$/.test(before) || /^(?::\*|#|\{|\s*\()/.test(after)) continue;
      if (/processing-instruction\(\s*$|\b(?:as|of)\s+$|\bschema-(?:element|attribute)\(\s*$|\b(?:element|attribute|document-node)\([^()]*,\s*$/.test(before)) continue;
      const written = raw.slice(t.start, t.end).replace(/^@/, "");
      if (written.includes("*")) continue;
      const axis = /([a-z-]+)::\s*$/.exec(before)?.[1];
      if (axis === "namespace") continue;
      const attribute = t.type === "xpathAttribute" || axis === "attribute" || /\battribute\(\s*$/.test(before);
      const name = nameOf(written, attribute ? { ...e, elementNamespace: "" } : e);
      if (!name) continue;
      const start = e.start + t.end - written.length;
      const test: NameTest = { name, attribute, start, end: e.start + t.end, expression: e };
      if (attribute) {
        masked ??= mask(raw);
        test.parents = stepAt(masked, t.type === "xpathAttribute" ? t.start + 1 : t.start, e, contextOf(m, e)).parents;
      }
      out.push(test);
    }
  }
  return out;
}

/** The name test at `offset`, described from the schema. */
export function hoverName(here: Loaded, offset: number, inputs: Inputs): { markdown: string; start: number; end: number } | undefined {
  const t = nameTests(here).find((x) => x.start <= offset && offset <= x.end);
  if (!t) return undefined;
  const list = (names: string[], max = 25) => (names.length > max ? `${names.slice(0, max).join(", ")} and ${names.length - max} more` : names.join(", "));
  const shown = here.text.slice(t.start, t.end);
  if (!t.attribute) {
    const index = inputs.get(t.name[0]);
    const el = index?.element(t.name);
    if (!index || !el) return undefined;
    const parts = [`**<${shown}>**`];
    const doc = index.docs.elements.get(t.name[1]);
    if (doc) parts.push(doc);
    if (el.attributes.length) parts.push(`Attributes: ${list(el.attributes.map((a) => a.name[1]))}`);
    if (el.children.length) parts.push(`May contain: ${list(el.children.map((c) => c[1]))}`);
    return { markdown: parts.join("\n\n"), start: t.start, end: t.end };
  }
  const owners = Array.isArray(t.parents) ? t.parents : [];
  for (const o of owners) {
    const index = inputs.get(o[0]);
    const a = index?.element(o)?.attributes.find((x) => key(x.name) === key(t.name));
    if (!index || !a) continue;
    const parts = [`**@${shown}** on <${o[1]}>`];
    const doc = index.docs.attributes.get(t.name[1]);
    if (doc) parts.push(doc);
    if (a.values.length) parts.push(`Values: ${list(a.values.map((v) => `\`${v}\``))}`);
    return { markdown: parts.join("\n\n"), start: t.start, end: t.end };
  }
  return undefined;
}

export interface UnknownName {
  start: number;
  end: number;
  message: string;
  /** Another name so close that this one is likely a slip. */
  close?: string;
}

const letters = (s: string) => [...s.toLowerCase()].sort().join("");

/** The name among `names` that `name` is likely a slip for: the same but
 * for case, or with a letter or two more, less or different. */
function slip(name: string, names: Iterable<string>): string | undefined {
  let best: string | undefined;
  let least = name.length < 4 ? 0 : name.length < 8 ? 1 : 2;
  for (const n of names) {
    if (Math.abs(n.length - name.length) > least) continue;
    // Two letters swapped are one slip.
    const d = letters(n) === letters(name) ? Math.min(1, distance(name, n)) : distance(name, n);
    if (d < least || (d === least && best === undefined)) (best = n), (least = d);
  }
  return best;
}

const schemaName = (namespace: string) => (namespace === TEI_NS ? "The TEI schema" : namespace === XHTML_NS ? "The HTML schema" : "The schema for its namespace");

/** What the stylesheet writes itself, which it may read back: elements by
 * name, and the local names of those and of attributes made by
 * xsl:element and xsl:attribute. */
function ownNames(modules: Loaded[]): { element: (n: Name) => boolean; attribute: (local: string) => boolean } {
  const literal = new Set(modules.flatMap((m) => documentOutline(m.text).elements.map((e) => key(e.name))));
  const made = (what: string) =>
    new Set(modules.flatMap((m) => [...m.text.matchAll(new RegExp(`<[\\w.-]+:${what}\\s[^>]*?\\bname\\s*=\\s*["'](?:[\\w.-]+:)?([\\w.-]+)["']`, "g"))].map((x) => x[1]!)));
  const elements = made("element");
  const attributes = made("attribute");
  return { element: (n) => literal.has(key(n)) || elements.has(n[1]), attribute: (local) => attributes.has(local) };
}

/** The names in `modules[0]` that the schemas don't have. Names the
 * stylesheet itself writes are left out: it may read back what it made. */
export function unknownNames(modules: Loaded[], inputs: Inputs): UnknownName[] {
  const here = modules[0];
  if (!here || !inputs.size) return [];
  let own: ReturnType<typeof ownNames> | undefined;
  const writes = (n: Name) => (own ??= ownNames(modules)).element(n);
  const out: UnknownName[] = [];
  for (const t of nameTests(here)) {
    const shown = here.text.slice(t.start, t.end);
    const prefix = shown.slice(0, shown.length - t.name[1].length);
    if (!t.attribute) {
      const index = inputs.get(t.name[0]);
      if (!index || index.element(t.name) || writes(t.name)) continue;
      const close = slip(t.name[1], index.outline.elements.filter((e) => e.name[0] === t.name[0]).map((e) => e.name[1]));
      out.push({ start: t.start, end: t.end, close: close && prefix + close, message: `${schemaName(t.name[0])} has no element ${shown}.${close ? ` Did you mean ${prefix}${close}?` : ""}` });
      continue;
    }
    // An attribute, on an element that is known.
    if (t.name[0] !== "" || !Array.isArray(t.parents) || !t.parents.length) continue;
    const owners = t.parents.map((n) => inputs.get(n[0])?.element(n));
    if (owners.some((o) => !o || o.anyAttributes) || t.parents.some(writes)) continue;
    const all = new Set(t.parents.flatMap((n) => inputs.get(n[0])!.outline.elements.flatMap((e) => e.attributes.filter((a) => a.name[0] === "").map((a) => a.name[1]))));
    if (all.has(t.name[1]) || (own ??= ownNames(modules)).attribute(t.name[1])) continue;
    const close = slip(t.name[1], [...owners.flatMap((o) => o!.attributes.map((a) => a.name[1])), ...all]);
    out.push({ start: t.start, end: t.end, close, message: `${schemaName(t.parents[0]![0])} has no attribute ${shown}.${close ? ` Did you mean ${close}?` : ""}` });
  }
  return out;
}
