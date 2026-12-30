// Quick fixes for what xsl-lint.ts and xpath-names.ts find in a
// stylesheet: change a name to the one likely meant, declare the
// variable, parameter, template or function that is missing, and remove a
// variable or parameter nothing uses. A fix changes this file only.
import type { Declaration, Loaded, Reference } from "./code-nav.ts";
import { elements, type Element } from "./elements.ts";
import type { Fix } from "./fixes.ts";
import { prefixesAt, type LintProblem } from "./xsl-lint.ts";
import { XSLT_NS } from "./xsl-complete.ts";

/** XSLT elements whose content is a sequence constructor, where a
 * variable may be declared. */
const CONSTRUCTORS = new Set(
  ("template function for-each for-each-group iterate if when otherwise variable param with-param element attribute copy document result-document comment " +
    "processing-instruction namespace message sequence value-of fallback try catch on-empty on-non-empty where-populated matching-substring " +
    "non-matching-substring on-completion perform-sort break map map-entry assert source-document merge-action merge-key sort key accumulator-rule").split(" "),
);
/** Elements that must come before a sequence constructor or after it. */
const NOT_IN_SEQUENCE = new Set(["param", "sort", "catch", "on-completion", "context-item"]);
/** What a stylesheet usually has before its templates. */
const HEAD = new Set(
  "import include use-package import-schema output strip-space preserve-space decimal-format namespace-alias character-map mode param variable".split(" "),
);

/** The elements of a stylesheet, for finding where to add to it. */
class Sheet {
  readonly here: Loaded;
  readonly text: string;
  readonly all: Element[];
  readonly root: Element;
  /** The prefix of XSLT's elements, with its colon. */
  readonly xsl: string;
  readonly newline: string;

  constructor(here: Loaded) {
    this.here = here;
    this.text = here.text;
    this.all = elements(here.text);
    this.root = this.all[0]!;
    this.xsl = this.root.open.name.slice(0, this.root.open.name.indexOf(":") + 1);
    this.newline = here.text.includes("\r\n") ? "\r\n" : "\n";
  }

  /** The local name of an XSLT element. */
  local(e: Element | undefined): string | undefined {
    if (!e?.open.name.startsWith(this.xsl)) return undefined;
    const local = e.open.name.slice(this.xsl.length);
    return local.includes(":") ? undefined : local;
  }

  /** The elements around `offset`, the innermost first. */
  around(offset: number): Element[] {
    return this.all.filter((e) => e.open.start <= offset && offset < e.end).reverse();
  }

  children(of: Element): Element[] {
    return this.all.filter((e) => e.depth === of.depth + 1 && of.open.start < e.open.start && e.end <= of.end);
  }

  /** The white space before `at` on its line; none when something else
   * stands there. */
  indent(at: number): string | undefined {
    const line = this.text.slice(this.text.lastIndexOf("\n", at - 1) + 1, at);
    return /^\s*$/.test(line) ? line : undefined;
  }

  /** One step of indentation: that of the first top-level element. */
  get step(): string {
    const first = this.children(this.root)[0];
    return (first && this.indent(first.open.start)) || "  ";
  }

  /** `markup` before the element `e`, on a line of its own if `e` has one. */
  before(e: Element, markup: string): { start: number; end: number; text: string } {
    const indent = this.indent(e.open.start);
    return { start: e.open.start, end: e.open.start, text: indent === undefined ? markup : markup + this.newline + indent };
  }

  after(e: Element, markup: string): { start: number; end: number; text: string } {
    const indent = this.indent(e.open.start);
    return { start: e.end, end: e.end, text: indent === undefined ? markup : this.newline + indent + markup };
  }

  /** `markup` as the first thing in `e`. */
  first(e: Element, markup: string): { start: number; end: number; text: string } {
    const child = this.children(e)[0];
    const indent = child && this.indent(child.open.start);
    const outer = this.indent(e.open.start);
    const own = indent ?? (/^[^\S\n]*\r?\n/.test(this.text.slice(e.contentStart)) && outer !== undefined ? outer + this.step : undefined);
    return { start: e.contentStart, end: e.contentStart, text: own === undefined ? markup : this.newline + own + markup };
  }

  /** `markup` among the global variables and parameters. */
  global(markup: string): { start: number; end: number; text: string } {
    const top = this.children(this.root);
    const other = top.findIndex((e) => !HEAD.has(this.local(e) ?? ""));
    const last = (other < 0 ? top : top.slice(0, other)).at(-1);
    return last ? this.after(last, markup) : this.first(this.root, markup);
  }
}

/** Fixes for `problem`, found in `here`. `users` are the stylesheets that
 * may give a parameter of `here` a value: it and its modules, and those
 * that include or import it, with theirs. */
export function xslFixes(here: Loaded, problem: LintProblem, users: Loaded[] = [here]): Fix[] {
  const fixes: Fix[] = [];
  if (problem.close !== undefined) {
    const sign = problem.use?.kind === "variable" ? "$" : "";
    fixes.push({ title: `Change to ${sign}${problem.close}`, edits: [{ start: problem.start, end: problem.end, text: problem.close }], preferred: true });
  }
  if (problem.declaration) return [...fixes, ...remove(here, problem.declaration, users)];
  const use = problem.use;
  if (!use) return fixes;
  const sheet = new Sheet(here);
  // Not in a stylesheet that is one literal result element.
  if (!["stylesheet", "transform", "package"].includes(sheet.local(sheet.root) ?? "") || !isXslt(sheet)) return fixes;
  const name = here.text.slice(use.start, use.end).trim();
  // The name must mean the same at the top of the stylesheet.
  const prefix = /^([^:{]+):/.exec(name)?.[1];
  if (prefix !== undefined && prefixesAt(here, sheet.root.contentStart).get(prefix) !== /^Q\{([^}]*)\}/.exec(use.name)?.[1]) return fixes;
  if (use.kind === "variable") fixes.push(...declareVariable(sheet, use, name));
  if (use.kind === "template") fixes.push(...declareTemplate(sheet, use, name));
  if (use.kind === "function") fixes.push(...declareFunction(sheet, use, name));
  return fixes;
}

const isXslt = (s: Sheet) => prefixesAt(s.here, s.root.contentStart).get(s.xsl.slice(0, -1)) === XSLT_NS;

function declareVariable(s: Sheet, use: Reference, name: string): Fix[] {
  const fixes: Fix[] = [];
  const variable = `<${s.xsl}variable name="${name}" select="()"/>`;
  const around = s.around(use.start);
  const top = around.at(-2);
  // Before the instruction that uses it, where variables may stand.
  const at = around.slice(0, -2).find((e, k) => {
    const up = around[k + 1]!;
    const holder = s.local(up);
    return !NOT_IN_SEQUENCE.has(s.local(e) ?? "") && (holder === undefined || CONSTRUCTORS.has(holder));
  });
  const inTemplate = s.local(top) === "template";
  const inParameter = around.some((e, k) => s.local(e) === "param" && around[k + 1] === top);
  if (at && !inParameter) fixes.push({ title: `Declare the variable $${name} here`, edits: [s.before(at, variable)] });
  else if (top && (inTemplate || s.local(top) === "function") && around[0] === top && use.start >= top.contentStart) {
    // In the text right inside a template or function.
    const last = s.children(top).filter((e) => ["param", "context-item"].includes(s.local(e) ?? "")).at(-1);
    fixes.push({ title: `Declare the variable $${name} here`, edits: [last ? s.after(last, variable) : s.first(top, variable)] });
  }
  if (top && inTemplate && !inParameter && use.start >= top.contentStart) {
    const last = s.children(top).filter((e) => ["param", "context-item"].includes(s.local(e) ?? "")).at(-1);
    const param = `<${s.xsl}param name="${name}"/>`;
    fixes.push({ title: `Add the parameter $${name} to this template`, edits: [last ? s.after(last, param) : s.first(top, param)] });
  }
  fixes.push({ title: `Declare the global variable $${name}`, edits: [s.global(variable)] });
  fixes.push({ title: `Declare the stylesheet parameter $${name}`, edits: [s.global(`<${s.xsl}param name="${name}"/>`)] });
  return fixes;
}

/** An element after the top-level one that `use` is in. */
function newTop(s: Sheet, use: Reference, open: string, close: string, params: string[]): Fix["edits"] {
  const top = s.around(use.start).at(-2);
  if (!top) return [];
  const indent = s.indent(top.open.start) ?? "";
  const inner = params.map((p) => `${s.newline}${indent}${s.step}<${s.xsl}param name="${p}"/>`).join("");
  return [{ start: top.end, end: top.end, text: `${s.newline}${s.newline}${indent}<${s.xsl}${open}>${inner}${s.newline}${indent}</${s.xsl}${close}>` }];
}

function declareTemplate(s: Sheet, use: Reference, name: string): Fix[] {
  // With the parameters this call gives it.
  const call = s.around(use.start)[0];
  const params = s.here.module.references
    .filter((r) => r.kind === "with-param" && r.template === use.name && call && call.contentStart <= r.start && r.start < call.contentEnd)
    .map((r) => s.text.slice(r.start, r.end).trim());
  const edits = newTop(s, use, `template name="${name}"`, "template", [...new Set(params)]);
  return edits.length ? [{ title: `Create the template ${name}`, edits }] : [];
}

function declareFunction(s: Sheet, use: Reference, name: string): Fix[] {
  if (use.arity === undefined) return [];
  // Parameters are called as the variables given, `f:x($title)`.
  const end = s.here.module.expressions?.find((e) => e.start <= use.start && use.end <= e.end)?.end ?? use.end;
  const given = /^\s*\(\s*(\$[\w.-]+(?:\s*,\s*\$[\w.-]+)*)\s*\)/.exec(s.text.slice(use.end, end))?.[1]?.split(/\s*,\s*/).map((v) => v.slice(1)) ?? [];
  const named = given.length === use.arity && new Set(given).size === given.length;
  const params = Array.from({ length: use.arity }, (_, k) => (named ? given[k]! : `arg${k + 1}`));
  const edits = newTop(s, use, `function name="${name}"`, "function", params);
  const count = params.length === 0 ? "without parameters" : `with ${params.length} parameter${params.length === 1 ? "" : "s"}`;
  return edits.length ? [{ title: `Create the function ${name}() ${count}`, edits }] : [];
}

/** Remove the declaration `d` that nothing uses, with its line when it
 * stands alone there. */
function remove(here: Loaded, d: Declaration, users: Loaded[]): Fix[] {
  if (d.kind === "param") {
    // A function's parameters are given by position; a named template
    // may not be given a parameter it doesn't have.
    if (!d.owner || users.some((m) => m.module.references.some((r) => r.kind === "with-param" && r.name === d.name && (r.template === null || r.template === d.owner!.name)))) return [];
  }
  const { text } = here;
  let start = d.fullStart;
  let end = d.fullEnd;
  const line = text.lastIndexOf("\n", start - 1) + 1;
  const rest = /^[^\S\n]*(?:\n|$)/.exec(text.slice(end));
  if (rest && !text.slice(line, start).trim()) {
    start = line;
    end += rest[0].length;
  }
  return [{ title: `Remove the unused ${d.kind === "param" ? "parameter" : "variable"} $${d.label}`, edits: [{ start, end, text: "" }], preferred: true }];
}
