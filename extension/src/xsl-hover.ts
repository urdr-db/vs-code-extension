// Hovers and argument hints in XSLT stylesheets: what an xsl: element or
// attribute does, what a function, template, variable, key or mode is
// where it is used, and which arguments a call takes.
import { expand, resolve, targetAt, type Declaration, type Loaded, type Parameter } from "./code-nav.ts";
import { contextAt, nameAt } from "./context.ts";
import type { Docs } from "./docs.ts";
import { builtinDoc, xsltFunction, type FunctionDoc } from "./function-docs.ts";
import { elementName, hover, Index, type Outline } from "./suggest.ts";
import { calledTemplate, expressionBefore, XSLT_NS } from "./xsl-complete.ts";
import { XSL_ATTRIBUTES, XSL_ELEMENTS } from "./xsl-docs.ts";
import { hoverName, type Inputs } from "./xpath-names.ts";
import type { Builtin } from "./xquery-complete.ts";

export interface Hover {
  markdown: string;
  start: number;
  end: number;
}

const FN = "http://www.w3.org/2005/xpath-functions";

export const code = (s: string) => `\`\`\`xquery\n${s}\n\`\`\``;
export const parameter = (p: Parameter) => `$${p.label}${p.type ? ` as ${p.type}` : ""}`;
export const functionName = (d: Declaration) => d.label.replace(/#\d+$/, "");
export const signature = (name: string, parameters: string[], result?: string) => `${name}(${parameters.join(", ")})${result ? ` as ${result}` : ""}`;
/** Text from a module, which must not be read as Markdown. */
export const plain = (s: string) => s.replace(/[\\`*_{}[\]()#+!|<>~]/g, "\\$&");

/** The built-in function `name` in `namespace` (of XPath, or added by
 * XSLT), with the name to show. */
export function builtin(namespace: string, name: string, builtins: readonly Builtin[]): { shown: string; doc: FunctionDoc } | undefined {
  if (namespace === FN && xsltFunction(name)) return { shown: name, doc: xsltFunction(name)! };
  const f = builtins.find((b) => b.namespace === namespace && b.name === name);
  return f && { shown: f.prefix === "fn" ? name : `${f.prefix}:${name}`, doc: builtinDoc(f) };
}

export function describeBuiltin(f: { shown: string; doc: FunctionDoc }): string {
  const parts = [code(f.doc.signatures.map((s) => signature(f.shown, s.parameters, s.result)).join("\n"))];
  if (f.doc.summary) parts.push(plain(f.doc.summary));
  if (f.doc.link) parts.push(`[Specification](${f.doc.link})`);
  return parts.join("\n\n");
}

export const split = (name: string): [string, string] => {
  const m = /^Q\{([^}]*)\}(.*)$/.exec(name);
  return m ? [m[1]!, m[2]!] : ["", name];
};

function describe(d: Declaration & { uri: string }, here: Loaded, all: Loaded[]): string {
  const head = (() => {
    switch (d.kind) {
      case "function":
        return signature(functionName(d), (d.params ?? []).map(parameter), d.type);
      case "template":
        return signature(`template ${d.label}`, (d.params ?? []).map((p) => `${parameter(p)}${p.required ? " (required)" : ""}`), d.type);
      case "match":
        return `template match="${d.label}"`;
      case "variable":
      case "param": {
        const value = d.value?.replace(/\s+/g, " ");
        return `${d.kind} $${d.label}${d.type ? ` as ${d.type}` : ""}${value ? ` := ${value.length > 120 ? `${value.slice(0, 120)}…` : value}` : ""}`;
      }
      default:
        return `${d.kind} ${d.label}`;
    }
  })();
  const parts = [code(head)];
  if (d.implicit) return `${parts[0]}\n\nThe accumulator's value so far.`;
  if (d.doc) parts.push(plain(d.doc.length > 600 ? `${d.doc.slice(0, 600)}…` : d.doc));
  const from = all.find((m) => m.uri === d.uri);
  if (d.uri !== here.uri && from) parts.push(`Declared in ${plain(decodeURIComponent(d.uri.slice(d.uri.lastIndexOf("/") + 1)))}.`);
  return parts.join("\n\n");
}

/** The hover at `offset` of `modules[0]`, the open stylesheet; the rest
 * are what it includes or imports. `outputs` and `docs` are of what the
 * stylesheet writes, `inputs` of what it reads (output-schemas.ts). */
export function hoverXslt(modules: Loaded[], offset: number, schema: Outline | undefined, builtins: readonly Builtin[], outputs: Outline[] = [], docs?: Docs, inputs: Inputs = new Map()): Hover | undefined {
  const here = modules[0];
  if (!here) return undefined;
  const call = here.module.builtinCalls?.find((c) => c.start <= offset && offset <= c.end);
  if (call) {
    const f = builtin(FN, call.name, builtins);
    return f && { markdown: describeBuiltin(f), start: call.start, end: call.end };
  }
  const t = targetAt(here, offset);
  if (t) {
    const at = { start: t.ref.start, end: t.ref.end };
    const found = t.declaration ? [{ ...t.declaration, uri: here.uri }] : resolve(t.ref, here, modules);
    if (found.length) return { markdown: found.slice(0, 5).map((d) => describe(d, here, modules)).join("\n\n---\n\n"), ...at };
    if (t.ref.kind === "function") {
      const f = builtin(...split(t.ref.name), builtins);
      if (f) return { markdown: describeBuiltin(f), ...at };
    }
    return undefined;
  }
  const name = hoverName(here, offset, inputs);
  if (name) return name;
  const at = nameAt(here.text, offset);
  if (!at) return undefined;
  if (at.kind === "element") {
    const [namespace, local] = elementName(here.text, at);
    if (namespace !== XSLT_NS) return hover(here.text, offset, new Index({ elements: outputs.flatMap((o) => o.elements) }, docs ?? { elements: new Map(), attributes: new Map() }));
    const summary = XSL_ELEMENTS[local];
    if (!summary) return undefined;
    const element = schema?.elements.find((e) => e.name[0] === XSLT_NS && e.name[1] === local);
    const attributes = (element?.attributes ?? []).filter((a) => a.name[0] === "" && !a.name[1].startsWith("_")).map((a) => (a.required ? `**${a.name[1]}**` : a.name[1]));
    const parts = [`**<${at.qname}>**`, summary];
    if (attributes.length) parts.push(`Attributes: ${attributes.join(", ")}`);
    parts.push(`[Specification](https://www.w3.org/TR/xslt-30/#element-${local})`);
    return { markdown: parts.join("\n\n"), start: at.start, end: at.end };
  }
  const place = at.context.place;
  if (place.kind !== "attribute") return undefined;
  if (place.element.namespace !== XSLT_NS) return hover(here.text, offset, new Index({ elements: outputs.flatMap((o) => o.elements) }, docs ?? { elements: new Map(), attributes: new Map() }));
  return schema && hover(here.text, offset, new Index(schema, { elements: new Map(), attributes: new Map(Object.entries(XSL_ATTRIBUTES)) }));
}

/** The call being written at the end of `expr`: the function's name and
 * which argument the cursor is in, from 0. */
export function openCall(expr: string): { qname: string; argument: number } | undefined {
  const stack: Array<{ qname?: string; argument: number }> = [];
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i]!;
    const quote = ["'", '"', "&quot;", "&apos;"].find((q) => expr.startsWith(q, i));
    if (quote || expr.startsWith("(:", i)) {
      const close = expr.indexOf(quote ?? ":)", i + (quote?.length ?? 2));
      // The cursor is in the string: still in the call around it.
      if (close < 0) break;
      i = close + (quote?.length ?? 2) - 1;
    } else if (c === "(" || c === "[" || c === "{") {
      const name = c === "(" ? /(?<![\w.\-$:@])(?:Q\{[^{}]*\})?[\p{L}_][\p{L}\p{N}_.-]*(?::[\p{L}_][\p{L}\p{N}_.-]*)?\s*$/u.exec(expr.slice(Math.max(0, i - 200), i)) : null;
      const before = name ? expr.slice(0, i - name[0].length) : "";
      stack.push({ qname: name?.[0].trim(), argument: /=(?:>|&gt;)\s*$/.test(before) ? 1 : 0 });
    } else if (c === ")" || c === "]" || c === "}") stack.pop();
    else if (c === "," && stack.length) stack[stack.length - 1]!.argument++;
  }
  const top = stack[stack.length - 1];
  return top?.qname ? { qname: top.qname, argument: top.argument } : undefined;
}

export interface SignatureHelp {
  signatures: Array<{ label: string; parameters: string[]; documentation?: string }>;
  activeSignature: number;
  activeParameter: number;
}

/** The help for the argument the cursor is in, from 0: the shortest
 * form that has it. */
export function pick(signatures: SignatureHelp["signatures"], argument: number): SignatureHelp | undefined {
  if (!signatures.length) return undefined;
  const fits = signatures.findIndex((s) => s.parameters.length > argument || s.parameters.at(-1) === "...");
  const activeSignature = fits < 0 ? signatures.length - 1 : fits;
  const count = signatures[activeSignature]!.parameters.length;
  return { signatures, activeSignature, activeParameter: signatures[activeSignature]!.parameters.at(-1) === "..." ? Math.min(argument, count - 1) : argument };
}

/** The forms of a built-in function, and of those a module declares. */
export const builtinForms = (f: { shown: string; doc: FunctionDoc }): SignatureHelp["signatures"] =>
  f.doc.signatures.map((s) => ({ label: signature(f.shown, s.parameters, s.result), parameters: s.parameters, documentation: f.doc.summary }));
export const declaredForms = (functions: Declaration[]): SignatureHelp["signatures"] =>
  [...functions]
    .sort((a, b) => a.arity! - b.arity!)
    .map((d) => {
      const parameters = (d.params ?? []).map(parameter);
      return { label: signature(functionName(d), parameters, d.type), parameters, documentation: d.doc };
    });

/** The arguments of the function or template being called at `offset`. */
export function signatureHelp(modules: Loaded[], offset: number, builtins: readonly Builtin[]): SignatureHelp | undefined {
  const here = modules[0];
  if (!here) return undefined;
  const expr = expressionBefore(here, offset);
  const call = expr === undefined ? undefined : openCall(expr);
  if (call) {
    const scope = contextAt(here.text, offset);
    const place = scope.place;
    const ns = place.kind === "value" ? place.element.scope : scope.open[scope.open.length - 1]?.scope;
    const name = expand(call.qname, (p) => ns?.get(p), FN);
    const declared = modules.flatMap((m) => m.module.declarations).filter((d) => d.kind === "function" && d.name === name);
    if (declared.length) return pick(declaredForms(declared), call.argument);
    const f = builtin(...split(name), builtins);
    return f && pick(builtinForms(f), call.argument);
  }
  const called = calledTemplate(here.text, offset);
  if (!called) return undefined;
  const templates = modules.flatMap((m) => m.module.declarations).filter((d) => d.kind === "template" && d.name === called.template);
  const d = templates[0];
  if (!d?.params?.length) return undefined;
  const parameters = d.params.map((p) => `${parameter(p)}${p.required ? " (required)" : ""}`);
  const active = d.params.findIndex((p) => p.name === called.param);
  // -1 would mark the first: past the end marks none.
  return { signatures: [{ label: signature(d.label, parameters), parameters, documentation: d.doc }], activeSignature: 0, activeParameter: active < 0 ? parameters.length : active };
}
