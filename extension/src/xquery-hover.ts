// Hovers and argument hints in XQuery: what a function or variable is
// where it is used, and which arguments a call takes.
import { resolve, targetAt, type Declaration, type Loaded } from "./code-nav.ts";
import { builtin, builtinForms, code, declaredForms, describeBuiltin, functionName, parameter, pick, plain, signature, split, type Hover, type SignatureHelp } from "./xsl-hover.ts";
import type { Builtin } from "./xquery-complete.ts";
import { xqueryModule } from "./xquery-symbols.ts";
import { tokenize, type Token } from "./xquery-tokens.ts";

const FN = "http://www.w3.org/2005/xpath-functions";
const ERR = "http://www.w3.org/2005/xqt-errors";

/** The variables a `catch` has without declaring them. */
const CAUGHT: Record<string, [type: string, says: string]> = {
  code: ["xs:QName", "The code of the error that was caught."],
  description: ["xs:string?", "What the error that was caught says."],
  value: ["item()*", "The value given with the error that was caught."],
  module: ["xs:string?", "The module in which the error happened."],
  "line-number": ["xs:integer?", "The line in which the error happened."],
  "column-number": ["xs:integer?", "The column in which the error happened."],
  additional: ["item()*", "What else the engine says of the error that was caught."],
};

const short = (s: string) => {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length > 120 ? `${flat.slice(0, 120)}…` : flat;
};

/** The declaration as it reads in a query. */
function head(d: Declaration): string {
  const as = d.type ? ` as ${d.type}` : "";
  const value = d.value ? short(d.value) : "…";
  if (d.kind === "function") return `declare function ${signature(functionName(d), (d.params ?? []).map(parameter), d.type)}`;
  if (d.kind === "param") return `${d.label}${as}`;
  switch (d.binding) {
    case undefined:
      return `declare variable ${d.label}${as} := ${value}`;
    case "external":
      return `declare variable ${d.label}${as} external${d.value ? ` := ${value}` : ""}`;
    case "for":
    case "some":
    case "every":
      return `${d.binding} ${d.label}${as} in ${value}`;
    case "let":
    case "copy":
    case "group by":
      return `${d.binding} ${d.label}${as} := ${value}`;
    default:
      return `${d.label}${as}`;
  }
}

/** What is said of a variable besides the declaration as shown. */
const SAYS: Partial<Record<NonNullable<Declaration["binding"]>, string>> = {
  external: "Its value is given when the query runs.",
  at: "The position in the for clause, from 1.",
  score: "How well the item matches the full-text search.",
  count: "The number of the tuple, from 1.",
  window: "The items of the window.",
  start: "Where the window starts.",
  end: "Where the window ends.",
  case: "The value typeswitch looks at.",
};

function describe(d: Declaration & { uri: string }, here: Loaded): string {
  const parts = [code(head(d))];
  if (d.kind === "param") parts.push("A parameter of the function.");
  if (d.binding && SAYS[d.binding]) parts.push(SAYS[d.binding]!);
  if (d.doc) parts.push(...(d.doc.length > 600 ? `${d.doc.slice(0, 600)}…` : d.doc).split("\n\n").map(plain));
  for (const p of d.params ?? []) if (p.doc) parts.push(`\`$${p.label}\` ${plain(p.doc)}`);
  if (d.uri !== here.uri) parts.push(`Declared in ${plain(decodeURIComponent(d.uri.slice(d.uri.lastIndexOf("/") + 1)))}.`);
  return parts.join("\n\n");
}

/** What the name at `offset` of `modules[0]` is; the rest are the
 * modules it imports. */
export function hoverQuery(modules: Loaded[], offset: number, builtins: readonly Builtin[]): Hover | undefined {
  const here = modules[0];
  if (!here) return undefined;
  const call = here.module.builtinCalls?.find((c) => c.start <= offset && offset <= c.end);
  if (call) {
    const f = queryBuiltin(FN, call.name, builtins);
    return f && { markdown: describeBuiltin(f), start: call.start, end: call.end };
  }
  const t = targetAt(here, offset);
  if (!t) return undefined;
  const at = { start: t.ref.start, end: t.ref.end };
  const found = t.declaration ? [{ ...t.declaration, uri: here.uri }] : resolve(t.ref, here, modules);
  if (found.length) return { markdown: found.slice(0, 5).map((d) => describe(d, here)).join("\n\n---\n\n"), ...at };
  const [namespace, local] = split(t.ref.name);
  if (t.ref.kind === "function") {
    const f = queryBuiltin(namespace, local, builtins);
    return f && { markdown: describeBuiltin(f), ...at };
  }
  const caught = namespace === ERR ? CAUGHT[local] : undefined;
  return caught && { markdown: `${code(`$err:${local} as ${caught[0]}`)}\n\n${caught[1]}`, ...at };
}

/** A built-in function of the engine's table: not those XSLT adds. */
const queryBuiltin = (namespace: string, name: string, builtins: readonly Builtin[]) =>
  builtins.some((b) => b.namespace === namespace && b.name === name) ? builtin(namespace, name, builtins) : undefined;

/** The call being written where `text` ends: its function, where that is
 * named, and which argument the end is in, from 0. */
export function openQueryCall(text: string): { qname: string; start: number; argument: number } | undefined {
  const { tokens } = tokenize(text);
  const stack: Array<{ callee?: Token; argument: number }> = [];
  for (const [i, t] of tokens.entries()) {
    if (t.kind === "open") stack.push({ argument: 0 });
    else if (t.kind === "close") {
      // A constructor the text ends in is still open.
      if (!t.unclosed) stack.pop();
    } else if (t.kind !== "symbol") continue;
    else if ("([{".includes(t.text)) {
      const before = tokens[i - 1];
      const callee = t.text === "(" && before?.kind === "name" ? before : undefined;
      stack.push({ callee, argument: callee && tokens[i - 2]?.text === "=>" ? 1 : 0 });
    } else if (")]}".includes(t.text)) stack.pop();
    else if (t.text === "," && stack.length) stack[stack.length - 1]!.argument++;
  }
  const top = stack.at(-1);
  return top?.callee && { qname: top.callee.text, start: top.callee.start, argument: top.argument };
}

/** The arguments of the function being called at `offset`. */
export function querySignature(modules: Loaded[], offset: number, builtins: readonly Builtin[]): SignatureHelp | undefined {
  const here = modules[0];
  const call = here && openQueryCall(here.text.slice(0, offset));
  if (!call) return undefined;
  // Read again up to the call, as what follows it may be half typed.
  const { references, builtinCalls = [] } = xqueryModule(here.text.slice(0, offset));
  const ref = [...references, ...builtinCalls].find((r) => r.kind === "function" && r.start === call.start);
  if (!ref) return undefined;
  const [namespace, local] = ref.name.startsWith("Q{") ? split(ref.name) : [FN, ref.name];
  const declared = modules.flatMap((m) => m.module.declarations).filter((d) => d.kind === "function" && d.name === ref.name);
  if (declared.length) return pick(declaredForms(declared), call.argument);
  const f = queryBuiltin(namespace, local, builtins);
  return f && pick(builtinForms(f), call.argument);
}
