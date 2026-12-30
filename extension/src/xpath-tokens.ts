// The colours of XPath in text value templates (`<p>{$title}</p>` under
// expand-text="yes"). A TextMate grammar cannot know where expand-text
// applies, so the language server gives these as semantic tokens. The
// rules are the XPath grammar's own (syntaxes/xpath.tmLanguage.json), so
// an expression looks the same in text as in an attribute; package.json
// maps each token type to the grammar's scope.
import grammar from "../syntaxes/xpath.tmLanguage.json" with { type: "json" };

export const TOKEN_TYPES = [
  "xpathComment",
  "xpathString",
  "xpathEscape",
  "xpathNumber",
  "xpathVariable",
  "xpathAxis",
  "xpathKeyword",
  "xpathNodeType",
  "xpathFunction",
  "xpathAttribute",
  "xpathOperator",
  "xpathName",
  "xpathBrace",
] as const;
export type TokenType = (typeof TOKEN_TYPES)[number];

export interface Token {
  type: TokenType;
  start: number;
  end: number;
}

/** A pattern of the grammar in JavaScript's terms: Oniguruma's `\w`
 * holds every letter, and `\h` is a hexadecimal digit. */
const rule = (match: string) => new RegExp(match.replace(/\[([^\]]*)\\w/g, "[$1\\p{L}\\p{N}_").replace(/\\w/g, "[\\p{L}\\p{N}_]").replace(/\\h/g, "[0-9a-fA-F]"), "uy");

const { repository: r } = grammar;
/** In the grammar's order; the first that matches wins. */
const RULES: ReadonlyArray<[TokenType, RegExp]> = [
  ["xpathEscape", rule(r.entity.match)],
  ["xpathNumber", rule(r.number.match)],
  ["xpathVariable", rule(r.variable.match)],
  ["xpathAxis", rule(r.axis.match)],
  ["xpathKeyword", rule(r.keyword.match)],
  ["xpathNodeType", rule(r.nodetype.match)],
  ["xpathFunction", rule(r.function.match)],
  ["xpathAttribute", rule(r.attribute.match)],
  ["xpathOperator", rule(r.operator.match)],
  ["xpathName", rule(r.name.match)],
];

/** Where the string or comment starting at `i` ends, or `i`. */
function skip(expr: string, i: number): number {
  if (expr.startsWith("(:", i)) {
    let depth = 0;
    let j = i;
    do {
      if (expr.startsWith("(:", j)) (depth++, (j += 2));
      else if (expr.startsWith(":)", j)) (depth--, (j += 2));
      else j++;
    } while (depth && j < expr.length);
    return j;
  }
  const quote = ["'", '"', "&quot;"].find((q) => expr.startsWith(q, i));
  if (!quote) return i;
  let j = i + quote.length;
  for (;;) {
    const k = expr.indexOf(quote, j);
    if (k < 0) return expr.length;
    if (quote.length > 1 || expr[k + 1] !== quote) return k + quote.length;
    j = k + 2;
  }
}

/** The tokens of the expression `expr`, which starts at `base`. */
export function xpathTokens(expr: string, base = 0): Token[] {
  const out: Token[] = [];
  let i = 0;
  scan: while (i < expr.length) {
    const end = skip(expr, i);
    if (end > i) {
      out.push({ type: expr[i] === "(" ? "xpathComment" : "xpathString", start: base + i, end: base + end });
      i = end;
      continue;
    }
    for (const [type, re] of RULES) {
      re.lastIndex = i;
      const m = re.exec(expr);
      if (!m?.[0]) continue;
      // A function's rule takes the spaces before its bracket too.
      out.push({ type, start: base + i, end: base + i + m[0].trimEnd().length });
      i += m[0].length;
      continue scan;
    }
    i++;
  }
  return out;
}

/** The tokens of every text value template in `text`, whose expressions
 * are at `templates` (xsl-symbols.ts), in the order of the text. */
export function textTemplateTokens(text: string, templates: ReadonlyArray<{ start: number; end: number }>): Token[] {
  return templates.flatMap((t) => [
    { type: "xpathBrace" as const, start: t.start - 1, end: t.start },
    ...xpathTokens(text.slice(t.start, t.end), t.start),
    ...(text[t.end] === "}" ? [{ type: "xpathBrace" as const, start: t.end, end: t.end + 1 }] : []),
  ]).sort((a, b) => a.start - b.start);
}

/** `tokens` as the protocol sends them: five numbers each, relative to
 * the one before; one that spans lines is given line by line. */
export function encodeTokens(text: string, tokens: Token[]): number[] {
  const data: number[] = [];
  let lineStart = 0;
  let line = 0;
  let lastLine = 0;
  let lastColumn = 0;
  const push = (type: TokenType, start: number, end: number) => {
    for (;;) {
      const next = text.indexOf("\n", lineStart);
      if (next < 0 || next >= start) break;
      lineStart = next + 1;
      line++;
    }
    const column = start - lineStart;
    data.push(line - lastLine, line === lastLine ? column - lastColumn : column, end - start, TOKEN_TYPES.indexOf(type), 0);
    lastLine = line;
    lastColumn = column;
  };
  for (const t of tokens) {
    let at = t.start;
    for (const part of text.slice(t.start, t.end).split("\n")) {
      const length = part.replace(/\r$/, "").length;
      if (length) push(t.type, at, at + length);
      at += part.length + 1;
    }
  }
  return data;
}
