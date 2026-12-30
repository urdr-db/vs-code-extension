// What the engine's check of a stylesheet does not say: names used but
// not declared (it stops at the first error, and finds unknown variables
// and functions only when the stylesheet runs), and local variables and
// parameters nothing uses. Where a name may come from somewhere the text
// does not show, nothing is said.
import { resolve, type Declaration, type Loaded, type Reference } from "./code-nav.ts";
import { contextAt } from "./context.ts";
import { elements } from "./elements.ts";
import { slip } from "./fixes.ts";
import { XSLT_FUNCTIONS } from "./xsl-complete.ts";
import { arityText, type Builtin } from "./xquery-complete.ts";

export interface LintProblem {
  start: number;
  end: number;
  message: string;
  code: string;
  /** The name that was likely meant, as it would be written there. */
  close?: string;
  /** The use of a name that is not declared, or the declaration nothing
   * uses, for the quick fixes (xsl-fixes.ts). */
  use?: Reference;
  declaration?: Declaration;
}

/** Whether every tag is closed: while one is being typed, what is in
 * scope where cannot be told. */
const closed = (text: string) => elements(text).every((e) => e.close !== undefined || e.open.kind === "empty");

/** Local variables and parameters of `here` that nothing uses. */
export function unusedNames(here: Loaded): LintProblem[] {
  if (!closed(here.text)) return [];
  const uses = here.module.references.filter((r) => r.kind === "variable");
  return here.module.declarations
    .filter((d) => (d.kind === "variable" || d.kind === "param") && d.scope && !d.implicit)
    // Those an expression binds (`for $i in 1 to 3`) are often not used.
    .filter((d) => d.fullEnd !== d.end)
    .filter((d) => !uses.some((r) => r.name === d.name && d.scope!.start <= r.start && r.start <= d.scope!.end))
    .map((d) => ({ start: d.start, end: d.end, message: `$${d.label} is not used.`, code: "unused", declaration: d }));
}

/** Whether the modules `all`, `root` and what it includes or imports,
 * hold every name the stylesheet can have. */
export function complete(all: Loaded[]): boolean {
  const uris = new Set(all.map((m) => m.uri));
  return all.every((m) => !m.module.open && m.module.imports.every((href) => URL.canParse(href, m.uri) && uris.has(new URL(href, m.uri).href)));
}

const FN = "http://www.w3.org/2005/xpath-functions";
const ERR = "Q{http://www.w3.org/2005/xqt-errors}";
const split = (name: string) => /^Q\{([^}]*)\}(.*)$/.exec(name)!;

/** The uses in `modules[0]` of names that are not declared in `modules`:
 * it, and what it includes or imports. `includers` reads the same for
 * each stylesheet that includes or imports it, one by one while there is
 * something to say: a name one of them declares is no mistake. */
export async function undefinedNames(modules: Loaded[], builtins: readonly Builtin[], includers: () => Promise<Array<() => Promise<Loaded[]>>> = async () => []): Promise<LintProblem[]> {
  const here = modules[0];
  if (!here || !closed(here.text) || !complete(modules)) return [];
  // Namespaces the stylesheet declares functions in: a call in another
  // may be an extension function.
  const own = new Set(modules.flatMap((m) => m.module.declarations.filter((d) => d.kind === "function").map((d) => split(d.name)[1]!)));
  const unknown = (r: Reference, all: Loaded[]): boolean => {
    if (r.conditional) return false;
    if (r.kind === "variable" && r.name.startsWith(ERR)) return false;
    if (r.kind === "mode" || r.kind === "with-param") return false;
    if (r.kind === "function" && !own.has(split(r.name)[1]!)) return false;
    return !resolve(r, here, all).length;
  };
  let found = here.module.references.filter((r) => unknown(r, modules));
  const calls = wrongCalls(here, modules, builtins);
  if (found.length) {
    for (const includer of await includers()) {
      const all = await includer();
      if (!complete(all)) return calls;
      found = found.filter((r) => unknown(r, all));
      if (!found.length) break;
    }
  }
  return [
    ...found.map((r) => {
      const written = here.text.slice(r.start, r.end).trim();
      const close = meant(r, here, modules, builtins);
      const { code, message } = explain(r, written, modules);
      return { start: r.start, end: r.end, code, message: didYouMean(message, r, close), close, use: r };
    }),
    ...calls,
  ].sort((a, b) => a.start - b.start);
}

const didYouMean = (message: string, r: Reference, close: string | undefined) =>
  close === undefined ? message : `${message} Did you mean ${r.kind === "variable" ? "$" : ""}${close}${r.kind === "function" ? "()" : ""}?`;

/** The prefixes in scope at `offset`. */
export function prefixesAt(here: Loaded, offset: number): ReadonlyMap<string, string> {
  return here.module.expressions?.find((e) => e.start <= offset && offset <= e.end)?.scope ?? contextAt(here.text, offset).open.at(-1)?.scope ?? new Map();
}

/** What the use `r` of an unknown name likely meant, as it would be
 * written there: a name in its namespace that looks like it, or the same
 * name in another. */
function meant(r: Reference, here: Loaded, modules: Loaded[], builtins: readonly Builtin[]): string | undefined {
  const [, namespace, local] = split(r.name) as unknown as [string, string, string];
  const takes = (arities: readonly number[], variadicFrom: number | null = null) => r.arity === undefined || arities.includes(r.arity) || (variadicFrom !== null && r.arity >= variadicFrom);
  const names = new Set<string>();
  for (const m of modules) {
    for (const d of m.module.declarations) {
      if (d.kind !== r.kind && !(r.kind === "variable" && d.kind === "param")) continue;
      if (d.scope && (m !== here || r.start < d.scope.start || d.scope.end < r.start)) continue;
      if (d.kind === "function" && !takes([d.arity ?? 0])) continue;
      names.add(d.name);
    }
  }
  if (r.kind === "function") {
    for (const b of builtins) if (takes(b.arities, b.variadicFrom)) names.add(`Q{${b.namespace}}${b.name}`);
    for (const [name, arities] of XSLT_FUNCTIONS) if (takes(arities)) names.add(`Q{${FN}}${name}`);
  }
  names.delete(r.name);
  const scope = prefixesAt(here, r.start);
  /** `name` as written there; none when its namespace has no prefix. */
  const write = (name: string): string | undefined => {
    const [, ns, n] = split(name) as unknown as [string, string, string];
    if (ns === (r.kind === "function" ? FN : "")) return n;
    const written = /^([^:{]+):/.exec(here.text.slice(r.start, r.end).trim())?.[1];
    const prefix = written !== undefined && scope.get(written) === ns ? written : [...scope].find(([p, uri]) => p && uri === ns)?.[0];
    return prefix && `${prefix}:${n}`;
  };
  const all = [...names].map(split);
  const inNamespace = slip(local, all.filter((n) => n[1] === namespace).map((n) => n[2]!));
  if (inNamespace !== undefined) return write(`Q{${namespace}}${inNamespace}`);
  // The prefix was forgotten, or is another's.
  const elsewhere = all.filter((n) => n[2] === local).map((n) => write(n[0]!)).filter((n) => n !== undefined);
  return elsewhere.length === 1 ? elsewhere[0] : undefined;
}

function explain(r: Reference, written: string, modules: Loaded[]): { message: string; code: string } {
  const declared = modules.flatMap((m) => m.module.declarations).filter((d) => d.name === r.name);
  switch (r.kind) {
    case "variable":
      return {
        code: "XPST0008",
        message: declared.some((d) => d.kind === "variable" || d.kind === "param")
          ? `$${written} is declared elsewhere, but can't be seen here. A local variable can be used only after its declaration, inside the same parent element.`
          : `No variable or parameter $${written} is declared.`,
      };
    case "function": {
      const arities = [...new Set(declared.filter((d) => d.kind === "function").map((d) => d.arity ?? 0))].sort((a, b) => a - b);
      return { code: "XPST0017", message: arities.length ? `${written}() takes ${arityText(arities, null)}, not ${r.arity}.` : `No function ${written}() is declared.` };
    }
    case "template":
      return { code: "XTSE0650", message: `No template is named ${written}.` };
    case "key":
      return { code: "XTDE1260", message: `No key is named ${written}.` };
    default:
      return { code: "XTSE0710", message: `No attribute set is named ${written}.` };
  }
}

/** Calls of built-in functions that don't exist, or don't take that many
 * arguments. */
function wrongCalls(here: Loaded, modules: Loaded[], builtins: readonly Builtin[]): LintProblem[] {
  // A later version of XSLT has more functions.
  const root = elements(here.text)[0];
  if (root && /\sversion\s*=\s*["']\s*(?:[4-9]|3\.[1-9])/.test(here.text.slice(root.open.nameEnd, root.open.end))) return [];
  const xslt = new Map(XSLT_FUNCTIONS);
  const PREFIXES: Record<string, string> = { [FN]: "" };
  for (const p of ["math", "map", "array"]) PREFIXES[`${FN}/${p}`] = `${p}:`;
  const calls = [
    ...(here.module.builtinCalls ?? []).map((r) => ({ r, namespace: FN, name: r.name })),
    ...here.module.references.filter((r) => r.kind === "function").map((r) => ({ r, namespace: split(r.name)[1]!, name: split(r.name)[2]! })),
  ];
  const out: LintProblem[] = [];
  for (const { r, namespace, name } of calls) {
    const prefix = PREFIXES[namespace];
    if (prefix === undefined || r.conditional) continue;
    const f = builtins.find((b) => b.namespace === namespace && b.name === name);
    const arities = f?.arities ?? (namespace === FN ? xslt.get(name) : undefined);
    const at = { start: r.start, end: r.end, code: "XPST0017" };
    if (!arities) {
      const close = meant({ ...r, name: `Q{${namespace}}${name}` }, here, modules, builtins);
      out.push({ ...at, message: didYouMean(`XPath and XSLT have no function ${prefix}${name}().`, r, close), close });
    }
    else if (r.arity !== undefined && !arities.includes(r.arity) && !(f && f.variadicFrom !== null && r.arity >= f.variadicFrom)) {
      out.push({ ...at, message: `${prefix}${name}() takes ${arityText(arities, f?.variadicFrom ?? null)}, not ${r.arity}.` });
    }
  }
  return out;
}
