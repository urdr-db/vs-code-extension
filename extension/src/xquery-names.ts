// The element and attribute names to suggest in the paths of an XQuery
// file, from the schemas of the documents it reads (`Inputs`). What a
// step stands under is read back from the text: the step before it, the
// path a predicate belongs to, or what a variable was given
// (`for $p in //tei:person return $p/`). The names the schema allows
// there come first; the others stay on offer, as documents and schemas
// differ.
import { STANDARD_PREFIXES, type Declaration, type Loaded } from "./code-nav.ts";
import { TEI_NS, XHTML_NS } from "./output-schemas.ts";
import type { Index, Name, OutlineElement } from "./suggest.ts";
import { nameOf, written, type Inputs, type NameSuggestion } from "./xpath-names.ts";
import { BEFORE_OPERAND, endsOperand, tokenize, type Token, type Tokens } from "./xquery-tokens.ts";

/** Prefixes that say which namespace is meant before it is declared. */
export const USUAL_PREFIXES: Record<string, string> = { tei: TEI_NS, html: XHTML_NS, xhtml: XHTML_NS };

/** What a query's names mean at one place. */
interface Scope {
  scope: Map<string, string>;
  elementNamespace: string;
}

const NC = String.raw`[\p{L}_][\p{L}\p{N}\p{M}_.\-·]*`;
const WORD = new RegExp(`(?:${NC}:)?(?:${NC})?$`, "u");
const PROBE = "urdr-probe";

const uriOf = (t: Token | undefined) => (t?.kind === "string" ? t.text.slice(1, -1).replace(/&amp;/g, "&") : undefined);

/** The namespaces the query declares, and those the elements around
 * `offset` bind. */
function scopeAt({ tokens, bindings }: Tokens, offset: number): Scope {
  const scope = new Map<string, string>();
  let elementNamespace = "";
  tokens.forEach((t, i) => {
    if (t.kind !== "name" || t.text !== "namespace") return;
    const before = tokens[i - 1]?.text;
    if (before === "element" && tokens[i - 2]?.text === "default") elementNamespace = uriOf(tokens[i + 1]) ?? elementNamespace;
    else if ((before === "declare" || before === "module" || before === "schema") && tokens[i + 1]?.kind === "name" && tokens[i + 2]?.text === "=") {
      const uri = uriOf(tokens[i + 3]);
      if (uri) scope.set(tokens[i + 1]!.text, uri);
    }
  });
  for (const b of [...bindings].sort((a, b) => a.start - b.start)) if (b.start <= offset && offset <= b.end) scope.set(b.prefix, b.uri);
  return { scope, elementNamespace };
}

/** A usual prefix written at the end of `before` that `s` does not
 * declare. */
function undeclared(before: string, s: Scope): { prefix: string; uri: string } | undefined {
  const prefix = /^([^:]+):/.exec(WORD.exec(before)![0])?.[1];
  const uri = prefix && Object.hasOwn(USUAL_PREFIXES, prefix) && !s.scope.has(prefix) ? USUAL_PREFIXES[prefix] : undefined;
  return uri ? { prefix: prefix!, uri } : undefined;
}

/** The namespaces whose elements the query can name at `offset`. */
export function queryNamespaces(text: string, offset: number): Set<string> {
  const s = scopeAt(tokenize(text), offset);
  const usual = undeclared(text.slice(0, offset), s);
  return new Set([...s.scope.values(), ...(s.elementNamespace ? [s.elementNamespace] : []), ...(usual ? [usual.uri] : [])]);
}

/** Where `declare namespace` can be added: after the version and the
 * module's own declaration, before all others. */
function prologStart(text: string, tokens: Token[]): number {
  let end = 0;
  let i = 0;
  if (tokens[0]?.text === "xquery" && ["version", "encoding"].includes(tokens[1]?.text ?? "")) {
    while (i < tokens.length && tokens[i]!.text !== ";") i++;
    end = tokens[i++]?.end ?? text.length;
  }
  if (tokens[i]?.text === "module" && tokens[i + 1]?.text === "namespace") {
    while (i < tokens.length && tokens[i]!.text !== ";") i++;
    end = tokens[i]?.end ?? text.length;
  }
  return end;
}

/** The elements something gives, by name; "root" is a document. */
type Given = Name[] | "root" | undefined;

const ELEMENT_AXES = new Set(["child", "descendant", "descendant-or-self", "self", "parent", "ancestor", "ancestor-or-self", "following-sibling", "preceding-sibling", "following", "preceding"]);
/** Functions that give back items of their first argument. */
const SAME = new Set(["head", "tail", "reverse", "subsequence", "distinct-nodes", "unordered", "exactly-one", "one-or-more", "zero-or-one", "sort", "outermost", "innermost", "remove", "filter"]);
/** How many variables are followed to their values, at most, so that
 * those given in circles end. */
const FOLLOWED = 64;

class Paths {
  readonly tokens: Token[];
  readonly names: Scope;
  readonly declarations: Declaration[];
  private followed = 0;
  constructor(tokens: Token[], names: Scope, declarations: Declaration[]) {
    this.tokens = tokens;
    this.names = names;
    this.declarations = declarations;
  }

  private is(i: number, ...texts: string[]): boolean {
    const t = this.tokens[i];
    return !!t && (t.kind === "symbol" || t.kind === "name") && texts.includes(t.text);
  }

  /** The bracket that the closing one at `i` ends; -1 if there is none. */
  private opening(i: number): number {
    let depth = 0;
    for (; i >= 0; i--) {
      if (this.is(i, ")", "]", "}")) depth++;
      else if (this.is(i, "(", "[", "{") && --depth === 0) return i;
    }
    return -1;
  }

  /** What the step that starts at `i` stands under. */
  under(i: number): Given {
    if (this.is(i - 1, "/")) return endsOperand(this.tokens[i - 2]) ? this.step(i - 2) : "root";
    if (this.is(i - 1, "!")) return this.step(i - 2);
    if (this.is(i - 1, "//")) return undefined;
    return this.context(i);
  }

  /** The context item at `i`: of the path before the bracket around it. */
  private context(i: number): Given {
    let depth = 0;
    for (let k = i - 1; k >= 0; k--) {
      const t = this.tokens[k]!;
      if (t.kind === "close") depth++;
      else if (t.kind === "open" && depth-- === 0) return undefined;
      if (t.kind !== "symbol") continue;
      if (")]}".includes(t.text)) depth++;
      else if ("([{".includes(t.text) && depth-- === 0) {
        if (t.text === "[") return endsOperand(this.tokens[k - 1]) ? this.step(k - 1) : this.context(k);
        if (t.text === "{") return undefined;
        // `a/(b|c)` and `a/f(b)`: the step before the slash.
        const called = this.tokens[k - 1]?.kind === "name" && !BEFORE_OPERAND.has(this.tokens[k - 1]!.text) ? k - 1 : k;
        return this.is(called - 1, "/", "//", "!") ? this.under(called) : this.context(called);
      }
    }
    return undefined;
  }

  /** What the step that ends at `i` gives. */
  private step(i: number): Given {
    while (this.is(i, "]")) i = this.opening(i) - 1;
    const t = this.tokens[i];
    if (!t) return undefined;
    if (t.kind === "variable") return this.variable(t);
    if (this.is(i, ".")) return this.under(i);
    if (this.is(i, ")")) {
      const open = this.opening(i);
      const name = this.tokens[open - 1];
      if (open < 0) return undefined;
      if (name?.kind !== "name" || BEFORE_OPERAND.has(name.text)) return this.result(open + 1, i - 1);
      if (name.text === "element" || name.text === "schema-element") return this.element(this.tokens[open + 1]);
      if (name.text === "root") return "root";
      if (!SAME.has(name.text.replace(/^fn:/, ""))) return undefined;
      let depth = 0;
      let end = open + 1;
      for (; end < i; end++) {
        if (this.is(end, "(", "[", "{")) depth++;
        else if (this.is(end, ")", "]", "}")) depth--;
        else if (!depth && this.is(end, ",")) break;
      }
      return this.result(open + 1, end - 1);
    }
    if (t.kind !== "name" || this.is(i - 1, "@", "?", ":", "#")) return undefined;
    if (this.is(i - 1, "::") && !ELEMENT_AXES.has(this.tokens[i - 2]!.text)) return undefined;
    return this.element(t);
  }

  private element(t: Token | undefined): Given {
    const name = t?.kind === "name" ? nameOf(t.text, this.names) : undefined;
    return name && [name];
  }

  /** What the expression from token `from` to `to` gives, if it is a
   * path, or some with `|` between them. */
  private result(from: number, to: number): Given {
    const ends: number[] = [];
    let depth = 0;
    let operand = false;
    for (let i = from; i <= to; i++) {
      const t = this.tokens[i]!;
      if (this.is(i, ")", "]", "}")) {
        depth--;
        operand = true;
        continue;
      }
      if (this.is(i, "(", "[", "{")) {
        // A FLWOR's or a constructor's braces.
        if (!depth && t.text === "{") return undefined;
        depth++;
        continue;
      }
      if (depth) continue;
      const step = this.is(i - 1, "/", "//", "::", "@") && i > from;
      if (this.is(i, "|", "union") && operand) {
        ends.push(i - 1);
        operand = false;
      } else if (this.is(i, "/", "//", "!", "::")) operand = false;
      else if (this.is(i, "@")) operand = false;
      else if (this.is(i, ".", "..", "*") || t.kind === "variable" || (t.kind === "name" && (step || !BEFORE_OPERAND.has(t.text)))) {
        // Two in a row: an operator or a keyword.
        if (operand) return undefined;
        operand = true;
      } else return undefined;
    }
    if (to < from || !operand) return undefined;
    const out: Name[] = [];
    for (const end of [...ends, to]) {
      const given = this.step(end);
      if (!Array.isArray(given)) return ends.length ? undefined : given;
      out.push(...given);
    }
    return out;
  }

  private variable(t: Token): Given {
    if (this.followed >= FOLLOWED) return undefined;
    const d = this.declarations
      .filter((d) => (d.kind === "variable" || d.kind === "param") && d.label === `$${t.text}` && d.start < t.start && (!d.scope || (d.scope.start <= t.start && t.start <= d.scope.end)))
      .sort((a, b) => Number(!a.scope) - Number(!b.scope) || b.start - a.start)[0];
    if (!d) return undefined;
    const typed = d.type && /^(?:schema-)?element\(\s*([^\s,()*]+)/.exec(d.type)?.[1];
    if (typed) {
      const name = nameOf(typed, this.names);
      return name && [name];
    }
    if (d.type?.startsWith("document-node(")) return "root";
    if (d.value === undefined) return undefined;
    let from = this.tokens.findIndex((x) => x.start >= d.end && (x.text === ":=" || (x.kind === "name" && x.text === "in"))) + 1;
    if (!from || !this.tokens[from]) return undefined;
    const end = this.tokens[from]!.start + d.value.trimEnd().length;
    let to = from;
    while (this.tokens[to + 1] && this.tokens[to + 1]!.end <= end) to++;
    this.followed++;
    return this.result(from, to);
  }
}

export interface QueryNames {
  names: NameSuggestion[];
  /** Nothing but names fits: after `@` or an axis. */
  only: boolean;
  /** The step comes right after a `/`, `//`, `@` or an axis. */
  step: boolean;
  /** What to add to the query with a name whose prefix it does not
   * declare. */
  declare?: { at: number; text: string };
}

/** The names to suggest at `offset` of `here`; undefined where no step
 * can stand. In namespaces without a schema, the names the query itself
 * uses are offered. */
export function suggestQueryNames(here: Loaded, offset: number, inputs: Inputs): QueryNames | undefined {
  const text = here.text;
  const before = text.slice(0, offset);
  const word = WORD.exec(before)![0];
  const start = offset - word.length;
  // A name in place of what is typed shows whether this is code, and not
  // a string, a comment or the text of an element.
  const read = tokenize(text.slice(0, start) + PROBE);
  const at = read.tokens.findIndex((t) => t.start === start && t.kind === "name");
  if (at < 0) return undefined;
  const { tokens } = read;
  // Also what is declared after the cursor: a prolog may be long.
  const names = scopeAt(tokenize(text), offset);
  const usual = undeclared(before, names);
  if (usual) names.scope.set(usual.prefix, usual.uri);

  let first = at;
  let axis = "child";
  if (tokens[at - 1]?.text === "@") (axis = "attribute"), (first = at - 1);
  else if (tokens[at - 1]?.text === "::") (axis = tokens[at - 2]?.text ?? ""), (first = at - 2);
  const only = first < at;
  const previous = tokens[first - 1];
  const test = previous?.text === "(" && /^(?:schema-)?(element|attribute)$/.exec(tokens[first - 2]?.text ?? "")?.[1];
  const slash = previous?.kind === "symbol" && ["/", "//"].includes(previous.text);
  if (!slash && previous && (["$", "?", "#", "%", ":"].includes(previous.text) || endsOperand(previous) || ["as", "of"].includes(previous.text))) return undefined;
  if (axis === "namespace") return undefined;
  const attribute = axis === "attribute" || test === "attribute";
  const paths = new Paths(tokens, names, here.module.declarations);
  const parents = test ? undefined : axis === "child" || axis === "attribute" ? paths.under(first) : undefined;
  const elements = Array.isArray(parents) ? parents.map((n) => inputs.get(n[0])?.element(n)).filter((x): x is OutlineElement => x !== undefined) : [];
  // Where an expression starts, a name is a step only in a predicate, or
  // when its prefix is that of a schema.
  const prefix = /^([^:]+):/.exec(word)?.[1];
  const known = prefix !== undefined && inputs.has(names.scope.get(prefix) ?? "");
  if (!only && !test && !slash && !elements.length && !known) return undefined;

  const out = new Map<string, NameSuggestion>();
  const add = (n: Name, rank: number, index: Index | undefined, detail?: string) => {
    const label = written(n, names, attribute);
    const key = `${n[0]}\u0000${n[1]}`;
    if (!label || out.has(key)) return;
    out.set(key, { label, kind: attribute ? "attribute" : "element", detail, documentation: (attribute ? index?.docs.attributes : index?.docs.elements)?.get(n[1]), start, rank });
  };
  for (const el of elements) {
    const index = inputs.get(el.name[0]);
    if (attribute) for (const a of el.attributes) add(a.name, 0, index, a.values.length ? a.values.slice(0, 6).join(" | ") : `on <${el.name[1]}>`);
    else for (const c of el.children) add(c, 0, inputs.get(c[0]), `in <${el.name[1]}>`);
  }
  for (const index of new Set(inputs.values())) {
    for (const el of index.outline.elements) {
      if (attribute) for (const a of el.attributes) add(a.name, 1, index);
      else if (inputs.get(el.name[0]) === index) add(el.name, parents === "root" && el.top ? 0 : 1, index);
    }
  }
  if (slash || only) {
    for (const n of usedNames(text, names, attribute, start)) if (attribute ? !inputs.size : !inputs.has(n[0])) add(n, 1, undefined, "used in this query");
  }
  const declare = usual && out.size ? prologStart(text, tokenize(text).tokens) : undefined;
  return {
    names: [...out.values()],
    only: only || !!test,
    step: slash || only,
    ...(declare !== undefined && { declare: { at: declare, text: `${declare ? "\n" : ""}declare namespace ${usual!.prefix} = "${usual!.uri}";${declare ? "" : "\n"}` } }),
  };
}

/** The names of the steps that follow a slash, an `@` or an axis in the
 * query, but the one at `typed`. */
function usedNames(text: string, names: Scope, attribute: boolean, typed: number): Name[] {
  const { tokens } = tokenize(text);
  const out: Name[] = [];
  tokens.forEach((t, i) => {
    if (t.kind !== "name" || t.start === typed || ["(", "::", ":", "#", "{"].includes(tokens[i + 1]?.text ?? "")) return;
    const before = tokens[i - 1]?.text ?? "";
    const isAttribute = before === "@" || (before === "::" && tokens[i - 2]?.text === "attribute");
    if (isAttribute !== attribute || !(isAttribute || ["/", "//", "::"].includes(before))) return;
    const name = nameOf(t.text, attribute ? { ...names, elementNamespace: "" } : names);
    if (name && !Object.values(STANDARD_PREFIXES).includes(name[0])) out.push(name);
  });
  return out;
}
