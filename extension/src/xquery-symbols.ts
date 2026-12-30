// What an XQuery module declares and refers to, for code-nav.ts: its
// functions and global variables, the variables its clauses and
// functions bind, the modules it imports, and the functions and
// variables it uses. A small parser over the tokens of
// xquery-tokens.ts: it knows the forms that bind variables, so that each
// is known exactly where it can be used, and passes over the rest.
// Half-typed text is read as far as it makes sense.
import { expand, type Declaration, type Module, type Parameter, type Reference } from "./code-nav.ts";
import { tokenize, type Token } from "./xquery-tokens.ts";

const LOCAL = "http://www.w3.org/2005/xquery-local-functions";
const FN = "http://www.w3.org/2005/xpath-functions";

/** The prefixes a query has without declaring them, besides those of
 * code-nav.ts: `local:` and the engine's own functions'. */
const PREDECLARED: Array<[string, string]> = [
  ["local", LOCAL],
  ["ft", "urn:urdr:ft"],
  ["validate", "urn:urdr:validate"],
  ["xpath", "urn:urdr:xpath"],
  ["urdr", "urn:urdr"],
  ["file", "http://expath.org/ns/file"],
];

/** Names before `(` that are no functions. */
const RESERVED = new Set(
  ("array attribute comment document-node element empty-sequence function if item map namespace-node node processing-instruction " +
    "schema-attribute schema-element switch text typeswitch").split(" "),
);

/** Names that, where an operator could stand, end the expression before
 * them: the next clause of what is around it. */
const ENDS = new Set("return satisfies then else case default for let where order stable group count modify catch start end when only ascending descending empty collation".split(" "));

/** What `declare` may stand before: a new declaration, also where the one
 * before it is not finished. */
const DECLARED = new Set("function variable namespace option context default updating boundary-space base-uri construction ordering copy-namespaces decimal-format revalidation ft-option".split(" "));

/** What a comment before a declaration says: the text of the description,
 * and of its xqDoc tags those for the parameters and the result. */
function documentation(comment: string): { doc?: string; params: Map<string, string> } {
  const params = new Map<string, string>();
  const body = comment
    .replace(/^\(:[~:]*|:*:\)$/g, "")
    .split("\n")
    .map((l) => l.replace(/^\s*:+/, "").trim())
    .join("\n");
  const [description, ...tags] = body.split(/^@/m);
  const flat = (s: string) => s.replace(/\s+/g, " ").trim();
  let doc = description!.split(/\n{2,}/).map(flat).filter(Boolean).join("\n\n");
  for (const tag of tags) {
    const param = /^param\s+\$?(\S+)\s+(?:-\s+)?([\s\S]*)/.exec(tag);
    const result = /^returns?\s+([\s\S]*)/.exec(tag);
    if (param) params.set(param[1]!, flat(param[2]!));
    else if (result) doc += `${doc ? "\n\n" : ""}Returns: ${flat(result[1]!)}`;
  }
  return { doc: doc || undefined, params };
}

export function xqueryModule(text: string): Module {
  try {
    return read(text);
  } catch (e) {
    // Brackets nested thousands deep: no person's module.
    if (e instanceof RangeError) return { declarations: [], references: [], imports: [] };
    throw e;
  }
}

function read(text: string): Module {
  const { tokens, comments, bindings } = tokenize(text);
  const n = text.length;
  const imports: string[] = [];
  const prefixes = new Map<string, string>(PREDECLARED);
  let functionNamespace: string | undefined;
  const functions: Declaration[] = [];
  const globals: Declaration[] = [];
  const locals: Declaration[] = [];
  const uses: Reference[] = [];

  let p = 0;
  const is = (t: string, at = p) => tokens[at]?.text === t && (tokens[at]!.kind === "name" || tokens[at]!.kind === "symbol");
  const variable = (at = p) => tokens[at]?.kind === "variable";
  const take = (t: string) => is(t) && (p++, true);
  /** Where the last token read ends. */
  const done = () => tokens[p - 1]?.end ?? 0;
  /** Where the next token starts: what was read reaches up to it, so that
   * a cursor after the last word is still in it. */
  const next = () => tokens[p]?.start ?? n;
  const startsDeclaration = () => is("declare") && (DECLARED.has(tokens[p + 1]?.text ?? "") || is("%", p + 1));
  const uri = () => {
    const t = tokens[p];
    if (t?.kind !== "string") return undefined;
    p++;
    return t.text.slice(1, -1);
  };

  const bind = (t: Token, scope: Declaration["scope"], more: Partial<Declaration> = {}): Declaration => {
    const d: Declaration = { kind: "variable", name: t.text, label: `$${t.text}`, start: t.start, end: t.end, fullStart: t.start - 1, fullEnd: t.end, scope, ...more };
    locals.push(d);
    return d;
  };

  /** Past brackets and all that is in them. */
  const skipBrackets = () => {
    let depth = 0;
    for (; p < tokens.length && !startsDeclaration(); p++) {
      const t = tokens[p]!;
      if (t.kind !== "symbol") continue;
      if ("([{".includes(t.text)) depth++;
      else if (")]}".includes(t.text) && --depth === 0) {
        p++;
        return;
      }
    }
  };

  /** A sequence type, as text. */
  const type = (): string | undefined => {
    const from = p;
    while (take("%")) {
      p++;
      if (is("(")) skipBrackets();
    }
    if (is("(")) skipBrackets();
    else if (tokens[p]?.kind === "name") {
      const f = is("function");
      p++;
      if (is("(")) skipBrackets();
      if (f && take("as")) type();
    } else return undefined;
    if (is("?") || is("*") || is("+")) p++;
    return text.slice(tokens[from]!.start, done()).replace(/\s+/g, " ");
  };
  const as = () => (take("as") ? type() : undefined);

  /** `($a as T, $b) as T { … }` of a function, from its `(`. */
  const functionRest = (docs?: Map<string, string>): { params: Parameter[]; type?: string } => {
    const own: Declaration[] = [];
    const params: Parameter[] = [];
    p++;
    while (p < tokens.length && !is(")") && !is("{") && !is(";") && !startsDeclaration()) {
      const t = tokens[p++]!;
      if (t.kind !== "variable") continue;
      const of = as();
      own.push(bind(t, { start: t.end, end: t.end }, { kind: "param", type: of, doc: docs?.get(t.text) }));
      params.push({ name: t.text, label: t.text, type: of, required: true, tunnel: false, doc: docs?.get(t.text) });
    }
    take(")");
    const result = as();
    if (is("{")) block();
    for (const d of own) d.scope!.end = done();
    return { params, type: result };
  };

  /** `{ … }` */
  const block = () => {
    p++;
    expression();
    take("}");
  };

  /** Expressions separated by commas, to what closes them; how many. */
  const expression = (): number => {
    let count = 0;
    let any = false;
    for (;;) {
      const from = p;
      single();
      if (p > from) any = true;
      if (is(",")) {
        p++;
        count++;
      } else if (p === from) {
        const t = tokens[p];
        // A clause without its start, as while it is typed: go on after it.
        if (t?.kind === "name" && !startsDeclaration()) p++;
        else break;
      } else if (tokens[p]?.kind !== "name" || startsDeclaration()) break;
    }
    return any ? count + 1 : 0;
  };

  /** The bindings of `for`, `let`, `some`, `every` and `copy`, after the
   * keyword; each reaches from the end of its expression on. */
  const clause = (binding: Binding, open: Declaration[]) => {
    do {
      if (is("score") && variable(p + 1)) p++;
      const t = tokens[p];
      if (t?.kind !== "variable") return;
      p++;
      const found = [bind(t, { start: n, end: n }, { binding, type: as() })];
      if (take("allowing")) take("empty");
      while ((is("at") || is("score")) && variable(p + 1)) {
        const at = is("at");
        p += 2;
        found.push(bind(tokens[p - 1]!, { start: n, end: n }, { binding: at ? "at" : "score" }));
      }
      if (take(":=") || take("in")) {
        const from = tokens[p]?.start ?? n;
        single();
        found[0]!.value = text.slice(from, Math.max(from, done()));
      }
      for (const d of found) d.scope!.start = done();
      open.push(...found);
    } while (take(","));
  };

  /** `for tumbling window $w in … start … end …`, after `for`. */
  const window = (open: Declaration[]) => {
    p += 2;
    const w = tokens[p];
    if (w?.kind !== "variable") return;
    p++;
    const d = bind(w, { start: n, end: n }, { binding: "window", type: as() });
    if (take("in")) single();
    while (is("start") || is("end") || (is("only") && is("end", p + 1))) {
      take("only");
      const binding = tokens[p++]!.text as Binding;
      for (;;) {
        if (is("at") || is("previous") || is("next")) p++;
        if (!variable()) break;
        open.push(bind(tokens[p]!, { start: tokens[p]!.end, end: n }, { binding }));
        p++;
      }
      if (take("when")) single();
    }
    d.scope!.start = done();
    open.push(d);
  };

  const flwor = () => {
    const open: Declaration[] = [];
    for (;;) {
      if (is("for") && (is("tumbling", p + 1) || is("sliding", p + 1))) {
        p++;
        window(open);
      } else if (is("for") || is("let")) clause(tokens[p++]!.text as Binding, open);
      else if (take("where")) single();
      else if (is("order") || is("stable")) {
        take("stable");
        p++;
        take("by");
        do {
          single();
          if (is("ascending") || is("descending")) p++;
          if (take("empty")) p++;
          if (take("collation")) p++;
        } while (take(","));
      } else if (take("group")) {
        take("by");
        do {
          const t = tokens[p];
          if (t?.kind !== "variable") break;
          p++;
          const of = as();
          if (take(":=")) {
            const from = tokens[p]?.start ?? n;
            single();
            open.push(bind(t, { start: done(), end: n }, { binding: "group by", type: of, value: text.slice(from, Math.max(from, done())) }));
          } else uses.push({ kind: "variable", name: t.text, start: t.start, end: t.end });
          if (take("collation")) p++;
        } while (take(","));
      } else if (is("count") && variable(p + 1)) {
        p += 2;
        open.push(bind(tokens[p - 1]!, { start: tokens[p - 1]!.end, end: n }, { binding: "count" }));
      } else {
        if (take("return")) single();
        break;
      }
    }
    for (const d of open) d.scope!.end = next();
  };

  /** One expression, to the comma, bracket or keyword that ends it. */
  const single = () => {
    /** An operand was read, so an operator comes next. */
    let operand = false;
    let renames = false;
    while (p < tokens.length) {
      const t = tokens[p]!;
      if (startsDeclaration()) return;
      if (t.kind === "close") return;
      if (t.kind === "open") {
        let depth = 0;
        do {
          const kind = tokens[p]!.kind;
          if (kind === "open") depth++;
          else if (kind === "close") depth--;
          if (is("{")) block();
          else p++;
        } while (depth && p < tokens.length && !startsDeclaration());
        operand = true;
      } else if (t.kind === "variable") {
        uses.push({ kind: "variable", name: t.text, start: t.start, end: t.end });
        p++;
        operand = true;
      } else if (t.kind === "string" || t.kind === "number") {
        p++;
        operand = true;
      } else if (t.kind === "symbol") {
        if ([",", ";", ")", "]", "}"].includes(t.text)) return;
        p++;
        if ("([{".includes(t.text)) {
          expression();
          take({ "(": ")", "[": "]", "{": "}" }[t.text]!);
          operand = true;
        } else if (t.text === "=>" && tokens[p]?.kind === "name") call(1);
        else operand = [".", ".."].includes(t.text) || (t.text === "*" && !operand);
      } else if (operand) {
        if (ENDS.has(t.text)) return;
        p++;
        if ((t.text === "as" && !renames) || (t.text === "of" && is("instance", p - 2))) type();
        else operand = false;
      } else {
        if ((is("for") || is("let")) && (variable(p + 1) || is("score", p + 1) || is("tumbling", p + 1) || is("sliding", p + 1))) flwor();
        else if ((is("some") || is("every")) && variable(p + 1)) {
          const open: Declaration[] = [];
          p++;
          clause(t.text as Binding, open);
          if (take("satisfies")) single();
          for (const d of open) d.scope!.end = next();
        } else if (is("copy") && variable(p + 1)) {
          const open: Declaration[] = [];
          p++;
          clause("copy", open);
          if (take("modify")) single();
          if (take("return")) single();
          for (const d of open) d.scope!.end = next();
        } else if (is("if") && is("(", p + 1)) {
          group();
          if (take("then")) single();
          if (take("else")) single();
        } else if ((is("switch") || is("typeswitch")) && is("(", p + 1)) {
          const types = is("typeswitch");
          group();
          while (is("case") || is("default")) {
            const of = types && is("case");
            p++;
            let d: Declaration | undefined;
            if (types && variable()) {
              d = bind(tokens[p]!, { start: tokens[p]!.end, end: n }, { binding: "case" });
              p++;
              take("as");
            }
            if (of) {
              const from = tokens[p]?.start ?? n;
              do type();
              while (take("|"));
              if (d) d.type = text.slice(from, Math.max(from, done()));
            } else if (!types && !is("return")) single();
            if (take("return")) single();
            if (d) d.scope!.end = next();
          }
        } else if (is("try") && is("{", p + 1)) {
          p++;
          block();
          while (take("catch")) {
            while (p < tokens.length && !is("{") && !is(";") && !startsDeclaration()) p++;
            if (is("{")) block();
          }
        } else if (is("function") && is("(", p + 1)) {
          p++;
          functionRest();
        } else if (["element", "attribute", "processing-instruction", "namespace"].includes(t.text) && tokens[p + 1]?.kind === "name" && is("{", p + 2)) {
          p += 2;
        } else {
          if (is("rename")) renames = true;
          call(0);
        }
        operand = true;
      }
    }
  };

  /** `name (…)`, from the name. */
  const group = () => {
    p += 2;
    expression();
    take(")");
  };

  /** A name, which is a function where `(` or `#` follows; `more` are the
   * arguments it has besides those in the brackets. */
  const call = (more: number) => {
    const t = tokens[p++]!;
    if (is("(")) {
      if (RESERVED.has(t.text)) {
        skipBrackets();
        return;
      }
      p++;
      const use: Reference = { kind: "function", name: t.text, start: t.start, end: t.end };
      uses.push(use);
      use.arity = expression() + more;
      take(")");
    } else if (is("#") && tokens[p + 1]?.kind === "number") {
      uses.push({ kind: "function", name: t.text, start: t.start, end: t.end, arity: Number(tokens[p + 1]!.text) });
      p += 2;
    }
  };

  /** Past the `;` that ends a declaration; where that is. */
  const finish = (): number => {
    while (p < tokens.length && !is(";") && !startsDeclaration()) p++;
    return take(";") ? done() : Math.max(done(), 0);
  };

  while (p < tokens.length) {
    const first = tokens[p]!;
    if (is("xquery") && (is("version", p + 1) || is("encoding", p + 1))) finish();
    else if (is("module") && is("namespace", p + 1) && is("=", p + 3)) {
      const prefix = tokens[p + 2]!.text;
      p += 4;
      const ns = uri();
      if (ns !== undefined) prefixes.set(prefix, ns);
      finish();
    } else if (is("import") && (is("module", p + 1) || is("schema", p + 1))) {
      const module = is("module", p + 1);
      p += 2;
      let prefix: string | undefined;
      if (is("namespace") && is("=", p + 2)) {
        prefix = tokens[p + 1]!.text;
        p += 3;
      } else while (tokens[p]?.kind === "name") p++;
      const ns = uri();
      if (prefix && ns !== undefined) prefixes.set(prefix, ns);
      if (take("at")) {
        do {
          const at = uri();
          if (at !== undefined && module) imports.push(at);
        } while (take(","));
      }
      finish();
    } else if (startsDeclaration()) {
      const comment = comments.filter((c) => c.end <= first.start).at(-1);
      const about = comment && !text.slice(comment.end, first.start).trim() && !/\n\s*\n/.test(text.slice(comment.end, first.start)) ? documentation(text.slice(comment.start, comment.end)) : undefined;
      p++;
      while (is("%") || is("updating")) {
        if (take("updating")) continue;
        p += 2;
        if (is("(")) skipBrackets();
      }
      const name = tokens[p + 1];
      if (is("function") && name?.kind === "name") {
        p += 2;
        const { params, type: result } = is("(") ? functionRest(about?.params) : { params: [], type: undefined };
        const d: Declaration = { kind: "function", name: name.text, label: `${name.text}#${params.length}`, start: name.start, end: name.end, fullStart: first.start, fullEnd: 0, arity: params.length, params, type: result, doc: about?.doc };
        functions.push(d);
        d.fullEnd = finish();
      } else if (is("variable") && name?.kind === "variable") {
        p += 2;
        const d: Declaration = { kind: "variable", name: name.text, label: `$${name.text}`, start: name.start, end: name.end, fullStart: first.start, fullEnd: 0, type: as(), doc: about?.doc };
        globals.push(d);
        if (take("external")) d.binding = "external";
        if (take(":=")) {
          const from = tokens[p]?.start ?? n;
          expression();
          d.value = text.slice(from, Math.max(from, done()));
        }
        d.fullEnd = finish();
      } else if (is("namespace") && is("=", p + 2)) {
        p += 3;
        const ns = uri();
        if (ns !== undefined) prefixes.set(name!.text, ns);
        finish();
      } else if (is("default") && is("function", p + 1) && is("namespace", p + 2)) {
        p += 3;
        functionNamespace = uri();
        finish();
      } else if (is("context")) {
        while (p < tokens.length && !is(":=") && !is(";") && !startsDeclaration()) p++;
        if (take(":=")) expression();
        finish();
      } else finish();
    } else {
      expression();
      // A bracket nothing opened, or the end of a module's part.
      if (p < tokens.length && !startsDeclaration()) p++;
    }
  }

  // The names, now that every prefix is known.
  const ns = (offset: number) => (prefix: string) => {
    const own = bindings.filter((b) => b.prefix === prefix && b.start <= offset && offset < b.end).sort((a, b) => b.start - a.start)[0];
    return own?.uri ?? prefixes.get(prefix);
  };
  for (const d of [...globals, ...locals]) d.name = expand(d.name, ns(d.start));
  for (const d of functions) {
    d.name = expand(d.name, ns(d.start), functionNamespace ?? LOCAL);
    for (const x of d.params!) x.name = expand(x.name, ns(d.start));
  }
  const references: Reference[] = [];
  const builtinCalls: Reference[] = [];
  for (const u of uses.sort((a, b) => a.start - b.start)) {
    if (u.kind === "function" && !u.name.includes(":") && !u.name.startsWith("Q{") && (functionNamespace ?? FN) === FN) builtinCalls.push(u);
    else references.push({ ...u, name: expand(u.name, ns(u.start), u.kind === "function" ? functionNamespace : "") });
  }
  return { declarations: [...functions, ...globals, ...locals.sort((a, b) => a.start - b.start)], references, imports, builtinCalls };
}

type Binding = NonNullable<Declaration["binding"]>;
