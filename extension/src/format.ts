// Format and Indent, as in Oxygen XML Editor: every element that holds
// only elements (and comments and processing instructions) gets each
// child on its own line, indented one step deeper. An element that holds
// text is mixed content, such as a TEI <p>: it keeps its text and inline
// markup as written, and only its lines move with it. So do elements
// under xml:space="preserve" and xsl:text, whose whitespace counts, and
// CDATA. Comments and the prolog are kept as written.
//
// Tags are tidied, also inside what is kept, as that never changes text:
// one space before each attribute, none around `=`, values in double
// quotes (single where the value holds a double quote), no space before
// `>` or `/>`. A tag written over several lines keeps one attribute per
// line, lined up under the first. Attribute values are never changed.
// Between the children of an element that holds only elements, a blank
// line is kept (several become one).
//
// Whether an element holds text is read from the text, and, where the
// document has a schema, from the schema as well: an element the schema
// lets hold text is kept as written even where this one holds none, as
// adding whitespace between its children would add text.

export interface FormatOptions {
  /** One step of indentation: a tab or some spaces. */
  indent: string;
  /** Whether the schema lets the element `local` in `namespace` hold
   * text; undefined when it does not say. */
  mixed?: (namespace: string, local: string) => boolean | undefined;
}

type Token =
  | { kind: "text" | "comment" | "pi" | "cdata" | "doctype"; start: number; end: number }
  | { kind: "start" | "end" | "empty"; start: number; end: number; name: string };

const NAME_START = /[A-Za-z_:\u00C0-\uFFFF]/;
const NAME_CHAR = /[-.\w:\u00B7\u00C0-\uFFFF]/;

/** The text as tokens, or undefined where it is not well-formed enough
 * to format safely (a tag never finished). */
function tokenize(text: string): Token[] | undefined {
  const out: Token[] = [];
  let i = 0;
  const upTo = (from: number, close: string) => {
    const at = text.indexOf(close, from);
    return at < 0 ? -1 : at + close.length;
  };
  while (i < text.length) {
    const lt = text.indexOf("<", i);
    if (lt !== i) {
      const end = lt < 0 ? text.length : lt;
      out.push({ kind: "text", start: i, end });
      i = end;
      continue;
    }
    let end: number;
    let kind: Token["kind"];
    if (text.startsWith("<!--", i)) [kind, end] = ["comment", upTo(i + 4, "-->")];
    else if (text.startsWith("<![CDATA[", i)) [kind, end] = ["cdata", upTo(i + 9, "]]>")];
    else if (text.startsWith("<?", i)) [kind, end] = ["pi", upTo(i + 2, "?>")];
    else if (text.startsWith("<!", i)) {
      let j = i + 2;
      let depth = 0;
      while (j < text.length && !(text[j] === ">" && depth === 0)) {
        const c = text[j]!;
        if (c === "[") depth++;
        else if (c === "]") depth--;
        else if (c === '"' || c === "'") {
          j = text.indexOf(c, j + 1);
          if (j < 0) return undefined;
        }
        j++;
      }
      [kind, end] = ["doctype", j < text.length ? j + 1 : -1];
    } else {
      const isEnd = text[i + 1] === "/";
      const nameStart = i + (isEnd ? 2 : 1);
      if (!NAME_START.test(text[nameStart] ?? "")) return undefined;
      let nameEnd = nameStart + 1;
      while (nameEnd < text.length && NAME_CHAR.test(text[nameEnd]!)) nameEnd++;
      let j = nameEnd;
      let quote = "";
      while (j < text.length) {
        const c = text[j]!;
        if (quote) {
          if (c === quote) quote = "";
        } else if (c === '"' || c === "'") quote = c;
        else if (c === ">") break;
        else if (c === "<") return undefined;
        j++;
      }
      if (j >= text.length) return undefined;
      const tagKind = isEnd ? "end" : text[j - 1] === "/" ? "empty" : "start";
      out.push({ kind: tagKind, start: i, end: j + 1, name: text.slice(nameStart, nameEnd) });
      i = j + 1;
      continue;
    }
    if (end < 0) return undefined;
    out.push({ kind, start: i, end });
    i = end;
  }
  return out;
}

interface Node {
  token: Token;
  /** For an element with an end tag: the end tag, and what is between. */
  close?: Token;
  children?: Node[];
  /** Prefix to namespace, in force on this element. */
  scope?: Map<string, string>;
}

const XSLT_NS = "http://www.w3.org/1999/XSL/Transform";

function attributes(tag: string): [string, string][] {
  return [...tag.matchAll(/([^\s=<>/"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1]!, m[2] ?? m[3] ?? ""]);
}

/** The tokens as a tree, or undefined if the tags do not match. */
function tree(text: string, tokens: Token[]): Node[] | undefined {
  const root: Node[] = [];
  const stack: Node[] = [];
  const scopes: Map<string, string>[] = [new Map()];
  for (const token of tokens) {
    const siblings = stack.length ? stack[stack.length - 1]!.children! : root;
    if (token.kind === "start" || token.kind === "empty") {
      const scope = new Map(scopes[scopes.length - 1]);
      for (const [k, v] of attributes(text.slice(token.start, token.end))) {
        if (k === "xmlns") scope.set("", v);
        else if (k.startsWith("xmlns:")) scope.set(k.slice(6), v);
      }
      const node: Node = { token, scope };
      siblings.push(node);
      if (token.kind === "start") {
        node.children = [];
        stack.push(node);
        scopes.push(scope);
      }
    } else if (token.kind === "end") {
      const open = stack.pop();
      if (!open || (open.token as { name: string }).name !== token.name) return undefined;
      scopes.pop();
      open.close = token;
    } else siblings.push({ token });
  }
  return stack.length ? undefined : root;
}

const blank = (text: string, t: Token) => t.kind === "text" && !text.slice(t.start, t.end).trim();

/** The text formatted, or undefined if it is not well-formed enough to
 * format. */
export function format(text: string, options: FormatOptions): string | undefined {
  const tokens = tokenize(text);
  const nodes = tokens && tree(text, tokens);
  if (!nodes) return undefined;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";

  const nameOf = (n: Node): [string, string] => {
    const qname = (n.token as { name: string }).name;
    const colon = qname.indexOf(":");
    const prefix = colon < 0 ? "" : qname.slice(0, colon);
    return [n.scope?.get(prefix) ?? "", qname.slice(colon + 1)];
  };

  /** Whether an element is kept as written, with all it holds. */
  const keep = (n: Node): boolean => {
    const children = n.children!;
    if (!children.some((c) => c.token.kind !== "text")) return true;
    if (children.some((c) => c.token.kind === "cdata" || (c.token.kind === "text" && !blank(text, c.token)))) return true;
    const tag = text.slice(n.token.start, n.token.end);
    if (/\sxml:space\s*=\s*["']preserve["']/.test(tag)) return true;
    const [ns, local] = nameOf(n);
    if (ns === XSLT_NS && local === "text") return true;
    return options.mixed?.(ns, local) === true;
  };

  /** Where the line that `offset` is on begins its text. */
  const indentOf = (offset: number) => {
    const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
    return /^[ \t]*/.exec(text.slice(lineStart, offset))![0];
  };

  /** Whether the lines inside may be re-indented: not where whitespace
   * counts. */
  const shiftable = (n: Node) => {
    const tag = text.slice(n.token.start, n.token.end);
    if (/\sxml:space\s*=\s*["']preserve["']/.test(tag)) return false;
    const [ns, local] = nameOf(n);
    if (ns === XSLT_NS && local === "text") return false;
    return !text.slice(n.token.start, n.close?.end ?? n.token.end).includes("<![CDATA[");
  };

  // The output so far, as one string: a tag written over several lines
  // lines its attributes up by the column it starts at.
  let out = "";
  const column = () => out.length - out.lastIndexOf("\n") - 1;
  const lineIndent = () => /^[ \t]*/.exec(out.slice(out.lastIndexOf("\n") + 1))![0];
  const newline = (pad: string) => {
    if (out) out += eol;
    out += pad;
  };

  /** Writes the tokens from `start` to `end` as they were, tidying the
   * tags among them, with their lines moved to `to` when `shift`. */
  const emit = (start: number, end: number, to: string, shift: boolean) => {
    const from = indentOf(start);
    const move = (slice: string) =>
      shift ? slice.replace(/\n([ \t]*)/g, (all, lead: string) => (lead.startsWith(from) ? `\n${to}${lead.slice(from.length)}` : all)) : slice;
    for (let i = first(start); i < tokens.length && tokens[i]!.start < end; i++) {
      const t = tokens[i]!;
      if (t.kind === "start" || t.kind === "empty" || t.kind === "end") out += tidy(text.slice(t.start, t.end), column(), lineIndent(), eol);
      else out += move(text.slice(t.start, t.end));
    }
  };
  /** The index of the token that starts at `offset`. */
  const first = (offset: number) => {
    let lo = 0;
    let hi = tokens.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tokens[mid]!.start < offset) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  /** Writes `nodes`, each on a line of its own at `depth`, keeping a blank
   * line where the text between two of them had one. */
  const children = (nodes: Node[], depth: number) => {
    let blankBefore = false;
    let any = false;
    for (const c of nodes) {
      if (c.token.kind === "text") {
        if (any && (text.slice(c.token.start, c.token.end).match(/\n/g)?.length ?? 0) >= 2) blankBefore = true;
        continue;
      }
      if (blankBefore) out += eol;
      blankBefore = false;
      any = true;
      write(c, depth, false);
    }
  };

  const write = (n: Node, depth: number, preserve: boolean) => {
    const pad = options.indent.repeat(depth);
    const t = n.token;
    newline(pad);
    if (t.kind !== "start") {
      emit(t.start, t.end, pad, !preserve && t.kind !== "cdata");
      return;
    }
    const inPreserve = preserve || /\sxml:space\s*=\s*["']preserve["']/.test(text.slice(t.start, t.end));
    if (inPreserve || keep(n)) {
      emit(t.start, n.close!.end, pad, !inPreserve && shiftable(n));
      return;
    }
    emit(t.start, t.end, pad, true);
    children(n.children!, depth + 1);
    newline(pad);
    emit(n.close!.start, n.close!.end, pad, false);
  };

  if (nodes.some((n) => n.token.kind === "text" && !blank(text, n.token))) return undefined;
  children(nodes, 0);
  out = out.replace(/^(\r?\n)+/, "");
  return (text.startsWith("\uFEFF") ? "\uFEFF" : "") + out + (/\r?\n$/.test(text) ? eol : "");
}

/** The tag `raw` tidied, starting at `column` on a line indented with
 * `indent`, lines ending with `eol`; `raw` itself where it is not a
 * plain tag. */
export function tidy(raw: string, column: number, indent: string, eol = "\n"): string {
  const end = raw.startsWith("</");
  const m = /^<\/?([^\s/>]+)/.exec(raw);
  if (!m) return raw;
  const name = m[1]!;
  let i = m[0].length;
  const attrs: string[] = [];
  let multiline = false;
  const ws = () => {
    const w = /^\s*/.exec(raw.slice(i))![0];
    if (w.includes("\n") && attrs.length) multiline = true;
    i += w.length;
  };
  for (;;) {
    ws();
    if (raw.startsWith("/>", i) && i + 2 === raw.length) break;
    if (raw[i] === ">" && i + 1 === raw.length) break;
    if (end) return raw;
    const a = /^([^\s=/>"']+)\s*=\s*("[^"]*"|'[^']*')/.exec(raw.slice(i));
    if (!a) return raw;
    const value = a[2]!.slice(1, -1);
    attrs.push(`${a[1]}=${value.includes('"') ? a[2] : `"${value}"`}`);
    i += a[0].length;
  }
  const close = raw.endsWith("/>") ? "/>" : ">";
  if (end) return `</${name}>`;
  if (!attrs.length) return `<${name}${close}`;
  const head = `<${name} `;
  if (!multiline) return head + attrs.join(" ") + close;
  const under = indent + " ".repeat(Math.max(0, column - indent.length + head.length));
  return head + attrs.join(`${eol}${under}`) + close;
}
