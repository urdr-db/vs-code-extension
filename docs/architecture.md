# Architecture

## The pieces

- **The client** is what VS Code loads. It starts the language server
  and passes it the settings.
- **The language server** (`extension/src/service.ts`) runs apart from
  the editor, so long checks never slow it down. It watches the open
  documents and publishes what it finds as diagnostics, through the
  Language Server Protocol (LSP), which other editors speak too.
- **The core** (`core/`) is a Rust crate built on the Urðr crates,
  compiled to WebAssembly. The server loads it once and calls it for
  every check.

## Desktop and web

The same server runs in two places. What differs is behind one
interface, `Platform` (`extension/src/platform.ts`): how files are read,
where downloads and compiled ODDs are kept, and how the transformation
worker starts.

| | Desktop VS Code | VS Code for the Web |
|---|---|---|
| Client | `client.ts` | `client-web.ts` |
| Server | a Node process (`server.ts`, `node.ts`) | a web worker (`server-web.ts`, `web.ts`) |
| Workspace files | read from the disk | asked of the client, which reads them with `workspace.fs` |
| Kept texts | files in the extension's storage | asked of the client, kept in the extension's storage |
| Transformations | a worker thread (`transformer.ts`) | a web worker (`transformer-web.ts`) |
| The module and the TEI stylesheets | read from the disk | fetched from the extension's address |

The web bundles take `vscode-languageserver/node` from its browser half
(`extension/scripts/bundle.mjs`), and a test checks they need nothing
from Node. The web client posts every message to the server's worker,
which copies it (structured clone) rather than sending JSON, so anything
taken from the settings is copied to plain data first
(`extension/src/plain.ts`): VS Code hands out object settings as
read-only Proxies, which a worker cannot receive. In the browser the server compiles the module once and hands
it to each transformation worker; a worker starts from a blob URL, as a
worker may only start one from its own origin.

## Checks are conversations

The core never reads files or the network. Every check is a conversation,
as in Urðr Studio's offline validator: the server passes the text and
every related file it has read so far; the core answers with the
problems it found and the files it still needs (`needed`); the server
reads those and asks again, until nothing new is needed
(`extension/src/converse.ts`).
For stylesheets and queries, the modules they include or import are read
first, by the same scan as code navigation (`extension/src/prefetch.ts`):
the core stops at the first module it lacks, so without that a tree of
thirty modules would take thirty rounds.

The server reads needed files from open editors first, then the
workspace, then the web for `http(s)` addresses (`extension/src/reader.ts`). Each
download is kept in the extension's storage, so the TEI schemas are
fetched once.

## Placing problems

The validators report where a problem is as a path, such as
`/Q{http://www.tei-c.org/ns/1.0}TEI[1]/…/p[1]/@rend`. The server finds
that node in the text (`extension/src/locate.ts`, ported from Studio) and
marks the element's or attribute's name. Query and stylesheet errors come
with byte offsets or line and column, converted to VS Code's positions in
`extension/src/positions.ts`.

## Where the Urðr code comes from

The core depends on the Urðr crates by git, pinned in the workspace
`Cargo.toml`. Move every pin together. The extension never needs changes
to the Urðr database; where the crates need something, that goes to
dh--urdr as its own pull request first.

## Suggestions and hovers

For an XML document, the server finds the schemas it names from its
prolog and root start tag with patterns (`extension/src/hints.ts`), so
suggestions keep working while the document is half typed. The core
reads those schemas into an outline (`core/src/outline.rs`, the same
outline Studio suggests from): for each element, its children,
attributes and their values. The outline of the last schema set is kept,
so a grammar as large as `tei_all.rng` is read once.

Where the cursor is (after `<`, inside a start tag, inside quotes, in
text) is read from the text before it (`extension/src/context.ts`).
Documentation comes from the schema texts themselves: RELAX NG's
`a:documentation`, as the TEI schemas carry, and XSD's
`xs:documentation` (`extension/src/docs.ts`).

A document that names no schema, or whose schema can't be read, gets
an outline made from the names it already uses
(`extension/src/document-outline.ts`): the elements seen under each
element, the attributes seen on it and their values. It has the same
shape, so the same suggestions read it; hovers and quick fixes use only
a schema's outline.

In XQuery files (`extension/src/xquery-complete.ts`), the built-in
functions come from the engine's own table (the core's
`builtinFunctions`), and the module's declarations and the variables in
scope from the same reading as code navigation (`xquery-symbols.ts`),
with the modules it imports. In paths, `xquery-names.ts` adds the names
of elements and attributes from the schemas of the documents read
(`Inputs`, as in stylesheets). It reads the tokens before the cursor
backwards to find what a step stands under, following variables to the
path they were given; what it can't tell leaves all names on offer.

In XSLT stylesheets (`extension/src/xsl-complete.ts`), the outline is
the XSLT 3.0 schema's (`extension/schemas/xslt30.rnc`, read once), with
the elements of the output schemas and the literal result elements the
stylesheet itself uses merged in where a sequence constructor may stand.
`extension/src/output-schemas.ts` picks the output schemas by the
namespaces the stylesheet writes in (its literal result elements, and
the namespaces its root binds that `exclude-result-prefixes` leaves in):
`urdr.xslt.outputSchemas` first, else `schemas/tei_all.rng` for TEI and
`schemas/html5/xhtml5.rnc` for XHTML, also for HTML in no namespace
(its names moved there). Each is read once a session. In the
attributes that hold XPath and in attribute value templates, the
functions, variables, templates and modes come from the same reading as
code navigation (`xsl-symbols.ts`), with the modules it includes or
imports.

`extension/src/xpath-names.ts` suggests, explains and checks the element
and attribute names in that XPath. `inputSchemas` in `output-schemas.ts`
picks the schemas by the namespaces a stylesheet's prefixes and its
`xpath-default-namespace` name: `urdr.xslt.inputSchemas` first, then as
for the output. `xsl-symbols.ts` records each expression with its
prefixes and the expression its context node comes from (the `match` or
`select` around it). The step before a name, or else that context, says
which elements it can stand under; the names that fit rank first, the
rest follow. An axis that goes elsewhere, a variable or a function call
leaves the place unknown, and then all names rank alike. The check marks
a name only when the schema has it nowhere, not when it is in an
unlikely place.

Quick fixes (`extension/src/fixes.ts`) come from the same outline, at
the element or attribute the problem is placed on: its required
attributes against those in the tag, the children its parent allows,
its attributes and their values. They don't read the validator's
message, except the names after "expected", which are listed first.

Those for names in stylesheets (`extension/src/xsl-fixes.ts`) come from
what `xsl-lint.ts` and `xpath-names.ts` find, read again when the light
bulb asks. The check itself picks the name likely meant (`slip` in
`fixes.ts`), as the warning says it too. A variable is declared before
the innermost instruction around its use where XSLT allows one: not
between `xsl:when`s or before an `xsl:sort`. All edits are to the open
file. A parameter is removed only when no `xsl:with-param`, here or in
the stylesheets that include the module, may name it.

## Transformations and the preview

The core runs a stylesheet as Urðr's transform request does
(`core/src/transform.rs`), as a conversation too: besides included and
imported modules, the documents `doc()` and `unparsed-text()` read are
reported as needed. WebAssembly has no clock, so the server passes the
time for `current-dateTime()`. The core keeps the last few compiled
stylesheets, so a preview that runs again as the source changes does not
compile again.

A transformation can take long, or never end. The server runs it in a
worker (`extension/src/transformer.ts`, driven by
`extension/src/transforms.ts`) and stops the worker when it takes longer
than the time limit; the next transformation starts a new one.

Stylesheets such as TEI's recurse deeply: the WebAssembly module gets a
64 MiB stack (`.cargo/config.toml`), the Node worker a large V8 stack,
and calls may nest 3,000 deep before the run stops with
`urdr:LIMT0002`, short of where the stack would run out. A browser gives
its workers a smaller stack, but the TEI stylesheets still fit: an ODD
compiles in Chromium. If the stack runs out anyway, the worker is
replaced and the error says so.

A folder that `collection()` or `uri-collection()` names is asked for in
the same way, as `urdr-folder:files:<its URI>` or, with `recurse=yes`,
`urdr-folder:tree:<its URI>`. The server (`extension/src/folders.ts`)
answers with the names and addresses of its files as JSON, from the disk
or, on the web, from VS Code's file system. The core reads the parameters
with the engine's own `FolderCollection` and picks the files, so a
stylesheet finds the same files as in the database. A folder is listed
only when it lies, links resolved, in the workspace or in the folder of
the stylesheet or the document: `doc()` needs a file's name, but a
listing would give a stylesheet from elsewhere the names of all files,
and an HTML result may load pictures from the web, whose addresses can
carry what was read. The answer names the folders read, which the preview
then watches.

The extension side (`extension/src/commands.ts`) picks the stylesheet,
asks the server with the `urdr/transform` request, and writes the results
or shows them. The preview is a webview with scripts off, allowed to load
files from the workspace and the document's folder, and from the web. The
user may allow scripts in one preview (a command in its menu) or in all of
them (`urdr.preview.allowScripts`, read from the user's settings only, so
that a workspace's settings cannot turn it on); the webview then runs
them, and the page's policy lets them load from the workspace and the web
and fetch from both. Nothing listens to messages from the page. Its page
(`extension/src/preview-html.ts`) adds a content security policy and a
`<base>` so relative links and pictures resolve next to the document.
VS Code puts its own styles first in every webview (the editor's colours,
font and padding, a transparent background); for an HTML result the page
undoes them, ahead of the result's own styles, and gives the window a
white background unless the result's styles, or the stylesheets it links
(which the extension reads), colour `html` or `body`. Stylesheets linked
by `http`, which a webview may not load, are read by the extension and
put in the page.

## ODD files

When a document's `<?xml-model?>` names an ODD, the server replaces that
instruction, before checking, with one that names a made-up URI,
`urdr-odd:rng:<the ODD's URI>` (`extension/src/odd.ts`). When the
validator or the outline asks for that URI, the reader compiles the ODD
instead of reading a file: odd2odd merges it with the TEI source, and
odd2relax turns the result into RELAX NG, both through the same worker
as other transformations. The RELAX NG carries the ODD's Schematron rules
embedded, as Urðr's validator reads them. The schema is kept in memory
and in the extension's storage under a hash of the ODD's text, the TEI
stylesheets' version and the TEI source, so an ODD compiles once.

The stylesheets and `p5subset.xml` ship in `extension/tei-stylesheets/`
(see its README), so ODDs compile offline.

## Editing elements

The Oxygen-style actions (`extension/src/editing.ts`) work on a tolerant
scan of the text's tags (`extension/src/elements.ts`), which skips
comments, CDATA, processing instructions and the DOCTYPE, and matches
start and end tags even in a half-edited document. They run in the
client, so they need no round trip, except **Surround with Tags**, which
asks the server (`urdr/elementsAt`) what the schema allows at the
selection, and which of those may also hold what is selected: its
top-level elements must be children the outline allows, and its text
allowed (order and counts are not checked).

Tags close as they are typed (`extension/src/closing.ts`), in the
client: on a `>` that ends a start tag, or a `/` after `<`, it adds the
end tag or the open element's name.

Format and Indent is the LSP formatting request, answered by the server
(`extension/src/format.ts`) from a strict scan of the text, which gives
up when the tags don't match. The outline says which elements may hold
text, and those keep their content as written. Expand Selection is the
LSP selection range request, from the tolerant scan. Renaming is the LSP rename request, answered by the server
from the same scan, which also answers linked editing. The status bar's
caret path (`extension/src/caret.ts`) comes from the same scan too.

## Evaluate XPath

The expression runs as a small XSLT 3.0 stylesheet (`extension/src/xpath.ts`)
in the same worker as transformations: the expression is the `select` of
a variable, in a stylesheet that binds the root element's namespaces and
makes its default namespace `xpath-default-namespace`, and answers in
JSON with `fn:path` for each node and the value of anything else (the
first 500 items, and the count of all). The client finds each path in
the text with the same `locate` that places schema problems.

## TEI ids

`extension/src/ids.ts` finds the `xml:id` values and the `#id` tokens in
attribute values with the same tag scan as the editing actions. The
server answers definition, references, rename (after the element-name
rename, which wins on a tag name) and completion after `#` from it, and
adds the duplicate and missing ids to a TEI document's problems. Going to
`file.xml#id` reads the other file through the same reader as schemas.

## XSLT and XQuery navigation

`extension/src/xsl-symbols.ts` and `extension/src/xquery-symbols.ts`
read what a module declares (with where each local variable can be
used) and what names it uses. For XSLT they come from the same tag scan,
in the attributes that hold XPath and in attribute and text value
templates, with the small tokenizer `scanExpression` in
`extension/src/code-nav.ts`. For XQuery, `xquery-tokens.ts` splits the
text into tokens, in which the text of direct constructors, strings and
comments is no code but the `{…}` in it is, and `xquery-symbols.ts` is a
small parser over them: it knows the forms that bind variables (`for`,
`let`, `some`, `typeswitch`, windows, inline functions and so on) and
passes over the rest, so half-typed text can be read. `code-nav.ts`
follows `xsl:include`, `xsl:import` and `import module … at` through the
reader, and resolves a use to its declaration: a local variable in scope
first, then a global, and a function by name and number of arguments.
The server answers definition, references and document symbols from it.

For queries, `xquery-hover.ts` answers hovers and argument hints from
the same reading, and `xsl-rename.ts` renames in both languages
(`XSLT`, `XQUERY`); the queries that import a module are found by
`includers.ts` with `queryImports`, among those the client lists
(`urdr/queries`).

For stylesheets, more is built on the same reading:

- `xsl-hover.ts` answers hovers and argument hints. What elements do is
  in `xsl-docs.ts`; what built-in functions do, and the names of their
  parameters, in `function-docs.ts`. Their types come from the engine's
  table (`builtinFunctions`). Tests check that both cover every element
  of the schema and every function of the table.
- `xsl-rename.ts` renames a declaration and its uses. It applies the
  edits to the texts first, reads them again, and refuses when a use
  then resolves to another declaration. The stylesheets that include or
  import a module are found by `includers.ts`, among those the client
  lists (`urdr/stylesheets`).
- `xsl-lint.ts` finds undeclared names and unused local variables. The
  engine's check reports one error, and unknown variables and functions
  not at all, as it doesn't compile the stylesheet. It says nothing
  where names may come from elsewhere: a module that can't be read,
  packages, imported schemas, extension elements, `use-when`, function
  namespaces the stylesheet declares nothing in, and names an including
  stylesheet declares.
- The engine checks a module as a stylesheet of its own, so it calls a
  template, attribute set or character map that the including stylesheet
  declares an error. `problemsInUse` (`includers.ts`) then checks the
  stylesheets that include the module, and shows what they say of it.

## Colours

XQuery has its own grammar (`syntaxes/xquery.tmLanguage.json`). XPath
(`syntaxes/xpath.tmLanguage.json`) has no language of its own: two
injections put it into VS Code's XML grammars, one into the attributes
that hold an expression or pattern (by name, in any XML file), one into
the `{…}` of attribute values in XSLT files. A third
(`syntaxes/xsl-tags.injection.json`) gives the names of `xsl:` tags the
scope of keywords. Which text holds `{…}` depends on `expand-text`, which
a grammar can't follow, so the server gives those colours as semantic
tokens (`extension/src/xpath-tokens.ts`), by the same grammar's rules;
`package.json` maps them to its scopes. `test/xpath-grammar.test.mts`
runs them with copies of VS Code's XML and XSL grammars.
