// The language server: checks open documents with the Rust core and
// publishes what it finds as diagnostics. The same in desktop VS Code
// (server.ts) and in VS Code for the Web (server-web.ts); the bundle for
// the web takes "vscode-languageserver/node" from its browser half.
import {
  CodeActionKind,
  CompletionItemKind,
  SymbolKind,
  InsertTextFormat,
  MarkupKind,
  type CodeAction,
  type CompletionItem,
  type Connection,
  type SelectionRange,
  Diagnostic,
  DiagnosticSeverity,
  DiagnosticTag,
  ErrorCodes,
  ResponseError,
  TextDocuments,
  TextDocumentSyncKind,
} from "vscode-languageserver/node";
import { TextDocument } from "vscode-languageserver-textdocument";
import { builtins, check, outline, validate, type Kind } from "./core.ts";
import { suggestQuery } from "./xquery-complete.ts";
import { queryNamespaces } from "./xquery-names.ts";
import { suggestXslt } from "./xsl-complete.ts";
import { hoverQuery, querySignature } from "./xquery-hover.ts";
import { hoverXslt, signatureHelp } from "./xsl-hover.ts";
import { undefinedNames, unusedNames, type LintProblem } from "./xsl-lint.ts";
import { xslFixes } from "./xsl-fixes.ts";
import { RenameError, renameEdits, renameRange, XQUERY, XSLT } from "./xsl-rename.ts";
import { nameTests, readNamespaces, unknownNames, type Inputs } from "./xpath-names.ts";
import { includersOf, problemsInUse, queryImports } from "./includers.ts";
import { encodeTokens, textTemplateTokens, TOKEN_TYPES } from "./xpath-tokens.ts";
import { prefetchModules } from "./prefetch.ts";
import { readDocs, type Docs } from "./docs.ts";
import { schemaHints } from "./hints.ts";
import { hover, Index, mayHold, selectionContent, suggest, type Outline } from "./suggest.ts";
import { elements, tagNames } from "./elements.ts";
import { format } from "./format.ts";
import { fixesAt, type Fix } from "./fixes.ts";
import { definitions, load, references, type Loaded, type Module } from "./code-nav.ts";
import { xslModule } from "./xsl-symbols.ts";
import { xqueryModule } from "./xquery-symbols.ts";
import { idAt, idProblems, links } from "./ids.ts";
import { xpathStylesheet, type XPathAnswer } from "./xpath.ts";
import { contextAt } from "./context.ts";
import { documentOutline } from "./document-outline.ts";
import { locate } from "./locate.ts";
import { byteToIndex, indexToPosition, lineColumnToIndex, wordEnd } from "./positions.ts";
import type { Reader } from "./converse.ts";
import { folderOf, folderReader, type FolderRead } from "./folders.ts";
import { explain, makeReader, type Settings } from "./reader.ts";
import { Transformer, type TransformParams } from "./transforms.ts";
import { ODD_RNG, OddCompiler, oddReader, rewriteOddModels } from "./odd.ts";
import { inputSchemas, normalizeOutline, outputSchemas, type OutputSchema } from "./output-schemas.ts";
import type { Platform } from "./platform.ts";

/** Serves the client on `connection`. */
export function serve(connection: Connection, platform: Platform): void {
  const documents = new TextDocuments(TextDocument);

  let settings: Settings = { validation: true, fetchRemote: true, delay: 400, transformTimeout: 60, oddSource: "" };
  /** The workspace folders, as URIs ending in `/`. */
  let folders: string[] = [];
  const reader = () => makeReader(settings, (uri) => documents.get(uri)?.getText(), platform);

  connection.onInitialize(async (params) => {
    const options = (params.initializationOptions ?? {}) as Partial<Settings>;
    settings = { ...settings, ...options };
    folders = (params.workspaceFolders ?? []).map((f) => (f.uri.endsWith("/") ? f.uri : `${f.uri}/`));
    if (!folders.length && params.rootUri) folders = [params.rootUri.endsWith("/") ? params.rootUri : `${params.rootUri}/`];
    await platform.init(options);
    return {
      capabilities: {
        textDocumentSync: TextDocumentSyncKind.Incremental,
        completionProvider: { triggerCharacters: ["<", "/", " ", '"', "'", ":", "$", "{", "@", "["] },
        hoverProvider: true,
        renameProvider: { prepareProvider: true },
        definitionProvider: true,
        referencesProvider: true,
        linkedEditingRangeProvider: true,
        documentFormattingProvider: true,
        selectionRangeProvider: true,
        codeActionProvider: { codeActionKinds: [CodeActionKind.QuickFix] },
        documentSymbolProvider: true,
        signatureHelpProvider: { triggerCharacters: ["(", ",", '"', "'"], retriggerCharacters: [")"] },
        semanticTokensProvider: { legend: { tokenTypes: [...TOKEN_TYPES], tokenModifiers: [] }, full: true },
      },
    };
  });

  connection.onDidChangeConfiguration((change) => {
    const u = (change.settings as { urdr?: Record<string, unknown> } | undefined)?.urdr;
    if (u) {
      const v = u["validation"] as { enabled?: boolean; fetchRemoteSchemas?: boolean } | undefined;
      settings = {
        ...settings,
        validation: v?.enabled ?? settings.validation,
        fetchRemote: v?.fetchRemoteSchemas ?? settings.fetchRemote,
        delay: (u["checkDelay"] as number | undefined) ?? settings.delay,
        transformTimeout: (u["transform"] as { timeout?: number } | undefined)?.timeout ?? settings.transformTimeout,
        oddSource: (u["odd"] as { source?: string } | undefined)?.source ?? settings.oddSource,
        outputSchemas: (u["xslt"] as { outputSchemas?: Record<string, string> } | undefined)?.outputSchemas ?? settings.outputSchemas,
        inputSchemas: (u["xslt"] as { inputSchemas?: Record<string, string> } | undefined)?.inputSchemas ?? settings.inputSchemas,
      };
    }
    documents.all().forEach((d) => schedule(d, 0));
  });

  const XSLT_NS = "http://www.w3.org/1999/XSL/Transform";
  const TEI_NS = "http://www.tei-c.org/ns/1.0";

  /** What to check a document as, by its language and, for XML, its root. */
  function kindOf(doc: TextDocument): Kind | "xml" | undefined {
    if (doc.languageId === "xquery") return "xquery";
    if (doc.languageId === "xsl") return "xslt";
    if (doc.languageId === "xml") {
      const head = doc.getText().slice(0, 4000);
      return head.includes(XSLT_NS) && /<([\w-]+:)?(stylesheet|transform|package)[\s>]/.test(head) ? "xslt" : "xml";
    }
    return undefined;
  }

  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const versions = new Map<string, number>();

  function schedule(doc: TextDocument, delay = settings.delay): void {
    clearTimeout(timers.get(doc.uri));
    timers.set(
      doc.uri,
      setTimeout(() => {
        timers.delete(doc.uri);
        void run(doc);
      }, delay),
    );
  }

  async function run(doc: TextDocument): Promise<void> {
    const kind = kindOf(doc);
    if (!kind) return;
    const version = doc.version;
    versions.set(doc.uri, version);
    const text = doc.getText();
    const read = reader();
    let diagnostics: Diagnostic[];
    try {
      diagnostics = kind === "xml" ? await xmlDiagnostics(doc.uri, text, read) : await codeDiagnostics(kind, doc.uri, text, read);
    } catch (e) {
      connection.console.error(`Checking ${doc.uri} failed: ${e instanceof Error ? e.stack : String(e)}`);
      return;
    }
    // A newer check has started meanwhile: its answer wins.
    if (versions.get(doc.uri) !== version) return;
    void connection.sendDiagnostics({ uri: doc.uri, version, diagnostics });
  }

  function range(text: string, start: number, end: number) {
    return { start: indexToPosition(text, start), end: indexToPosition(text, Math.max(end, start + 1)) };
  }

  /** What reads each stylesheet that includes or imports `uri`, with its
   * modules. */
  async function includingModules(uri: string, read: ReturnType<typeof makeReader>): Promise<Array<() => Promise<Loaded[]>>> {
    const all = await includersOf(uri, await stylesheets(), read);
    return all.map((u) => async () => load(u, (await read(u)) ?? "", read, xslModule));
  }

  /** The names in the XPath of `modules[0]` that its documents' schemas
   * don't have. */
  async function unknownIn(uri: string, modules: Loaded[]) {
    const named = new Set(nameTests(modules[0]!).flatMap((t) => [t.name, ...(Array.isArray(t.parents) ? t.parents : [])].map((n) => n[0])));
    return unknownNames(modules, await inputsOf(uri, named));
  }

  /** The fixes for the problems `found` in a stylesheet (xsl-fixes.ts). */
  async function stylesheetFixes(uri: string, text: string, found: Diagnostic[]): Promise<Array<{ fix: Fix; diagnostic: Diagnostic }>> {
    const read = reader();
    const modules = await load(uri, text, read, xslModule);
    const here = modules[0]!;
    const codes = new Set(found.map((d) => d.code));
    const problems: LintProblem[] = [
      ...(codes.has("unused") ? unusedNames(here) : []),
      ...(codes.has("unknown-name") ? (await unknownIn(uri, modules)).map((p) => ({ ...p, code: "unknown-name" })) : []),
      ...([...codes].some((c) => c !== "unused" && c !== "unknown-name") ? await undefinedNames(modules, builtins()) : []),
    ];
    const out: Array<{ fix: Fix; diagnostic: Diagnostic }> = [];
    for (const diagnostic of found) {
      const same = problems.filter((p) => p.code === diagnostic.code).map((p) => ({ p, at: range(text, p.start, p.end).start }));
      const { line, character } = diagnostic.range.start;
      // The engine's own error may be placed on the whole instruction.
      const exact = same.filter(({ at }) => at.line === line && at.character === character);
      for (const { p } of exact.length ? exact : same.filter(({ at }) => at.line === line)) {
        let users = modules;
        if (p.declaration?.owner?.name) users = [...modules, ...(await Promise.all((await includingModules(uri, read)).map((get) => get()))).flat()];
        for (const fix of xslFixes(here, p, users)) out.push({ fix, diagnostic });
      }
    }
    return out;
  }

  async function codeDiagnostics(kind: Kind, uri: string, text: string, read: ReturnType<typeof makeReader>): Promise<Diagnostic[]> {
    const known = kind === "xpath" ? {} : await prefetchModules(kind, uri, text, read);
    const answer = await check(kind, uri, text, read, known);
    const modules = kind === "xslt" ? await load(uri, text, read, xslModule) : [];
    if (kind === "xslt") {
      const including = async () =>
        (await includersOf(uri, await stylesheets(), read)).map((u) => async () => (await check("xslt", u, (await read(u)) ?? "", read)).problems);
      answer.problems = await problemsInUse(uri, new Set(modules.map((m) => m.uri)), answer.problems, including);
    }
    const problems: Diagnostic[] = answer.problems.map((p) => {
      let start = 0;
      let end = 1;
      if (p.start !== null) {
        start = byteToIndex(text, p.start);
        end = byteToIndex(text, p.end ?? p.start);
        if (end <= start) end = wordEnd(text, start);
      } else if (p.line > 0 && !p.uri) {
        start = lineColumnToIndex(text, p.line, Math.max(1, p.column));
        end = wordEnd(text, start);
      }
      const where = p.uri ? `${p.uri}${p.line ? `, line ${p.line}` : ""}: ` : "";
      return {
        range: range(text, start, end),
        severity: DiagnosticSeverity.Error,
        code: p.code,
        source: kind === "xslt" ? "Urðr XSLT" : kind === "xpath" ? "Urðr XPath" : "Urðr XQuery",
        message: explain(where + p.message),
      };
    });
    if (kind !== "xslt") return problems;
    // Names the engine's check says nothing of (xsl-lint.ts).
    const found = await undefinedNames(modules, builtins(), () => includingModules(uri, read));
    for (const p of found) {
      const at = range(text, p.start, p.end);
      // The engine's own word for the same mistake is enough.
      if (problems.some((q) => q.severity === DiagnosticSeverity.Error && q.code === p.code && q.range.start.line === at.start.line)) continue;
      problems.push({ range: at, severity: DiagnosticSeverity.Warning, code: p.code, source: "Urðr XSLT", message: p.message });
    }
    // Names in XPath that the documents' schema doesn't have.
    for (const p of await unknownIn(uri, modules)) {
      problems.push({ range: range(text, p.start, p.end), severity: DiagnosticSeverity.Warning, code: "unknown-name", source: "Urðr XSLT", message: p.message });
    }
    for (const p of unusedNames(modules[0]!)) {
      problems.push({ range: range(text, p.start, p.end), severity: DiagnosticSeverity.Hint, tags: [DiagnosticTag.Unnecessary], code: p.code, source: "Urðr XSLT", message: p.message });
    }
    return problems;
  }

  /** The stylesheets of the workspace, from the client, kept a while:
   * those that include or import another are looked for among them. */
  let listed: { at: number; uris: Promise<string[]> } | undefined;
  function stylesheets(fresh = false): Promise<string[]> {
    if (!listed || fresh || Date.now() - listed.at > 30_000) {
      listed = { at: Date.now(), uris: connection.sendRequest<string[]>("urdr/stylesheets").catch(() => []) };
    }
    const open = documents.all().filter((d) => kindOf(d) === "xslt").map((d) => d.uri);
    return listed.uris.then((uris) => [...new Set([...open, ...uris])]);
  }

  /** The workspace's XQuery files, and those open. */
  async function queries(): Promise<string[]> {
    const uris = await connection.sendRequest<string[]>("urdr/queries").catch(() => []);
    return [...new Set([...documents.all().filter((d) => kindOf(d) === "xquery").map((d) => d.uri), ...uris])];
  }

  async function xmlDiagnostics(uri: string, text: string, read: ReturnType<typeof makeReader>): Promise<Diagnostic[]> {
    if (!settings.validation) return [];
    // An ODD named as the schema is compiled, and its schemas checked
    // against instead.
    const { text: checked, odds } = rewriteOddModels(text, (ref) => new URL(ref, uri).href);
    const failures = new Map<string, string>();
    const report = await validate(uri, checked, odds.length ? oddReader(read, odds_, failures) : read);
    if (report.error) {
      // Not well-formed: the parser says where, in bytes.
      const at = /\(at byte (\d+)\)/.exec(report.error.message);
      const start = at ? byteToIndex(text, Number(at[1])) : 0;
      return [
        {
          range: range(text, start, start + 1),
          severity: DiagnosticSeverity.Error,
          code: report.error.code,
          source: "Urðr XML",
          message: report.error.message.replace(/\s*\(at byte \d+\)/, ""),
        },
      ];
    }
    const out: Diagnostic[] = (report.issues ?? []).map((i) => {
      const at = i.path ? locate(text, i.path) : undefined;
      return {
        range: range(text, at?.start ?? 0, at?.end ?? 1),
        severity: i.severity === "warning" ? DiagnosticSeverity.Warning : i.severity === "info" ? DiagnosticSeverity.Information : DiagnosticSeverity.Error,
        code: i.constraint || undefined,
        source: `Urðr ${languageName(i.language)}`,
        message: explain(i.message),
      };
    });
    // Schemas the document names that could not be read: say so once, at
    // the top. A document that names no schema gets no message.
    for (const [odd, why] of failures) {
      const name = odd.slice(odd.lastIndexOf("/") + 1);
      const at = Math.max(0, text.indexOf(name));
      out.push({ range: range(text, at, at + name.length), severity: DiagnosticSeverity.Error, source: "Urðr ODD", message: why });
    }
    // In TEI, ids given twice and #pointers to ids the document lacks.
    if (text.slice(0, 4000).includes(TEI_NS)) {
      for (const p of idProblems(links(text))) {
        out.push({
          range: range(text, p.start, p.end),
          severity: p.severity === "error" ? DiagnosticSeverity.Error : DiagnosticSeverity.Warning,
          source: "Urðr TEI",
          message: p.message,
        });
      }
    }
    const needed = (report.needed ?? []).filter((n) => !n.startsWith(ODD_RNG));
    if (needed.length) {
      out.push({
        range: range(text, 0, 1),
        severity: DiagnosticSeverity.Warning,
        source: "Urðr XML",
        message: explain(report.note || `Could not read ${needed.join(", ")}`),
      });
    }
    return out;
  }

  function languageName(language: string): string {
    return ({ "relax-ng": "RELAX NG", xsd: "XSD", schematron: "Schematron", dtd: "DTD" } as Record<string, string>)[language] ?? language;
  }

  // Suggestions and hovers: an index of the schema each XML document
  // names, kept while the names stay the same.
  const indexes = new Map<string, Promise<Index | undefined>>();

  function indexFor(doc: TextDocument): Promise<Index | undefined> {
    const { text } = rewriteOddModels(doc.getText(), (ref) => new URL(ref, doc.uri).href);
    const hints = schemaHints(text, (ref) => new URL(ref, doc.uri).href);
    if (!hints.length) return Promise.resolve(undefined);
    const key = JSON.stringify(hints);
    let p = indexes.get(key);
    if (!p) {
      const read = oddReader(reader(), odds_);
      p = outline(hints, read).then(({ answer, files }) => {
        if (!answer.outline) {
          // Nothing to suggest from yet (a schema not readable): try again
          // next time rather than keep the miss.
          indexes.delete(key);
          return undefined;
        }
        return new Index(answer.outline, readDocs(Object.values(files)));
      });
      p.catch(() => indexes.delete(key));
      indexes.set(key, p);
    }
    return p;
  }

  const NO_DOCS = { elements: new Map<string, string>(), attributes: new Map<string, string>() };

  const KINDS = {
    element: CompletionItemKind.Class,
    close: CompletionItemKind.Class,
    attribute: CompletionItemKind.Property,
    value: CompletionItemKind.Value,
  } as const;

  connection.onCompletion(async (params): Promise<CompletionItem[]> => {
    const doc = documents.get(params.textDocument.uri);
    if (!doc) return [];
    // These begin a step in XPath, and nothing elsewhere.
    if (["@", "["].includes(params.context?.triggerCharacter ?? "") && kindOf(doc) === "xml") return [];
    if (kindOf(doc) === "xquery") return queryCompletion(doc, params.position, params.context?.triggerKind === 1);
    if (kindOf(doc) === "xslt") return stylesheetCompletion(doc, params.position);
    if (kindOf(doc) !== "xml") return [];
    const text = doc.getText();
    const offset = doc.offsetAt(params.position);
    const ids = idsAfterHash(doc, text, offset, params.position);
    const schema = await indexFor(doc).catch(() => undefined);
    // Without a schema, the names the document already uses.
    const index = schema ?? new Index(documentOutline(text, offset), NO_DOCS);
    return [...ids, ...suggest(text, offset, index).map((s, i) => ({
      label: s.label,
      kind: KINDS[s.kind],
      detail: schema || s.kind === "close" ? s.detail : "used in this document",
      documentation: s.documentation ? { kind: MarkupKind.Markdown, value: s.documentation } : undefined,
      // Required attributes first, then the schema's order.
      sortText: `${s.required ? "0" : "1"}${String(i).padStart(5, "0")}`,
      insertTextFormat: InsertTextFormat.Snippet,
      textEdit: { range: { start: doc.positionAt(s.start), end: params.position }, newText: s.insert },
      command: s.retrigger ? { title: "Suggest values", command: "editor.action.triggerSuggest" } : undefined,
    }))];
  });

  const QUERY_KINDS = {
    keyword: CompletionItemKind.Keyword,
    function: CompletionItemKind.Function,
    variable: CompletionItemKind.Variable,
    prefix: CompletionItemKind.Module,
    element: CompletionItemKind.Class,
    attribute: CompletionItemKind.Property,
  } as const;

  /** In an XQuery file: keywords, functions, variables, and the names of
   * elements and attributes in paths. */
  async function queryCompletion(doc: TextDocument, position: { line: number; character: number }, explicit: boolean): Promise<CompletionItem[]> {
    const modules = await modulesOf(doc, false).catch(() => undefined);
    if (!modules) return [];
    const offset = doc.offsetAt(position);
    const inputs = await inputsOf(doc.uri, queryNamespaces(doc.getText(), offset));
    return suggestQuery(modules, offset, builtins(), explicit, inputs).map((s) => ({
      label: s.label,
      kind: QUERY_KINDS[s.kind],
      detail: s.detail,
      documentation: s.documentation,
      sortText: `${s.rank}${s.label}`,
      insertTextFormat: InsertTextFormat.Snippet,
      textEdit: { range: { start: doc.positionAt(s.start), end: position }, newText: s.insert },
      additionalTextEdits: s.also && [{ range: { start: doc.positionAt(s.also.at), end: doc.positionAt(s.also.at) }, newText: s.also.text }],
      command: s.retrigger ? { title: "Suggest", command: "editor.action.triggerSuggest" } : undefined,
    }));
  }

  // The XSLT schema that ships with the extension, read once, for the
  // xsl: names stylesheets suggest.
  let xsltSchema: Promise<Outline | undefined> | undefined;
  function xsltOutline(): Promise<Outline | undefined> {
    xsltSchema ??= outline([{ language: "rnc", uri: new URL("xslt30.rnc", platform.schemas()).href }], reader())
      .then(({ answer }) => answer.outline ?? undefined)
      .catch(() => undefined);
    // A miss (the file not readable yet) is tried again next time.
    void xsltSchema.then((o) => {
      if (!o) xsltSchema = undefined;
    });
    return xsltSchema;
  }

  /** The output or input schemas of the settings, with each path made an address: as
   * it is when it has a scheme, else from the disk's root, else from the
   * workspace folder that holds `uri`. */
  function schemaMapping(uri: string, setting: Record<string, string> | undefined): Record<string, string> {
    const folder = folders.find((f) => uri.startsWith(f)) ?? folders[0] ?? new URL(".", uri).href;
    const out: Record<string, string> = {};
    for (const [ns, where] of Object.entries(setting ?? {})) {
      if (typeof where !== "string" || !where.trim()) continue;
      const w = where.trim().replace(/\\/g, "/");
      if (/^[a-z][\w+.-]+:/i.test(w)) out[ns] = w;
      else if (/^([a-z]:)?\//i.test(w)) out[ns] = new URL(w.startsWith("/") ? `file://${w}` : `file:///${w}`).href;
      else out[ns] = new URL(w, folder).href;
    }
    return out;
  }

  // The output schemas read, by what was read: kept for the session, a
  // miss tried again next time.
  const outputs = new Map<string, Promise<{ outline: Outline; docs: Docs } | undefined>>();
  function outputOutline(s: OutputSchema): Promise<{ outline: Outline; docs: Docs } | undefined> {
    const key = JSON.stringify(s);
    let p = outputs.get(key);
    if (!p) {
      p = outline([s.hint], oddReader(reader(), odds_))
        .then(({ answer, files }) => (answer.outline ? { outline: normalizeOutline(answer.outline, s.namespace === "" ? "http://www.w3.org/1999/xhtml" : undefined, s.as), docs: readDocs(Object.values(files)) } : undefined))
        .catch(() => undefined);
      void p.then((o) => {
        if (!o) outputs.delete(key);
      });
      outputs.set(key, p);
    }
    return p;
  }

  /** The output schemas of a stylesheet, and what they document. */
  async function outputsOf(doc: TextDocument) {
    const wanted = outputSchemas(doc.getText(), schemaMapping(doc.uri, settings.outputSchemas), (file) => new URL(file, platform.schemas()).href);
    const read = (await Promise.all(wanted.map(outputOutline))).filter((o) => o !== undefined);
    const docs: Docs | undefined = read.length ? { elements: new Map(read.flatMap((o) => [...o.docs.elements])), attributes: new Map(read.flatMap((o) => [...o.docs.attributes])) } : undefined;
    return { read, docs };
  }

  /** The schemas of the documents a stylesheet at `uri` reads, for the
   * namespaces its XPath can name. */
  async function inputsOf(uri: string, namespaces: Iterable<string>): Promise<Inputs> {
    const mapping = { ...schemaMapping(uri, settings.outputSchemas), ...schemaMapping(uri, settings.inputSchemas) };
    const wanted = inputSchemas(namespaces, mapping, (file) => new URL(file, platform.schemas()).href);
    const read = await Promise.all(wanted.map(async (s) => [s.namespace, await outputOutline(s)] as const));
    return new Map(read.flatMap(([ns, o]) => (o ? [[ns, new Index(o.outline, o.docs)] as const] : [])));
  }

  /** In a stylesheet: xsl: names, the literal result elements of its
   * output schemas and those it uses, and in XPath the functions,
   * variables, templates and modes. */
  async function stylesheetCompletion(doc: TextDocument, position: { line: number; character: number }): Promise<CompletionItem[]> {
    const modules = await modulesOf(doc, false).catch(() => undefined);
    if (!modules) return [];
    const offset = doc.offsetAt(position);
    const schema = await xsltOutline();
    const [{ read, docs }, inputs] = await Promise.all([outputsOf(doc), inputsOf(doc.uri, readNamespaces(modules[0]!))]);
    const used = new Set(documentOutline(doc.getText()).elements.map((e) => `${e.name[0]}\u0000${e.name[1]}`));
    return suggestXslt(modules, offset, schema, builtins(), read.map((o) => o.outline), docs, inputs).map((x, i) => {
      if (x.kind === "query") {
        const s = x.suggestion;
        return {
          label: s.label,
          kind: QUERY_KINDS[s.kind],
          detail: s.detail,
          documentation: s.documentation,
          sortText: `${s.rank}${s.label}`,
          insertTextFormat: InsertTextFormat.Snippet,
          textEdit: { range: { start: doc.positionAt(s.start), end: position }, newText: s.insert },
          command: s.retrigger ? { title: "Suggest", command: "editor.action.triggerSuggest" } : undefined,
        };
      }
      const s = x.suggestion;
      const xsl = s.name?.[0] === XSLT_NS;
      const isUsed = s.kind === "element" && !xsl && s.name !== undefined && used.has(`${s.name[0]}\u0000${s.name[1]}`);
      return {
        label: s.label,
        kind: KINDS[s.kind],
        detail: isUsed ? `${s.detail ? `${s.detail}; ` : ""}used in this stylesheet` : s.detail,
        // XSLT's own names first, then the literal ones the stylesheet
        // uses, then the rest of the output schemas'.
        sortText: `${s.required ? "0" : xsl || s.kind !== "element" ? "1" : isUsed ? "2" : "3"}${String(i).padStart(5, "0")}`,
        insertTextFormat: InsertTextFormat.Snippet,
        textEdit: { range: { start: doc.positionAt(s.start), end: position }, newText: s.insert },
        command: s.retrigger ? { title: "Suggest values", command: "editor.action.triggerSuggest" } : undefined,
      };
    });
  }

  /** After `#` in an attribute value, the document's ids. */
  function idsAfterHash(doc: TextDocument, text: string, offset: number, position: { line: number; character: number }): CompletionItem[] {
    const place = contextAt(text, offset).place;
    if (place.kind !== "value" || place.attribute === "xml:id") return [];
    const token = /\S*$/.exec(place.partial)![0];
    if (!token.startsWith("#")) return [];
    const start = doc.positionAt(offset - token.length + 1);
    return [...new Set(links(text).ids.map((s) => s.id))].map((id) => ({
      label: id,
      kind: CompletionItemKind.Reference,
      detail: "xml:id",
      sortText: `0${id}`,
      textEdit: { range: { start, end: position }, newText: id },
    }));
  }

  connection.onHover(async (params) => {
    const doc = documents.get(params.textDocument.uri);
    if (doc && kindOf(doc) === "xslt") {
      const [modules, schema, { read, docs }] = await Promise.all([modulesOf(doc, false), xsltOutline(), outputsOf(doc)]);
      const inputs = modules && (await inputsOf(doc.uri, readNamespaces(modules[0]!)));
      const h = modules && hoverXslt(modules, doc.offsetAt(params.position), schema, builtins(), read.map((o) => o.outline), docs, inputs);
      return h ? { contents: { kind: MarkupKind.Markdown, value: h.markdown }, range: { start: doc.positionAt(h.start), end: doc.positionAt(h.end) } } : null;
    }
    if (doc && kindOf(doc) === "xquery") {
      const modules = await modulesOf(doc, false);
      const h = modules && hoverQuery(modules, doc.offsetAt(params.position), builtins());
      return h ? { contents: { kind: MarkupKind.Markdown, value: h.markdown }, range: { start: doc.positionAt(h.start), end: doc.positionAt(h.end) } } : null;
    }
    if (!doc || kindOf(doc) !== "xml") return null;
    const index = await indexFor(doc).catch(() => undefined);
    if (!index) return null;
    const h = hover(doc.getText(), doc.offsetAt(params.position), index);
    if (!h) return null;
    return {
      contents: { kind: MarkupKind.Markdown, value: h.markdown },
      range: { start: doc.positionAt(h.start), end: doc.positionAt(h.end) },
    };
  });

  // In stylesheets and queries, the arguments of the function or template
  // called.
  connection.onSignatureHelp(async (params) => {
    const doc = documents.get(params.textDocument.uri);
    if (!doc || !parserFor(doc)) return null;
    const modules = await modulesOf(doc, false);
    const help = modules && (kindOf(doc) === "xquery" ? querySignature : signatureHelp)(modules, doc.offsetAt(params.position), builtins());
    if (!help) return null;
    return {
      ...help,
      signatures: help.signatures.map((s) => ({ label: s.label, documentation: s.documentation, parameters: s.parameters.map((label) => ({ label })) })),
    };
  });

  // The colours of XPath in text value templates (xpath-tokens.ts).
  connection.languages.semanticTokens.on((params) => {
    const doc = documents.get(params.textDocument.uri);
    if (!doc || kindOf(doc) !== "xslt") return { data: [] };
    const text = doc.getText();
    return { data: encodeTokens(text, textTemplateTokens(text, xslModule(text).textTemplates ?? [])) };
  });

  // Renaming an element renames its end tag too.
  const markup = (uri: string) => {
    const doc = documents.get(uri);
    const kind = doc && kindOf(doc);
    return kind === "xml" || kind === "xslt" ? doc : undefined;
  };
  const namesAt = (uri: string, position: { line: number; character: number }) => {
    const doc = markup(uri);
    if (!doc) return undefined;
    const ranges = tagNames(doc.getText(), doc.offsetAt(position));
    return ranges?.map((r) => ({ start: doc.positionAt(r.start), end: doc.positionAt(r.end) }));
  };
  // An id, as an xml:id or a #pointer: its declarations and every use.
  const idRanges = (uri: string, position: { line: number; character: number }) => {
    const doc = markup(uri);
    if (!doc) return undefined;
    const text = doc.getText();
    const l = links(text);
    const at = idAt(l, doc.offsetAt(position));
    if (!at) return undefined;
    const toRange = (s: { start: number; end: number }) => ({ start: doc.positionAt(s.start), end: doc.positionAt(s.end) });
    return {
      at: toRange(at.span),
      declarations: l.ids.filter((s) => s.id === at.id).map(toRange),
      uses: l.pointers.filter((p) => !p.document && p.id === at.id).map(toRange),
    };
  };
  /** What a stylesheet or query declares, or a use of it. */
  const declaredNameAt = (uri: string, position: { line: number; character: number }) => {
    const doc = documents.get(uri);
    const parse = doc && parserFor(doc);
    if (!parse) return undefined;
    const text = doc.getText();
    const at = renameRange({ uri, text, module: parse(text) }, doc.offsetAt(position));
    return at && { start: doc.positionAt(at.start), end: doc.positionAt(at.end) };
  };
  /** Renames it here, in the modules this one includes or imports, and in
   * the workspace's stylesheets or queries that include or import it. */
  async function renameDeclared(doc: TextDocument, position: { line: number; character: number }, newName: string) {
    const read = reader();
    const query = kindOf(doc) === "xquery";
    const language = query ? XQUERY : XSLT;
    const all = new Map<string, Loaded>();
    const users = query ? includersOf(doc.uri, await queries(), read, true, queryImports) : includersOf(doc.uri, await stylesheets(true), read, true);
    for (const uri of [doc.uri, ...(await users)]) {
      const text = uri === doc.uri ? doc.getText() : await read(uri);
      if (text === undefined) continue;
      for (const m of await load(uri, text, read, language.parse)) if (!all.has(m.uri)) all.set(m.uri, m);
    }
    const here = all.get(doc.uri)!;
    try {
      const changes: Record<string, Array<{ range: ReturnType<typeof range>; newText: string }>> = {};
      const local = newName.trim().replace(/^\$/, "");
      for (const e of renameEdits(here, doc.offsetAt(position), [...all.values()], local, language)) {
        (changes[e.uri] ??= []).push({ range: range(all.get(e.uri)!.text, e.start, e.end), newText: local.slice(local.indexOf(":") + 1) });
      }
      return { changes };
    } catch (e) {
      if (e instanceof RenameError) return new ResponseError(ErrorCodes.InvalidRequest, e.message);
      throw e;
    }
  }
  connection.onPrepareRename(
    (params) =>
      namesAt(params.textDocument.uri, params.position)?.find((r) => r.start.line === params.position.line && r.start.character <= params.position.character && params.position.character <= r.end.character) ??
      declaredNameAt(params.textDocument.uri, params.position) ??
      idRanges(params.textDocument.uri, params.position)?.at ??
      null,
  );
  connection.onRenameRequest((params) => {
    const ranges = namesAt(params.textDocument.uri, params.position);
    const code = documents.get(params.textDocument.uri);
    if (code && !ranges && declaredNameAt(code.uri, params.position)) return renameDeclared(code, params.position, params.newName);
    const ids = ranges ? undefined : idRanges(params.textDocument.uri, params.position);
    const all = ranges ?? (ids ? [...ids.declarations, ...ids.uses] : undefined);
    if (!all) return null;
    return { changes: { [params.textDocument.uri]: all.map((range) => ({ range, newText: params.newName.replace(/^#/, "") })) } };
  });
  // XSLT and XQuery: templates, functions, variables, modes, keys and
  // attribute sets, across included and imported modules (code-nav.ts).
  const parserFor = (doc: TextDocument): ((text: string) => Module) | undefined => {
    const kind = kindOf(doc);
    return kind === "xslt" ? xslModule : kind === "xquery" ? xqueryModule : undefined;
  };
  /** The document's modules: it and what it includes or imports, and,
   * for references, the open documents that include or import it. */
  async function modulesOf(doc: TextDocument, users: boolean): Promise<Loaded[] | undefined> {
    const parse = parserFor(doc);
    if (!parse) return undefined;
    const read = reader();
    const own = await load(doc.uri, doc.getText(), read, parse);
    if (!users) return own;
    const all = new Map(own.map((m) => [m.uri, m]));
    for (const other of documents.all()) {
      if (other.uri === doc.uri || parserFor(other) !== parse) continue;
      const theirs = await load(other.uri, other.getText(), read, parse);
      if (theirs.some((m) => m.uri === doc.uri)) for (const m of theirs) if (!all.has(m.uri)) all.set(m.uri, m);
    }
    return [...all.values()];
  }
  const toLocation = (modules: Loaded[]) => (p: { uri: string; start: number; end: number }) => {
    const text = modules.find((m) => m.uri === p.uri)!.text;
    return { uri: p.uri, range: { start: indexToPosition(text, p.start), end: indexToPosition(text, p.end) } };
  };
  async function codeDefinition(doc: TextDocument, offset: number) {
    const modules = await modulesOf(doc, false);
    if (!modules) return undefined;
    return definitions(modules[0]!, offset, modules).map(toLocation(modules));
  }
  const SYMBOLS = {
    template: SymbolKind.Method,
    match: SymbolKind.Method,
    function: SymbolKind.Function,
    variable: SymbolKind.Variable,
    param: SymbolKind.Variable,
    mode: SymbolKind.Enum,
    key: SymbolKind.Key,
    "attribute-set": SymbolKind.Struct,
  } as const;
  connection.onDocumentSymbol((params) => {
    const doc = documents.get(params.textDocument.uri);
    const parse = doc && parserFor(doc);
    if (!doc || !parse) return null;
    const text = doc.getText();
    const at = (start: number, end: number) => ({ start: indexToPosition(text, start), end: indexToPosition(text, end) });
    return parse(text)
      .declarations.filter((d) => !d.scope)
      .map((d) => ({
        name: d.kind === "match" ? `match="${d.label}"` : (d.kind === "variable" || d.kind === "param") && !d.label.startsWith("$") ? `$${d.label}` : d.label,
        detail: d.detail ?? (["mode", "key", "attribute-set", "param"].includes(d.kind) ? d.kind : undefined),
        kind: SYMBOLS[d.kind],
        range: at(d.fullStart, d.fullEnd),
        selectionRange: at(d.start, d.end),
      }));
  });

  connection.onReferences(async (params) => {
    const code = documents.get(params.textDocument.uri);
    if (code && parserFor(code)) {
      const modules = await modulesOf(code, true);
      const here = modules?.find((m) => m.uri === code.uri);
      const found = here ? references(here, code.offsetAt(params.position), modules!, params.context.includeDeclaration) : [];
      if (found.length) return found.map(toLocation(modules!));
      if (kindOf(code) === "xquery") return null;
    }
    const ids = idRanges(params.textDocument.uri, params.position);
    if (!ids) return null;
    const ranges = [...(params.context.includeDeclaration ? ids.declarations : []), ...ids.uses];
    return ranges.map((range) => ({ uri: params.textDocument.uri, range }));
  });
  // From a pointer to the element with that xml:id, here or in the
  // document the pointer names (people.xml#ana).
  connection.onDefinition(async (params) => {
    const code = documents.get(params.textDocument.uri);
    if (code && parserFor(code)) {
      const found = await codeDefinition(code, code.offsetAt(params.position));
      if (found?.length) return found;
    }
    const doc = markup(params.textDocument.uri);
    if (!doc) return null;
    const offset = doc.offsetAt(params.position);
    const pointer = links(doc.getText()).pointers.find((p) => p.start <= offset && offset <= p.end);
    if (!pointer) return null;
    let uri = doc.uri;
    let text: string | undefined = doc.getText();
    if (pointer.document) {
      try {
        uri = new URL(pointer.document, doc.uri).href;
      } catch {
        return null;
      }
      text = await reader()(uri);
    }
    if (text === undefined) return null;
    const target = links(text).ids.find((s) => s.id === pointer.id);
    if (!target) return null;
    return { uri, range: { start: indexToPosition(text, target.start), end: indexToPosition(text, target.end) } };
  });
  connection.languages.onLinkedEditingRange((params) => {
    const ranges = namesAt(params.textDocument.uri, params.position);
    return ranges && ranges.length > 1 ? { ranges, wordPattern: "[^\\s<>/\"'=]+" } : null;
  });

  // Format and Indent (format.ts): elements the schema lets hold text
  // keep their content as written.
  connection.onDocumentFormatting(async (params) => {
    const doc = markup(params.textDocument.uri);
    if (!doc) return null;
    const index = await indexFor(doc).catch(() => undefined);
    const text = doc.getText();
    const indent = params.options.insertSpaces ? " ".repeat(params.options.tabSize) : "\t";
    const formatted = format(text, { indent, mixed: index && ((ns, local) => index.element([ns, local])?.text) });
    if (formatted === undefined) {
      connection.window.showWarningMessage("The document's tags don't match, so it can't be formatted yet.");
      return null;
    }
    if (formatted === text) return [];
    return [{ range: { start: { line: 0, character: 0 }, end: doc.positionAt(text.length) }, newText: formatted }];
  });

  // Quick fixes: for grammar problems (fixes.ts), from the outline at the
  // problem's element, and for names in stylesheets (xsl-fixes.ts).
  const GRAMMARS = new Set(["Urðr RELAX NG", "Urðr XSD", "Urðr DTD"]);
  connection.onCodeAction(async (params) => {
    const doc = markup(params.textDocument.uri);
    if (!doc) return null;
    const text = doc.getText();
    const actions: CodeAction[] = [];
    const seen = new Set<string>();
    const add = (f: Fix, d: Diagnostic) => {
      if (seen.has(f.title)) return;
      seen.add(f.title);
      actions.push({
        title: f.title,
        kind: CodeActionKind.QuickFix,
        diagnostics: [d],
        isPreferred: f.preferred,
        edit: { changes: { [doc.uri]: f.edits.map((e) => ({ range: { start: doc.positionAt(e.start), end: doc.positionAt(e.end) }, newText: e.text })) } },
      });
    };
    const names = params.context.diagnostics.filter((d) => d.source === "Urðr XSLT");
    if (names.length) for (const { fix, diagnostic } of await stylesheetFixes(doc.uri, text, names)) add(fix, diagnostic);
    const problems = params.context.diagnostics.filter((d) => GRAMMARS.has(d.source ?? ""));
    const index = problems.length ? await indexFor(doc).catch(() => undefined) : undefined;
    for (const d of index ? problems : []) {
      // "…; expected p, div": the names the validator wanted there.
      const expected = /expected ([\w.:-]+(?:(?:, | or )[\w.:-]+)*)\s*$/.exec(d.message)?.[1]?.split(/, | or /) ?? [];
      for (const f of fixesAt(text, doc.offsetAt(d.range.start), index!, expected.map((q) => q.slice(q.indexOf(":") + 1)))) add(f, d);
    }
    return actions.length ? actions : null;
  });

  // Expand Selection grows by elements: the content, then the element,
  // then its parent's content, and so on.
  connection.onSelectionRanges((params) => {
    const doc = markup(params.textDocument.uri);
    if (!doc) return null;
    const text = doc.getText();
    const all = elements(text);
    return params.positions.map((position) => {
      const offset = doc.offsetAt(position);
      const spans: Array<[number, number]> = [];
      for (const e of all) {
        if (e.open.start < offset && offset < e.end) {
          if (e.close && e.contentStart <= offset && offset <= e.contentEnd && e.contentEnd > e.contentStart) spans.push([e.contentStart, e.contentEnd]);
          spans.push([e.open.start, e.end]);
        }
      }
      // Innermost first, each holding the one before.
      spans.sort((a, b) => a[1] - a[0] - (b[1] - b[0]));
      let range: SelectionRange | undefined;
      const chain = spans.filter((s, k) => k === 0 || s[0] !== spans[k - 1]![0] || s[1] !== spans[k - 1]![1]).reverse();
      for (const [start, end] of chain) range = { range: { start: doc.positionAt(start), end: doc.positionAt(end) }, parent: range };
      return range ?? { range: { start: position, end: position } };
    });
  });

  // The elements allowed at an offset, for "Surround with Tags": what the
  // schema would suggest after a "<" typed there. With a selection up to
  // `end`, each says whether it may also hold what is selected.
  connection.onRequest("urdr/elementsAt", async (params: { uri: string; offset: number; end?: number }) => {
    const doc = markup(params.uri);
    if (!doc) return [];
    const text = doc.getText();
    const schema = await indexFor(doc).catch(() => undefined);
    // Without a schema, the names the document already uses, ungrouped:
    // what fits is known only from a schema.
    const index = schema ?? new Index(documentOutline(text), NO_DOCS);
    const content = params.end !== undefined && params.end > params.offset ? selectionContent(text, params.offset, params.end) : undefined;
    const grouped = content && (content.text || content.elements.length > 0) ? content : undefined;
    const typed = text.slice(0, params.offset) + "<" + text.slice(params.offset);
    return suggest(typed, params.offset + 1, index)
      .filter((s) => s.kind === "element")
      .map((s) => ({
        name: s.label,
        required: [...s.insert.matchAll(/ ([^\s=]+)="\$\d+"/g)].map((m) => m[1]!),
        detail: schema ? s.detail : "used in this document",
        fits: schema && grouped && s.name ? mayHold(index.element(s.name), grouped) : undefined,
      }));
  });

  // XSLT transformations, for the "Transform with XSLT" command and the
  // preview.
  const transformer = new Transformer(platform.spawn);
  /** `read`, with the folders `collection()` may list: those of the
   * workspace and of `files`. */
  const withFolders = (read: Reader, files: Array<string | null | undefined>, seen?: FolderRead[]) =>
    folderReader(
      read,
      platform,
      async () => {
        const now = await connection.workspace.getWorkspaceFolders().catch(() => null);
        return [...(now ? now.map((f) => f.uri) : folders), ...files.flatMap((f) => (f && folderOf(f)) || [])];
      },
      seen,
    );
  connection.onRequest("urdr/transform", async (params: TransformParams) => {
    const read: FolderRead[] = [];
    const answer = await transformer.transform(params, withFolders(reader(), [params.stylesheet, params.source], read), settings.transformTimeout * 1000);
    return { ...answer, folders: read, problems: answer.problems.map((p) => ({ ...p, message: explain(p.message) })) };
  });
  connection.onShutdown(() => transformer.stop());

  // "Evaluate XPath": the expression, run on the open document as a small
  // stylesheet (xpath.ts).
  connection.onRequest("urdr/evaluateXPath", async (params: { uri: string; expression: string }): Promise<XPathAnswer> => {
    const doc = documents.get(params.uri);
    if (!doc) return { count: 0, items: [], error: "The document is not open." };
    const stylesheet = `urdr-xpath:${Date.now()}.xsl`;
    const text = xpathStylesheet(params.expression, doc.getText(), params.uri);
    const read = withFolders(reader(), [params.uri]);
    const answer = await transformer.transform(
      { stylesheet, source: params.uri },
      async (uri) => (uri === stylesheet ? text : read(uri)),
      settings.transformTimeout * 1000,
    );
    if (answer.problems.length) {
      return { count: 0, items: [], error: answer.problems.map((p) => p.message.replace(/ \(in urdr-xpath:[^)]*\)/g, "")).join("\n") };
    }
    try {
      return JSON.parse(answer.results[0]?.text ?? "") as XPathAnswer;
    } catch {
      return { count: 0, items: [], error: "The answer could not be read." };
    }
  });

  // TEI ODD files, compiled with the TEI stylesheets that ship with the
  // extension.
  const odds_ = new OddCompiler(transformer, {
    stylesheets: () => platform.teiStylesheets(),
    source: () => settings.oddSource || new URL("source/p5subset.xml", platform.teiStylesheets()).href,
    store: platform.store("odd"),
    started: (odd) => {
      let ended = false;
      let report: { done(): void } | undefined;
      void connection.window
        .createWorkDoneProgress()
        .then((r) => {
          r.begin(`Compiling ${odd.slice(odd.lastIndexOf("/") + 1)}`, undefined, "an ODD takes a minute or more the first time");
          report = r;
          if (ended) r.done();
        })
        .catch(() => undefined);
      return () => {
        ended = true;
        report?.done();
      };
    },
  });
  connection.onRequest("urdr/compileOdd", async (params: { odd: string }) => {
    try {
      return await odds_.compile(params.odd, reader());
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  });

  documents.onDidOpen((e) => schedule(e.document, 0));
  documents.onDidChangeContent((e) => schedule(e.document));
  documents.onDidClose((e) => {
    clearTimeout(timers.get(e.document.uri));
    versions.delete(e.document.uri);
    void connection.sendDiagnostics({ uri: e.document.uri, diagnostics: [] });
  });

  documents.listen(connection);
  connection.listen();
}
