# Changelog

## Unreleased

- XQuery: pointing at a function or variable says what it is: its
  arguments and types, what it does, where it is declared, and what an
  xqDoc comment (`(:~ … :)`) before it says.
- XQuery: in a path, the elements and attributes of the documents are
  suggested, from the TEI and HTML schemas or those of
  `urdr.xslt.inputSchemas`. What may stand at that place comes first, as
  under the step before it (`//tei:app/`), in a predicate, or under what
  a variable was given. A name taken after `tei:` also declares the
  prefix when the query does not.
- XQuery: while a call is typed, a box shows its arguments.
- XQuery: **Rename Symbol** (`F2`) renames a variable or function
  everywhere, also in the workspace's queries that import the module. A
  rename that would change what the query does is refused, with the
  reason.
- XQuery: **Go to Definition** and **Find All References** know exactly
  where each variable can be used, and are no longer misled by an
  apostrophe in an element's text, as in `<p>Don't {$x}</p>`.
- The engine's own functions (`ft:`, `validate:`, `xpath:`, `file:`) are
  explained too.

## 0.9.3

- A stylesheet that others include no longer gets an error for a
  template, attribute set or character map that they declare. Errors that
  this one hid are shown.

## 0.9.2

- The extension's page says what it does for XSLT: the README has a
  section on writing stylesheets, and the **Features** tab lists XSL
  among the languages.

## 0.9.1

- `collection()` and `uri-collection()` work in transformations, the
  preview and **Evaluate XPath**: they read a folder of the project, as in
  `collection('letters?select=*.xml;recurse=yes')`. The preview updates
  when a file in the folder changes.
- Relative addresses in **Evaluate XPath**, as in `doc('b.xml')`, are
  relative to the document. They could not be read before.
- The extension's page has a new splash image.

## 0.9.0

More help in XSLT stylesheets:

- **Colours**: `xsl:` tags stand out from the elements the stylesheet
  writes, and the XPath in text under `expand-text="yes"` is coloured as
  in attributes.
- **Hovers** say what `xsl:` elements and attributes do, and show the
  parameters, types and comments of functions, templates and variables,
  and of the built-in functions.
- **Argument hints** show what a function takes while you write a call,
  and what a template takes in `xsl:with-param`, where its parameters are
  suggested too.
- **Rename Symbol** (`F2`) renames variables, parameters, templates,
  functions, modes, keys and attribute sets across the workspace's
  stylesheets, and refuses when the new name already means something.
- **Problems**: names that are not declared are marked, all at once, and
  local variables and parameters nothing uses are greyed out.
- **Element and attribute names in XPath** are suggested in `select`,
  `match` and the like, those that can stand in that place first, with
  their documentation, also on hover. A name the schema doesn't have is
  marked, with the one likely meant. TEI and XHTML work as installed;
  the new `urdr.xslt.inputSchemas` setting names the schemas of a
  customised TEI or of other documents.
- **Quick fixes** for these warnings: change a name to the one likely
  meant, which the warning now names, declare a missing variable or
  parameter, create a missing template or function, and remove variables
  and parameters nothing uses.
- Variables used in the `name` of `xsl:element` and `xsl:attribute`, the
  `href` of `xsl:result-document` and in `use-when` are now found by Go
  to Definition and Find All References, and suggested there. Functions
  called with `=>` go to the declaration with the right number of
  parameters.

## 0.8.7

- The extension has a new icon, and its page a new splash image.

## 0.8.6

- The engine is now that of Urðr 0.7.0. In XQuery,
  `fn:load-xquery-module` looks for a relative location beside the module
  that calls it, as `import module` does.
- The library that reads JSON (serde_json) moves to 1.0.157, for the
  advisories RUSTSEC-2026-0649 and RUSTSEC-2026-0650.

## 0.8.5

- The XSLT preview can run the result's scripts, when you allow them:
  for one preview with **Allow Scripts in This Preview** in its menu, or
  for all with the `urdr.preview.allowScripts` user setting. They stay
  off by default, and the bar on top says when a page has scripts that
  did not run. A workspace's own settings cannot turn them on.

## 0.8.4

- The extension starts again in VS Code for the Web (vscode.dev,
  github.dev). Since 0.7.1 its language server failed to start there
  ("Server initialization failed … could not be cloned"), because the
  `urdr.xslt.outputSchemas` setting was passed to it in a form a web
  worker cannot receive. Saved transforms with `parameters` had the same
  problem.
- Format and Indent tidies tags: one space before each attribute, none
  around `=`, values in double quotes, no space before `>` or `/>`, and
  one attribute per line, lined up, where a tag was written over several
  lines. It keeps a blank line between elements instead of removing it.
  Text, including text inside a paragraph, still stays as written.

## 0.8.3

- `Ctrl+Shift+P` (`Cmd+Shift+P`) opens the Command Palette again in XML
  and XSLT files with the Oxygen keys. Format and Indent moves to
  `Shift+Alt+F` (`Shift+Option+F`), VS Code's Format Document key.

## 0.8.2

- XQuery and XSLT problems now say how to fix them. Functions are named
  as you wrote them (`concat()`, not `Q{http://www.w3.org/2005/xpath-functions}concat`)
  with the number of arguments they take; a misspelt function, type,
  variable, prefix, keyword, XSLT element, attribute or template name
  gets a "Did you mean …?"; an undeclared prefix comes with the line to
  add (the usual URI for `tei`, `xlink`, `mods` and others); an
  unclosed bracket names where it opens; and a stylesheet that is not
  well-formed XML is marked at its line. The engine is now Urðr at
  d576e08.

## 0.8.1

- Large documents are checked much sooner: a 5 MB TEI document against
  `tei_all` shows its problems about 2 s after you stop typing instead
  of 9 s. Schematron no longer works out where each checked element is
  unless a rule reports on it, and the parts of the engine a check runs
  in are built for speed. The engine is now Urðr at fb3a59a.

## 0.8.0

- XSD schemas whose imports name each other in a cycle, such as the TEI
  Consortium's `tei_all.xsd`, load again instead of failing with
  "includes and imports nested more than 64 documents deep" (SCHM0001):
  the engine is now Urðr at 35875aa.
- **XSLT suggestions**: `xsl:` elements, attributes and values from the
  XSLT 3.0 schema (which now ships with the extension), and inside
  templates the elements of what the stylesheet writes: TEI and HTML
  schemas ship with the extension and are picked by the namespaces the
  stylesheet writes in; `urdr.xslt.outputSchemas` maps any other
  namespace to a schema of your own. In
  `select`, `test`, `match` and the other XPath attributes, and in
  attribute value templates: XPath's and XSLT's functions, the
  stylesheet's own functions, and the variables and parameters in scope,
  also from included and imported modules. Named templates after
  `call-template name="`, and modes after `mode="`. In `.xsl` files,
  suggestions inside attribute values open as you type.
- A suggestion inside an attribute value that holds the other quote
  (`select="'en`) no longer stops suggestions there.

## 0.7.1

- A stylesheet that includes or imports many modules, such as the TEI
  Stylesheets' HTML (`html/html.xsl`, some thirty modules), now runs
  and is checked in full. The extension read one module per round and gave up
  after 25, so TEI to HTML gave an empty result with no problem shown.
  It now reads the whole tree of includes first, and says so when a
  transformation stops while it still needs a file.

## 0.7.0

- **XQuery suggestions**: the engine's built-in functions (with `map:`,
  `array:` and the other prefixes), keywords, the functions and global
  variables of the module and the library modules it imports, and the
  variables in scope after `$`.
- **Suggestions without a schema**: a document that names none gets the
  elements, attributes and values it already uses, as in Urðr Studio.
  Surround with Tags lists them too.
- **Tags close as you type**: `>` at the end of a start tag adds its end
  tag, and `</` adds the name of the open element. `urdr.autoCloseTags`
  turns it off.
- **Keymap presets**: `urdr.keymap` gives the element actions Oxygen's
  keys (the default, as before, now with `Ctrl+Shift+,` to comment),
  XMLSpy's (`F7` and `F8` open the problems, `F10` transforms) or none.
  It replaces `urdr.oxygenShortcuts`, which still turns Oxygen's keys
  off.
- The latest Urðr engine (470b34d). XSLT runs faster again: a function
  or template body is prepared once and then run from that form,
  `xsl:copy-of` copies each node once, and `$s[current()]` picks the item
  instead of testing every one. XSLT fixes: a static error in an
  expression, such as an undeclared variable, now says the line and
  column it is on; a global variable that binds a variable of its own
  name is no longer refused; and `xsl:number` with `α` counts the final
  sigma, as other processors do.

## 0.6.3

- The latest Urðr engine (a68ee73): faster parsing, keys and output.
  TEI Lite's ODD now compiles in about 6 seconds instead of 7. It also
  brings XSLT fixes: `item-separator="#absent"`, `function-lookup` inside
  `xsl:evaluate`, and `fn:transform` in static expressions.
- When the XSLT preview can't read a stylesheet the page links on the
  web, its bar says so and why. In VS Code for the Web, that is most
  often a server that doesn't allow use by other sites: it needs the
  `Access-Control-Allow-Origin` and `Cross-Origin-Resource-Policy`
  headers.

## 0.6.2

- The XSLT preview shows an HTML result as a browser does: on a white
  page, in the browser's fonts and margins, rather than in the editor's
  theme (in a dark theme, text was dark on dark).
- The XSLT preview shows stylesheets the page links by `http` address,
  and pictures on `http`.
- The preview also updates when the stylesheet, the document or the files
  beside them change on disk.
- When a schema or stylesheet given by web address can't be read, the
  problem says why: the server's answer, downloads turned off, or, in
  VS Code for the Web, the browser refusing it (http, or no CORS).
- In VS Code for the Web, an `http` address is tried on `https` first.

## 0.6.1

- The latest Urðr engine (f6e0a47): XSLT runs more than twice as fast.
  TEI Lite's ODD compiles in about 7 seconds instead of 18. It also
  brings XSLT 3.0 fixes: result documents finished inside an `xsl:try`
  are kept, and each package strips whitespace by its own rules.

## 0.6.0

In XML and XSLT files, `Ctrl+Shift+P` (`Cmd+Shift+P`) now runs Format
and Indent, as in Oxygen. `F1` still opens the Command Palette, and
turning off `urdr.oxygenShortcuts` gives the key back.

- XSLT and XQuery: Go to Definition, Find All References and the
  Outline for templates, functions, variables, parameters, modes, keys
  and attribute sets, across included and imported modules.
- Quick fixes for schema problems: add the required attributes a start
  tag lacks, change an element to one the parent allows, remove or
  change an attribute the element doesn't allow, and change a value to
  one the attribute takes.
- **Format and Indent** (`Ctrl+Shift+P`, as in Oxygen) puts each element
  that holds only elements on its own lines, and keeps mixed content,
  such as a TEI `<p>`, as written. Format Document uses it too.
- **Select Element** selects the element around the selection, and then
  the next one out. Expand Selection grows by elements too.
- **Go to Matching Tag** moves between an element's start and end tag.
- **Evaluate XPath…** runs an expression on the open document and lists
  the results; moving through them shows each node.
- TEI ids: go from `#id` to the element with that `xml:id` (also in
  another file), find and rename every pointer to an id, ids suggested
  after `#`, and ids given twice or missing flagged.
- XPath colours in XSLT and Schematron attributes and in XSLT attribute
  value templates.
- The status bar shows the caret's path of elements, and **Copy XPath**
  copies it.
- Releases no longer include `urdr-xml-examples.zip`.

## 0.5.1

- Typing "urdr" in the Command Palette finds the Urðr-XML commands.
- Surround with Tags lists first the elements that may also hold the
  selection, then the others allowed there.

## 0.5.0

- Element actions as in Oxygen XML Editor, with its keys: Surround with
  Tags (`Ctrl+E`, with the schema's choices), Surround with the Last Tag
  (`Ctrl+/`), Delete Element Tags, Split Element, Join Elements, and
  Rename Element (`F2`), which renames the end tag too. The setting
  `urdr.oxygenShortcuts` turns the keys off.
- Faster XSLT, from the latest Urðr engine: the example ODD compiles in
  about 10 seconds instead of 23, and transformations run faster too.

## 0.4.0

- Runs in VS Code for the Web (vscode.dev, github.dev): checks,
  suggestions, transformations, the preview and ODD files all work in
  the browser.

## 0.3.1

First release on the Visual Studio Marketplace.

- Syntax colours for XQuery, with `(: :)` comments and bracket settings.
- Releases on GitHub: each version tag, and a **dev** build of `main`.

## 0.3.0

- TEI ODD files as schemas: a document whose `<?xml-model?>` names an
  `.odd` is checked against the RELAX NG and Schematron it compiles to,
  with suggestions from it. **Compile ODD to RELAX NG** saves the schema.
- **Transform with XSLT…**, with transforms saved in the workspace
  settings, and a live **XSLT Preview** beside the document.
- Suggestions from the schema while typing (elements, attributes,
  values, closing tags), and hovers with the schema's documentation.
- Validation against RELAX NG, XSD 1.1, Schematron and DTD, and checks
  for XSLT 3.0, XQuery 3.1 and XPath, all with Urðr's own engine.
