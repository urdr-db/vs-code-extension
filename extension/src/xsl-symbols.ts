// What an XSLT module declares and refers to, for code-nav.ts: named and
// match templates, functions, variables and parameters (global and
// local), modes, keys and attribute sets; and the calls, $variables,
// modes, keys and attribute sets used, in the attributes that hold XPath,
// in attribute value templates, and in text value templates under
// expand-text="yes".
import { binds, expand, scanExpression, type Declaration, type Expression, type Module, type Parameter, type Reference } from "./code-nav.ts";
import { elements } from "./elements.ts";

const XSLT_NS = "http://www.w3.org/1999/XSL/Transform";

/** Attributes of XSLT instructions that hold an expression or pattern. */
export const XPATH = new Set([
  "select",
  "test",
  "match",
  "use",
  "group-by",
  "group-adjacent",
  "group-starting-with",
  "group-ending-with",
  "value",
  "count",
  "from",
  "initial-value",
  "context-item",
  "xpath",
  "with-params",
  "for-each-item",
  "for-each-source",
  "namespace-context",
  "use-when",
]);

/** Whether an attribute without a prefix, on the xsl: element `local`, is
 * a name, a type or an address rather than an attribute value template.
 * `name` and `href` are templates on the instructions that make nodes
 * and documents. */
export function plainAttribute(local: string, name: string): boolean {
  if (name === "name") return !["attribute", "element", "processing-instruction", "namespace"].includes(local);
  if (name === "href") return !["result-document", "source-document"].includes(local);
  return ["mode", "as", "use-attribute-sets", "version", "exclude-result-prefixes", "extension-element-prefixes"].includes(name);
}

/** Words before `(` that are not function calls: keywords, node tests and
 * types, with those of XPath 4.0. */
const NOT_CALLS = new Set(
  ("and or div idiv mod union intersect except eq ne lt le gt ge is to in return then else satisfies instance of treat as castable cast for let some every if " +
    "map array function fn node text comment processing-instruction element attribute document-node schema-element schema-attribute namespace-node item empty-sequence " +
    "switch typeswitch case default otherwise record tuple enum type while member key value").split(" "),
);
// `key(` is a function too; the rest of the list never is in XPath 3.1.
NOT_CALLS.delete("key");

interface Attribute {
  name: string;
  value: string;
  /** Where the value starts in the text. */
  start: number;
}

function attributes(text: string, start: number, end: number): Attribute[] {
  const tag = text.slice(start, end);
  return [...tag.matchAll(/([^\s=<>/"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => {
    const value = m[2] ?? m[3] ?? "";
    return { name: m[1]!, value, start: start + m.index! + m[0].length - 1 - value.length };
  });
}

/** The parts of an attribute value template between `{` and `}`, with
 * where each starts, skipping `{{` and `}}`. */
function templateParts(value: string, start: number): Array<{ expr: string; start: number }> {
  const out: Array<{ expr: string; start: number }> = [];
  let i = 0;
  while (i < value.length) {
    if (value.startsWith("{{", i) || value.startsWith("}}", i)) {
      i += 2;
      continue;
    }
    if (value[i] === "{") {
      // The closing brace, past strings and nested braces.
      let depth = 1;
      let j = i + 1;
      let quote = "";
      while (j < value.length && depth) {
        const c = value[j]!;
        if (!quote && value.startsWith("(:", j)) {
          const close = value.indexOf(":)", j + 2);
          j = close < 0 ? value.length : close + 2;
          continue;
        }
        if (quote) {
          if (c === quote) quote = "";
        } else if (c === "'" || c === '"') quote = c;
        else if (c === "{") depth++;
        else if (c === "}") depth--;
        j++;
      }
      out.push({ expr: value.slice(i + 1, depth ? j : j - 1), start: start + i + 1 });
      i = j;
      continue;
    }
    i++;
  }
  return out;
}

/** `text` with comments and processing instructions blanked out, and the
 * marks of CDATA sections, so that offsets are unchanged: what may hold
 * text value templates. */
function characterData(text: string): string {
  return text
    .replace(/<!--[\s\S]*?(?:-->|$)|<\?[\s\S]*?(?:\?>|$)/g, (m) => " ".repeat(m.length))
    .replace(/<!\[CDATA\[|\]\]>/g, (m) => " ".repeat(m.length));
}

const DOC_NS = "http://www.oxygenxml.com/ns/doc/xsl";

/** What stands right before the declaration at `start`: the text of the
 * comment there; none when something else or a blank line is between. */
function commentBefore(text: string, start: number): string | undefined {
  const m = /<!--((?:(?!-->)[\s\S])*)-->[^\S\n]*\n?[^\S\n]*$/.exec(text.slice(Math.max(0, start - 3000), start));
  const doc = m?.[1]!.replace(/^[\s*=~#-]+|[\s*=~#-]+$/g, "").replace(/\s+/g, " ");
  return doc || undefined;
}

export function xslModule(text: string): Module {
  const all = elements(text);
  const declarations: Declaration[] = [];
  const references: Reference[] = [];
  const imports: string[] = [];
  const builtinCalls: Reference[] = [];
  const textTemplates: Array<{ start: number; end: number }> = [];
  let open = false;
  const expressions: Expression[] = [];

  // Each element's parent, namespaces in scope and expand-text.
  const parent: Array<number | undefined> = [];
  const scopes: Array<Map<string, string>> = [];
  const expandText: boolean[] = [];
  const lastAt: number[] = [];
  const children: number[][] = all.map(() => []);
  // Compiled only sometimes (use-when here or above), and data the
  // stylesheet does not run (top-level elements that are not XSLT's).
  const conditional: boolean[] = [];
  const inert: boolean[] = [];
  const elementNamespace: string[] = [];
  // What gives the context node of an element's content.
  const contexts: Array<{ start: number; end: number } | undefined> = [];
  all.forEach((e, k) => {
    const up = e.depth > 0 ? lastAt[e.depth - 1] : undefined;
    parent.push(up);
    if (up !== undefined) children[up]!.push(k);
    lastAt[e.depth] = k;
    lastAt.length = e.depth + 1;
    const scope = new Map(up !== undefined ? scopes[up] : []);
    for (const a of attributes(text, e.open.nameEnd, e.open.end)) {
      if (a.name === "xmlns") scope.set("", a.value);
      else if (a.name.startsWith("xmlns:")) scope.set(a.name.slice(6), a.value);
    }
    scopes.push(scope);
    const colon = e.open.name.indexOf(":");
    const isXsl = scope.get(colon < 0 ? "" : e.open.name.slice(0, colon)) === XSLT_NS;
    const own = attributes(text, e.open.nameEnd, e.open.end).find((a) => a.name === (isXsl ? "expand-text" : "xsl:expand-text"));
    const given = attributes(text, e.open.nameEnd, e.open.end);
    elementNamespace.push(given.find((a) => a.name === (isXsl ? "xpath-default-namespace" : "xsl:xpath-default-namespace"))?.value ?? (up !== undefined ? elementNamespace[up]! : ""));
    contexts.push(contextOf(k, up === undefined ? undefined : contexts[up], given));
    conditional.push((up !== undefined && conditional[up]!) || given.some((a) => a.name === "use-when" || a.name === "xsl:use-when" || a.name === "_use-when"));
    inert.push(up !== undefined && (inert[up]! || (up === 0 && xslName(0) !== undefined && !isXsl) || xslName(up) === "import-schema"));
    if (isXsl && ["use-package", "import-schema"].includes(e.open.name.slice(colon + 1))) open = true;
    if (given.some((a) => a.name === "extension-element-prefixes" || a.name === "xsl:extension-element-prefixes")) open = true;
    expandText.push(own ? ["yes", "true", "1"].includes(own.value.trim()) : up !== undefined ? expandText[up]! : false);
  });

  /** The expression that gives the context node inside the element `k`,
   * where `around` is that of the element itself. */
  function contextOf(k: number, around: { start: number; end: number } | undefined, given: Attribute[]): { start: number; end: number } | undefined {
    const place = (name: string) => {
      const a = given.find((x) => x.name === name);
      return a && { start: a.start, end: a.start + a.value.length };
    };
    switch (xslName(k)) {
      case "template":
      case "key":
      case "accumulator-rule":
        return place("match");
      case "for-each":
      case "for-each-group":
      case "iterate":
        return place("select");
      case "copy":
        return place("select") ?? around;
      case "sort": {
        // Of the items the parent sorts, which for xsl:apply-templates is
        // not what its other children see.
        const up = parent[k];
        if (up === undefined || !["apply-templates", "perform-sort"].includes(xslName(up) ?? "")) return around;
        const select = attributes(text, all[up]!.open.nameEnd, all[up]!.open.end).find((a) => a.name === "select");
        return select && { start: select.start, end: select.start + select.value.length };
      }
      case "function":
      case "source-document":
      case "merge":
      case "matching-substring":
      case "non-matching-substring":
        return undefined;
      default:
        return around;
    }
  }

  function xslName(k: number): string | undefined {
    const e = all[k]!;
    const colon = e.open.name.indexOf(":");
    return scopes[k]!.get(colon < 0 ? "" : e.open.name.slice(0, colon)) === XSLT_NS ? e.open.name.slice(colon + 1) : undefined;
  }

  /** Stands for the `xsl:iterate` `k`, whose parameters
   * `xsl:next-iteration` sets, as a template's name would. */
  const iterate = (k: number) => `#iterate-${all[k]!.open.start}`;
  /** The parameters declared in the template or function `k`. */
  const parameters = (k: number): Parameter[] =>
    children[k]!
      .filter((j) => xslName(j) === "param")
      .map((j) => {
        const p = attributes(text, all[j]!.open.nameEnd, all[j]!.open.end);
        const of = (name: string) => p.find((a) => a.name === name)?.value.trim();
        const yes = (v: string | undefined) => v !== undefined && ["yes", "true", "1"].includes(v);
        const label = of("name") ?? "";
        return { name: expand(label, (x) => scopes[j]!.get(x)), label, type: of("as"), required: xslName(k) === "function" || yes(of("required")), tunnel: yes(of("tunnel")) };
      });
  /** What documents the declaration `k`: a comment, or an `xd:doc`,
   * right before it. */
  const documentation = (k: number): string | undefined => {
    const siblings = parent[k] === undefined ? [] : children[parent[k]!]!;
    const j = siblings[siblings.indexOf(k) - 1];
    if (j !== undefined && !text.slice(all[j]!.end, all[k]!.open.start).trim()) {
      const e = all[j]!;
      const colon = e.open.name.indexOf(":");
      if (e.open.name.slice(colon + 1) === "doc" && scopes[j]!.get(colon < 0 ? "" : e.open.name.slice(0, colon)) === DOC_NS) {
        const desc = children[j]!.find((c) => /(?:^|:)desc$/.test(all[c]!.open.name));
        const from = all[desc ?? j]!;
        return text.slice(from.contentStart, from.contentEnd).replace(/<!--[\s\S]*?-->|<[^>]*>/g, " ").replace(/\s+/g, " ").trim() || undefined;
      }
    }
    return commentBefore(text, all[k]!.open.start);
  };
  const character = expandText.includes(true) ? characterData(text) : text;

  all.forEach((e, k) => {
    if (inert[k]) return;
    const scope = scopes[k]!;
    const ns = (p: string) => scope.get(p);
    const local = xslName(k);
    const attrs = attributes(text, e.open.nameEnd, e.open.end);
    const attr = (name: string) => attrs.find((a) => a.name === name);
    const maybe = conditional[k] ? { conditional: true } : {};
    const outside = parent[k] === undefined ? undefined : contexts[parent[k]!];
    const expr = (source: string, start: number, context = outside) => {
      expressions.push({ start, end: start + source.length, scope, elementNamespace: elementNamespace[k]!, context });
      for (const t of scanExpression(source, start)) {
        if (t.kind === "variable") {
          const name = expand(t.qname, ns);
          // A variable the expression binds itself, for the rest of it.
          if (binds(source, t.start - start, t.end - start)) {
            declarations.push({ kind: "variable", name, label: t.qname, start: t.start, end: t.end, fullStart: t.start - 1, fullEnd: t.end, scope: { start: t.end, end: start + source.length } });
          } else references.push({ kind: "variable", name, start: t.start, end: t.end, ...maybe });
        }
        else if (t.kind === "word") {
          if (!NOT_CALLS.has(t.qname)) builtinCalls.push({ kind: "function", name: t.qname, start: t.start, end: t.end, arity: t.arity, ...maybe });
        } else if ((t.qname === "key" || t.qname === "fn:key") && t.firstString !== undefined) {
          const at = source.indexOf(t.firstString, t.end - start);
          references.push({ kind: "key", name: expand(t.firstString.trim(), ns), start: start + at, end: start + at + t.firstString.length, ...maybe });
        } else if (t.qname.includes(":")) references.push({ kind: "function", name: expand(t.qname, ns), start: t.start, end: t.end, arity: t.arity, ...maybe });
      }
    };
    /** Each name in a space-separated list, as a reference. */
    const names = (a: Attribute | undefined, kind: Reference["kind"], skip: RegExp = /^#/) => {
      if (!a) return;
      for (const m of a.value.matchAll(/\S+/g)) if (!skip.test(m[0])) references.push({ kind, name: expand(m[0], ns), start: a.start + m.index!, end: a.start + m.index! + m[0].length, ...maybe });
    };

    // The attributes: XPath, attribute value templates, or names.
    for (const a of attrs) {
      if (a.name === "xmlns" || a.name.startsWith("xmlns:")) continue;
      if (local !== undefined && XPATH.has(a.name)) {
        // These are worked out for each node that matches or is grouped.
        const inner = local === "sort" || (local === "key" && a.name === "use") || (local === "accumulator-rule" && a.name === "select") || (local === "for-each-group" && a.name.startsWith("group-"));
        expr(a.value, a.start, inner ? contexts[k] : outside);
      }
      else if (local === undefined && a.name === "xsl:use-when") expr(a.value, a.start);
      else if (local === undefined || !plainAttribute(local, a.name)) {
        for (const p of templateParts(a.value, a.start)) expr(p.expr, p.start);
      }
    }
    // Text value templates.
    if (expandText[k] && e.open.kind === "start") {
      const run = (from: number, to: number) => {
        for (const p of templateParts(character.slice(from, to), from)) {
          expr(p.expr, p.start, contexts[k]);
          textTemplates.push({ start: p.start, end: p.start + p.expr.length });
        }
      };
      let at = e.contentStart;
      for (const j of children[k]!) {
        run(at, all[j]!.open.start);
        at = all[j]!.end;
      }
      run(at, e.contentEnd);
    }
    names(local === undefined ? attr("xsl:use-attribute-sets") : attr("use-attribute-sets"), "attribute-set");
    names(attr(local === undefined ? "xsl:default-mode" : "default-mode"), "mode");
    if (local === undefined) return;

    const name = attr("name");
    const full = { fullStart: e.open.start, fullEnd: e.end };
    const declare = (kind: Declaration["kind"], extra: Partial<Declaration> = {}) => {
      if (!name) return;
      declarations.push({ kind, name: expand(name.value.trim(), ns), label: name.value.trim(), start: name.start, end: name.start + name.value.length, ...full, type: attr("as")?.value.trim(), value: attr("select")?.value.trim(), doc: documentation(k), ...extra });
    };
    const isTop = parent[k] !== undefined && parent[k] === 0 && all[0] && xslName(0) !== undefined;
    switch (local) {
      case "include":
      case "import": {
        const href = attr("href");
        if (href) imports.push(href.value);
        break;
      }
      case "template": {
        const mode = attr("mode");
        names(mode, "mode");
        const modes = mode ? mode.value.split(/\s+/).filter(Boolean).map((m) => (m.startsWith("#") ? m : expand(m, ns))) : ["#default"];
        if (name) declare("template", { params: parameters(k) });
        const match = attr("match");
        if (match) {
          declarations.push({
            kind: "match",
            name: match.value,
            label: match.value,
            start: match.start,
            end: match.start + match.value.length,
            ...full,
            doc: documentation(k),
            params: parameters(k),
            modes,
            detail: mode ? `mode ${mode.value}` : undefined,
          });
        }
        break;
      }
      case "function": {
        const params = parameters(k);
        declare("function", { arity: params.length, params, label: `${name?.value.trim()}#${params.length}` });
        break;
      }
      case "variable":
      case "param": {
        if (isTop) declare(local);
        else if (parent[k] !== undefined) {
          // Visible in the following siblings and what they hold.
          const up = all[parent[k]!]!;
          const scoped = { scope: { start: e.end, end: up.contentEnd } };
          if (local === "param" && xslName(parent[k]!) === "template") {
            const own = attributes(text, up.open.nameEnd, up.open.end);
            const owner = own.find((a) => a.name === "name")?.value.trim();
            const upScope = scopes[parent[k]!]!;
            declare(local, {
              ...scoped,
              owner: {
                name: owner ? expand(owner, (p) => upScope.get(p)) : undefined,
                match: own.some((a) => a.name === "match"),
                tunnel: ["yes", "true", "1"].includes(attr("tunnel")?.value.trim() ?? ""),
              },
            });
          } else if (local === "param" && xslName(parent[k]!) === "iterate") declare(local, { ...scoped, owner: { name: iterate(parent[k]!), match: false, tunnel: false } });
          else declare(local, scoped);
        }
        break;
      }
      case "accumulator-rule":
        declarations.push({ kind: "variable", name: "Q{}value", label: "value", start: e.open.nameStart, end: e.open.nameEnd, ...full, scope: { start: e.open.nameEnd, end: e.end }, implicit: true });
        break;
      case "mode":
      case "key":
      case "attribute-set":
        declare(local);
        break;
      case "call-template":
        if (name) references.push({ kind: "template", name: expand(name.value.trim(), ns), start: name.start, end: name.start + name.value.length, ...maybe });
        break;
      case "with-param": {
        if (!name || parent[k] === undefined) break;
        const caller = xslName(parent[k]!);
        const up = all[parent[k]!]!;
        const called = caller === "call-template" ? attributes(text, up.open.nameEnd, up.open.end).find((a) => a.name === "name")?.value.trim() : undefined;
        // Those of xsl:evaluate name variables of its expression.
        if (caller === "evaluate") break;
        const tunnel = ["yes", "true", "1"].includes(attr("tunnel")?.value.trim() ?? "");
        let template = called && !tunnel ? expand(called, ns) : null;
        if (caller === "next-iteration") {
          let j: number | undefined = parent[k];
          while (j !== undefined && xslName(j) !== "iterate") j = parent[j];
          if (j === undefined) break;
          template = iterate(j);
        }
        references.push({ kind: "with-param", name: expand(name.value.trim(), ns), start: name.start, end: name.start + name.value.length, template, ...maybe });
        break;
      }
      case "apply-templates":
        names(attr("mode"), "mode");
        break;
    }
  });
  return { declarations, references, imports, builtinCalls, textTemplates, expressions, open };
}
