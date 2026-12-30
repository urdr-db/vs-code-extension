// XQuery text as tokens, for xquery-symbols.ts and xquery-hover.ts. What
// is written between the tags of a direct constructor, in strings and in
// comments is no code, but the `{…}` in it is: `<p>Don't {f:x()}</p>`.
// Works on half-typed text: what is not closed goes on to the end.

export interface Token {
  /** "open" and "close" stand around a direct constructor or a string
   * constructor, whose `{…}` are among the tokens between them. */
  kind: "name" | "variable" | "string" | "number" | "symbol" | "open" | "close";
  text: string;
  /** Of a variable, where its name is, without the `$`. */
  start: number;
  end: number;
  /** Of a "close": the text ended before the constructor did. */
  unclosed?: boolean;
}

export interface Tokens {
  tokens: Token[];
  comments: Array<{ start: number; end: number }>;
  /** The prefixes that direct constructors bind, and where. */
  bindings: Array<{ prefix: string; uri: string; start: number; end: number }>;
}

const START = String.raw`\p{L}_`;
const NCNAME = String.raw`[${START}][\p{L}\p{N}\p{M}_.\-·]*`;
export const EQNAME = String.raw`(?:Q\{[^{}]*\}${NCNAME}|${NCNAME}(?::${NCNAME})?)`;
const NAME_AT = new RegExp(EQNAME, "uy");
const NUMBER_AT = /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
const SYMBOLS = [":=", "=>", "!=", "<=", ">=", "<<", ">>", "||", "::", "//", ".."];
const isStart = new RegExp(`[${START}]`, "u");

/** Names an operand follows, so that `<a` after them is an element, not
 * a comparison. */
export const BEFORE_OPERAND = new Set(
  ("return then else and or div idiv mod eq ne lt le gt ge is to in by where satisfies case default union except intersect " +
    "with into modify node nodes of when only before after first last ascending descending as if").split(" "),
);

/** Whether an operand ends with `t`, so that an operator comes next. */
export function endsOperand(t: Token | undefined): boolean {
  if (!t) return false;
  if (t.kind === "name") return !BEFORE_OPERAND.has(t.text);
  if (t.kind === "symbol") return [")", "]", "}", ".", "..", "*"].includes(t.text);
  return t.kind !== "open";
}

export function tokenize(text: string): Tokens {
  const n = text.length;
  const out: Tokens = { tokens: [], comments: [], bindings: [] };
  const { tokens } = out;
  const push = (kind: Token["kind"], start: number, end: number, name = text.slice(start, end)) => tokens.push({ kind, text: name, start, end });
  const nameAt = (i: number): number => {
    NAME_AT.lastIndex = i;
    return NAME_AT.exec(text) ? NAME_AT.lastIndex : i;
  };
  const after = (needle: string, i: number) => {
    const k = text.indexOf(needle, i);
    return k < 0 ? n : k + needle.length;
  };
  const string = (i: number): number => {
    const quote = text[i]!;
    for (let j = i + 1; ; j += 2) {
      j = text.indexOf(quote, j);
      if (j < 0) return n;
      if (text[j + 1] !== quote) return j + 1;
    }
  };
  const comment = (i: number): number => {
    let depth = 0;
    let j = i;
    do {
      if (text.startsWith("(:", j)) (depth++, (j += 2));
      else if (text.startsWith(":)", j)) (depth--, (j += 2));
      else j++;
    } while (depth && j < n);
    out.comments.push({ start: i, end: j });
    return j;
  };

  /** `{…}` in a constructor, from its brace; where it ends. */
  const enclosed = (i: number): number => {
    push("symbol", i, i + 1);
    const j = expression(i + 1, true);
    if (j < n) push("symbol", j, j + 1);
    return Math.min(j + 1, n);
  };

  /** The element constructor whose `<` is at `i`; where it ends. */
  const element = (i: number): number => {
    push("open", i, i + 1);
    const bound: Tokens["bindings"] = [];
    let j = nameAt(i + 1);
    let content = false;
    let closed = false;
    while (j < n) {
      const c = text[j]!;
      if (c === ">") {
        content = true;
        j++;
        break;
      }
      if (text.startsWith("/>", j)) {
        j += 2;
        closed = true;
        break;
      }
      const end = nameAt(j);
      if (end === j) {
        j++;
        continue;
      }
      const name = text.slice(j, end);
      const value = /\s*=\s*(?=["'])/y;
      value.lastIndex = end;
      if (!value.exec(text)) {
        j = end;
        continue;
      }
      const from = value.lastIndex;
      const quote = text[from]!;
      j = from + 1;
      while (j < n) {
        if (text[j] === quote && text[j + 1] !== quote) break;
        if (text[j] === quote || text.startsWith("{{", j) || text.startsWith("}}", j)) j += 2;
        else if (text[j] === "{") j = enclosed(j);
        else j++;
      }
      if (name.startsWith("xmlns:")) bound.push({ prefix: name.slice(6), uri: text.slice(from + 1, j), start: i, end: n });
      j++;
    }
    while (content && j < n) {
      if (text.startsWith("</", j)) {
        closed = text.indexOf(">", j) >= 0;
        j = after(">", j);
        break;
      }
      if (text.startsWith("<!--", j)) j = after("-->", j);
      else if (text.startsWith("<![CDATA[", j)) j = after("]]>", j);
      else if (text.startsWith("<?", j)) j = after("?>", j);
      else if (text.startsWith("{{", j) || text.startsWith("}}", j)) j += 2;
      else if (text[j] === "{") j = enclosed(j);
      else if (text[j] === "<") j = element(j);
      else j++;
    }
    j = Math.min(j, n);
    for (const b of bound) out.bindings.push({ ...b, end: j });
    push("close", j, j, ">");
    if (!closed) tokens.at(-1)!.unclosed = true;
    return j;
  };

  /** ``[…`{…}`…]``, from its start. */
  const stringConstructor = (i: number): number => {
    push("open", i, i + 3);
    let j = i + 3;
    while (j < n && !text.startsWith("]``", j)) {
      if (text.startsWith("`{", j)) {
        j = enclosed(j + 1);
        if (text[j] === "`") j++;
      } else j++;
    }
    const closed = j < n;
    j = Math.min(j + 3, n);
    push("close", j, j, "]``");
    if (!closed) tokens.at(-1)!.unclosed = true;
    return j;
  };

  /** Code from `i` to the end, or to the `}` that ends an enclosed
   * expression. */
  const expression = (i: number, nested: boolean): number => {
    let depth = 0;
    while (i < n) {
      const c = text[i]!;
      if (/\s/.test(c)) i++;
      else if (text.startsWith("(:", i)) i = comment(i);
      else if (text.startsWith("(#", i)) i = after("#)", i);
      else if (c === '"' || c === "'") {
        const end = string(i);
        push("string", i, end);
        i = end;
      } else if (c === "$") {
        let start = i + 1;
        while (/\s/.test(text[start] ?? "")) start++;
        const end = nameAt(start);
        if (end > start) push("variable", start, end);
        else push("symbol", i, i + 1);
        i = Math.max(end, i + 1);
      } else if (isStart.test(c)) {
        const end = nameAt(i);
        push("name", i, Math.max(end, i + 1));
        i = Math.max(end, i + 1);
      } else if (/\d/.test(c) || (c === "." && /\d/.test(text[i + 1] ?? ""))) {
        NUMBER_AT.lastIndex = i;
        NUMBER_AT.exec(text);
        push("number", i, NUMBER_AT.lastIndex);
        i = NUMBER_AT.lastIndex;
      } else if (text.startsWith("``[", i)) i = stringConstructor(i);
      else if (c === "<" && !endsOperand(tokens.at(-1)) && isStart.test(text[i + 1] ?? "")) i = element(i);
      else if (text.startsWith("<!--", i) || (text.startsWith("<?", i) && !endsOperand(tokens.at(-1)))) {
        const end = text.startsWith("<!--", i) ? after("-->", i) : after("?>", i);
        push("string", i, end);
        i = end;
      } else {
        if (c === "{") depth++;
        else if (c === "}" && depth-- === 0 && nested) return i;
        const symbol = SYMBOLS.find((s) => text.startsWith(s, i)) ?? c;
        push("symbol", i, i + symbol.length);
        i += symbol.length;
      }
    }
    return n;
  };
  for (let i = 0; i < n; ) i = expression(i, false);
  return out;
}
