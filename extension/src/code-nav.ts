// Go to Definition, Find All References and the outline for XSLT and
// XQuery: what a module declares (templates, functions, variables,
// modes...) and what it refers to, read from its text by xsl-symbols.ts
// and xquery-symbols.ts, and the modules it includes or imports.

export type SymbolKind = "template" | "match" | "function" | "variable" | "param" | "mode" | "key" | "attribute-set";

/** Something a module declares. */
export interface Declaration {
  kind: SymbolKind;
  /** The expanded name, `Q{uri}local`; for a match template, its pattern. */
  name: string;
  /** As written. */
  label: string;
  /** Where the name is, and the whole declaration. */
  start: number;
  end: number;
  fullStart: number;
  fullEnd: number;
  /** A function's number of parameters. */
  arity?: number;
  /** Where a local variable or parameter can be used; none for a global. */
  scope?: { start: number; end: number };
  /** A match template's modes, as expanded names (`#default` for none). */
  modes?: string[];
  /** Shown next to the name in the outline. */
  detail?: string;
  /** The type in `as`, the expression in `select` or that a query binds,
   * and what a comment or an `xd:doc` before the declaration says. */
  type?: string;
  value?: string;
  doc?: string;
  /** The parameters of a template or function, in order. */
  params?: Parameter[];
  /** XQuery: the clause that binds the variable. */
  binding?: "for" | "let" | "at" | "score" | "count" | "group by" | "window" | "start" | "end" | "some" | "every" | "copy" | "case" | "external";
  /** For an XSLT parameter: the template it belongs to. */
  owner?: { name?: string; match: boolean; tunnel: boolean };
  /** Not written in the text: `$value` in an `xsl:accumulator-rule`. */
  implicit?: boolean;
}

/** A parameter of a template or function. */
export interface Parameter {
  name: string;
  label: string;
  type?: string;
  required: boolean;
  tunnel: boolean;
  /** What xqDoc's `@param` says of it. */
  doc?: string;
}

/** A use of a name. */
export interface Reference {
  kind: "template" | "function" | "variable" | "mode" | "key" | "attribute-set" | "with-param";
  name: string;
  start: number;
  end: number;
  /** A function call's number of arguments, when known. */
  arity?: number;
  /** For `xsl:with-param`: the name of the template called; null for
   * `xsl:apply-templates` and the like, whose templates are not known
   * from the text. */
  template?: string | null;
  /** It may be compiled only sometimes (`use-when`). */
  conditional?: boolean;
}

export interface Module {
  declarations: Declaration[];
  references: Reference[];
  /** The modules it includes or imports, as written (relative URIs). */
  imports: string[];
  /** Calls of functions without a prefix, which are built in. */
  builtinCalls?: Reference[];
  /** XSLT: the `{…}` in text under expand-text="yes": the expressions,
   * without the braces. */
  textTemplates?: Array<{ start: number; end: number }>;
  /** XSLT: every expression and pattern. */
  expressions?: Expression[];
  /** XSLT: it uses packages, extension elements or an imported schema,
   * which may declare names the text does not show. */
  open?: boolean;
}

/** An expression or pattern in a stylesheet. */
export interface Expression {
  start: number;
  end: number;
  /** The prefixes in scope. */
  scope: Map<string, string>;
  /** The namespace of element names without a prefix
   * (`xpath-default-namespace`). */
  elementNamespace: string;
  /** Where the expression or pattern is that gives its context node, such
   * as the `match` of the template around it, when the text shows it. */
  context?: { start: number; end: number };
}

export interface Loaded {
  uri: string;
  text: string;
  module: Module;
}

export interface Place {
  uri: string;
  start: number;
  end: number;
}

/** Prefixes every XPath and XQuery processor knows. */
export const STANDARD_PREFIXES: Record<string, string> = {
  xml: "http://www.w3.org/XML/1998/namespace",
  xs: "http://www.w3.org/2001/XMLSchema",
  fn: "http://www.w3.org/2005/xpath-functions",
  math: "http://www.w3.org/2005/xpath-functions/math",
  map: "http://www.w3.org/2005/xpath-functions/map",
  array: "http://www.w3.org/2005/xpath-functions/array",
  err: "http://www.w3.org/2005/xqt-errors",
};

const EQNAME = /Q\{[^{}]*\}[A-Za-z_À-￿][\w.\-·À-￿]*/y;
const QNAME = /[A-Za-z_À-￿][\w.\-·À-￿]*(?::[A-Za-z_À-￿][\w.\-·À-￿]*)?/y;

/** The expanded name of `qname`, its prefix looked up with `ns`; with no
 * prefix, in `unprefixed`. */
export function expand(qname: string, ns: (prefix: string) => string | undefined, unprefixed = ""): string {
  if (qname.startsWith("Q{")) return qname;
  const colon = qname.indexOf(":");
  if (colon < 0) return `Q{${unprefixed}}${qname}`;
  const prefix = qname.slice(0, colon);
  return `Q{${ns(prefix) ?? STANDARD_PREFIXES[prefix] ?? `urn:unbound:${prefix}`}}${qname.slice(colon + 1)}`;
}

/** The variable uses and function calls in an expression, `$name` and
 * `prefix:name(…)` or `prefix:name#2`, skipping strings and comments;
 * a name without a prefix before `(` is a "word", which may also be a
 * keyword or a node test. A call after `=>` has one argument more.
 * `base` is where the expression starts in the module's text. Inside an
 * attribute, `&quot;` and `&apos;` may delimit strings too. */
export function scanExpression(
  expr: string,
  base: number,
): Array<{ kind: "variable" | "call" | "word"; qname: string; start: number; end: number; arity?: number; firstString?: string }> {
  const out: Array<{ kind: "variable" | "call" | "word"; qname: string; start: number; end: number; arity?: number; firstString?: string }> = [];
  const n = expr.length;
  // Where the string or comment starting at i ends, or i if none starts.
  const skip = (i: number): number => {
    const c = expr[i];
    if (c === "'" || c === '"') {
      let j = i + 1;
      for (;;) {
        const k = expr.indexOf(c, j);
        if (k < 0) return n;
        if (expr[k + 1] === c) j = k + 2;
        else return k + 1;
      }
    }
    for (const entity of ["&quot;", "&apos;"]) {
      if (expr.startsWith(entity, i)) {
        const k = expr.indexOf(entity, i + entity.length);
        return k < 0 ? n : k + entity.length;
      }
    }
    if (expr.startsWith("(:", i)) {
      let depth = 1;
      let j = i + 2;
      while (j < n && depth) {
        if (expr.startsWith("(:", j)) (depth++, (j += 2));
        else if (expr.startsWith(":)", j)) (depth--, (j += 2));
        else j++;
      }
      return j;
    }
    return i;
  };
  // The number of arguments of the call whose "(" is at i.
  const arity = (i: number): number => {
    let depth = 0;
    let commas = 0;
    let any = false;
    for (let j = i; j < n; ) {
      const k = skip(j);
      if (k > j) {
        any = true;
        j = k;
        continue;
      }
      const c = expr[j]!;
      if (c === "(" || c === "[" || c === "{") depth++;
      else if (c === ")" || c === "]" || c === "}") {
        depth--;
        if (depth === 0) return any ? commas + 1 : 0;
      } else if (c === "," && depth === 1) commas++;
      else if (depth >= 1 && !/\s/.test(c)) any = true;
      j++;
    }
    return any ? commas + 1 : 0;
  };
  const nameFrom = (j: number): string | undefined => {
    for (const re of [EQNAME, QNAME]) {
      re.lastIndex = j;
      const m = re.exec(expr);
      if (m) return m[0];
    }
    return undefined;
  };
  // 1 for a call after the arrow operator, whose left side is the first
  // argument.
  const arrow = (i: number) => (/=(?:>|&gt;)\s*$/.test(expr.slice(Math.max(0, i - 40), i)) ? 1 : 0);
  let i = 0;
  while (i < n) {
    const k = skip(i);
    if (k > i) {
      i = k;
      continue;
    }
    const c = expr[i]!;
    if (c === "$") {
      let j = i + 1;
      while (/\s/.test(expr[j] ?? "")) j++;
      const name = nameFrom(j);
      if (name) {
        out.push({ kind: "variable", qname: name, start: base + j, end: base + j + name.length });
        i = j + name.length;
        continue;
      }
    } else if (/[A-Za-z_À-￿]/.test(c) && !/[\w.\-$:@]/.test(expr[i - 1] ?? "")) {
      const m = [nameFrom(i)!];
      const end = i + m[0]!.length;
      if (m[0]!.includes(":") && expr[end] !== ":") {
        let j = end;
        while (/\s/.test(expr[j] ?? "")) j++;
        if (expr[j] === "(" && expr[j + 1] !== ":") {
          const first = /^\(\s*(?:'([^']*)'|"([^"]*)"|&quot;(.*?)&quot;|&apos;(.*?)&apos;)/.exec(expr.slice(j));
          out.push({ kind: "call", qname: m[0]!, start: base + i, end: base + end, arity: arity(j) + arrow(i), firstString: first ? first[1] ?? first[2] ?? first[3] ?? first[4] : undefined });
        } else if (expr[end] === "#") {
          const a = /^#(\d+)/.exec(expr.slice(end));
          if (a) out.push({ kind: "call", qname: m[0]!, start: base + i, end: base + end, arity: Number(a[1]) });
        }
      } else {
        let j = end;
        while (/\s/.test(expr[j] ?? "")) j++;
        if (expr[j] === "(" && expr[j + 1] !== ":") {
          // key('name', …): a use of the key.
          const first = m[0] === "key" ? /^\(\s*(?:'([^']*)'|"([^"]*)"|&quot;(.*?)&quot;|&apos;(.*?)&apos;)/.exec(expr.slice(j)) : null;
          if (first) out.push({ kind: "call", qname: m[0]!, start: base + i, end: base + end, firstString: first[1] ?? first[2] ?? first[3] ?? first[4] });
          out.push({ kind: "word", qname: m[0]!, start: base + i, end: base + end, arity: arity(j) + arrow(i) });
        }
      }
      i = end;
      continue;
    }
    i++;
  }
  return out;
}

/** Whether the `$name` from `start` to `end` in `expr` binds the
 * variable (`for $x in`, `let $x :=`, `some $x in`, `at $i`, a parameter
 * in `function($x)`) rather than uses it. */
export function binds(expr: string, start: number, end: number): boolean {
  const before = expr.slice(Math.max(0, start - 40), start - 1);
  const after = expr.slice(end, end + 20);
  return /\b(?:let|for|some|every|at|count|start|end|previous|next|tumbling\s+window|sliding\s+window)\s*$/.test(before) || /^\s*(?::=|in\b)/.test(after) || inlineParameter(expr, start - 1);
}

/** Whether `at` is in the parameter list of an inline function: the
 * bracket open there follows `function`. */
function inlineParameter(expr: string, at: number): boolean {
  if (!/[(,]\s*$/.test(expr.slice(Math.max(0, at - 40), at))) return false;
  let depth = 0;
  for (let i = at - 1; i >= 0 && i > at - 2000; i--) {
    const c = expr[i]!;
    if (c === ")") depth++;
    else if (c === "(" && depth-- === 0) return /(?:^|[^\w.$:-])(?:function|fn)\s*$/.test(expr.slice(Math.max(0, i - 40), i));
    else if (c === "{" || c === "}") return false;
  }
  return false;
}

/** The declaration a reference in `here` means, looking in the modules
 * `all` (here among them): the innermost local one in scope, else a
 * global one, here first. */
export function resolve(ref: Reference, here: Loaded, all: Loaded[]): Array<Declaration & { uri: string }> {
  if (ref.kind === "with-param") {
    if (!ref.template) return [];
    return [here, ...all.filter((m) => m.uri !== here.uri)].flatMap((m) =>
      m.module.declarations.filter((d) => d.kind === "param" && d.name === ref.name && d.owner?.name === ref.template).map((d) => ({ ...d, uri: m.uri })),
    );
  }
  const kinds: SymbolKind[] =
    ref.kind === "variable" ? ["variable", "param"] : ref.kind === "mode" ? ["mode"] : ref.kind === "function" ? ["function"] : [ref.kind];
  if (ref.kind === "variable") {
    const local = here.module.declarations
      .filter((d) => kinds.includes(d.kind) && d.name === ref.name && d.scope && d.scope.start <= ref.start && ref.start <= d.scope.end)
      .sort((a, b) => b.scope!.start - a.scope!.start)[0];
    if (local) return [{ ...local, uri: here.uri }];
  }
  const modules = [here, ...all.filter((m) => m.uri !== here.uri)];
  const out: Array<Declaration & { uri: string }> = [];
  for (const m of modules) {
    for (const d of m.module.declarations) {
      if (!kinds.includes(d.kind) || d.name !== ref.name || d.scope) continue;
      if (ref.kind === "function" && ref.arity !== undefined && d.arity !== undefined && d.arity !== ref.arity) continue;
      out.push({ ...d, uri: m.uri });
    }
  }
  // Without a declaration, a mode is still where the templates in it are.
  if (ref.kind === "mode") {
    for (const m of modules) {
      for (const d of m.module.declarations) if (d.kind === "match" && d.modes?.includes(ref.name)) out.push({ ...d, uri: m.uri });
    }
  }
  return ref.kind === "variable" ? out.slice(0, 1) : out;
}

/** What is at `offset` in `here`: a reference, or the name of a
 * declaration, as the reference it would be. */
export function targetAt(here: Loaded, offset: number): { ref: Reference; declaration?: Declaration } | undefined {
  const ref = here.module.references.find((r) => r.start <= offset && offset <= r.end);
  if (ref) return { ref };
  const d = here.module.declarations.find((x) => x.start <= offset && offset <= x.end && x.kind !== "match" && !x.implicit);
  if (!d) return undefined;
  const kind = d.kind === "param" ? "variable" : (d.kind as Reference["kind"]);
  return { ref: { kind, name: d.name, start: d.start, end: d.end, arity: d.arity }, declaration: d };
}

/** Where what is at `offset` is declared. */
export function definitions(here: Loaded, offset: number, all: Loaded[]): Place[] {
  const t = targetAt(here, offset);
  if (!t || t.declaration) return [];
  return resolve(t.ref, here, all).map((d) => ({ uri: d.uri, start: d.start, end: d.end }));
}

/** Every use of what is at `offset`, in the modules `all`; with
 * `declarations`, where it is declared too. */
export function references(here: Loaded, offset: number, all: Loaded[], declarations: boolean): Place[] {
  const t = targetAt(here, offset);
  if (!t) return [];
  const targets = t.declaration ? [{ ...t.declaration, uri: here.uri }] : resolve(t.ref, here, all).filter((d) => d.kind !== "match");
  const same = (d: Declaration & { uri: string }) => targets.some((x) => x.uri === d.uri && x.start === d.start);
  const out: Place[] = declarations ? targets.map((d) => ({ uri: d.uri, start: d.start, end: d.end })) : [];
  const modules = [here, ...all.filter((m) => m.uri !== here.uri)];
  for (const m of modules) {
    for (const r of m.module.references) {
      const kind = r.kind === "with-param" ? "variable" : r.kind;
      if (kind !== (t.ref.kind === "with-param" ? "variable" : t.ref.kind) || r.name !== t.ref.name) continue;
      // A mode without a declaration: every use of its name.
      if (!targets.length || resolve(r, m, all).some(same)) out.push({ uri: m.uri, start: r.start, end: r.end });
    }
  }
  return out;
}

/** `uri` and the modules it includes or imports, and theirs, read with
 * `read`, at most `limit` of them. */
export async function load(
  uri: string,
  text: string,
  read: (uri: string) => Promise<string | undefined>,
  parse: (text: string) => Module,
  limit = 100,
): Promise<Loaded[]> {
  const out: Loaded[] = [];
  const seen = new Set<string>([uri]);
  const queue: Array<{ uri: string; text: string | undefined }> = [{ uri, text }];
  while (queue.length && out.length < limit) {
    const next = queue.shift()!;
    const t = next.text ?? (await read(next.uri).catch(() => undefined));
    if (t === undefined) continue;
    const module = parse(t);
    out.push({ uri: next.uri, text: t, module });
    for (const href of module.imports) {
      let target: string;
      try {
        target = new URL(href, next.uri).href;
      } catch {
        continue;
      }
      if (!seen.has(target)) {
        seen.add(target);
        queue.push({ uri: target, text: undefined });
      }
    }
  }
  return out;
}
