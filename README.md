![Urðr-XML: TEI, XSLT and XQuery checking for VS Code](extension/images/splash.png)

Urðr-XML is for people who edit TEI and other XML, and write the
stylesheets that go with it:

- **XML and TEI**: checks documents against RELAX NG, XSD, Schematron,
  DTD and TEI ODD schemas as you type, with suggestions, documentation on
  hover and quick fixes.
- **XSLT 3.0**: checks stylesheets and suggests elements, functions and
  names in XPath, with hovers, quick fixes and rename. Runs
  transformations, with a preview that updates as you edit.
- **XQuery and XPath 3.1**: checks and colours XQuery, and runs XPath on
  the open document.

It uses the engine of Urðr, an XML database for digital humanities work,
built into the extension as WebAssembly. You don't need Java, Saxon or an
Urðr server.

## Getting started

Install **Urðr-XML** from the Extensions view, then open an XML file that
names its schema. It works in desktop VS Code and in VS Code for the Web
(vscode.dev and github.dev). Problems show up in the editor and in the **Problems**
panel.

## Validation

A document is checked against the schemas it names:

- `<?xml-model?>` processing instructions, for RELAX NG (XML or compact
  syntax), Schematron and XSD;
- `xsi:schemaLocation` and `xsi:noNamespaceSchemaLocation`, for XSD 1.1;
- a `DOCTYPE`, for DTDs.

For example, a TEI document:

```xml
<?xml-model href="https://tei-c.org/release/xml/tei/custom/schema/relaxng/tei_all.rng"
            type="application/xml" schematypens="http://relaxng.org/ns/structure/1.0"?>
```

Schemas given by a web address are downloaded the first time and kept,
so the TEI schemas are read once. Turn this off with
`urdr.validation.fetchRemoteSchemas`.

XSLT stylesheets and XQuery modules are checked too: see **Writing XSLT**
and **Writing XQuery** below.

Many schema problems come with quick fixes (the light bulb, or
`Ctrl+.`), from what the schema allows there:

- add the required attributes a start tag lacks;
- change an element the parent doesn't allow to one it does, those the
  validator expected first, then the closest names;
- remove an attribute the element doesn't allow, or change it to a close
  name it does;
- change a value to one the attribute takes.

## Suggestions and hovers

While you type, the schema suggests the elements allowed at that point
(with their required attributes), attributes, attribute values and the
closing tag. Hovering over an element or attribute shows the schema's
documentation for it, such as the TEI Guidelines' description, along
with its attributes and what it may contain.

A document that names no schema gets suggestions too, from the names it
already uses: the elements seen under an element of the same name, the
attributes seen on it and the values they took.

Tags close as you type: `>` at the end of a start tag adds its end tag
after the cursor, and `</` adds the name of the element still open.
Turn off `urdr.autoCloseTags` if another XML extension does this too.

## Writing XSLT

XSLT 3.0 stylesheets (`.xsl`, `.xslt`) are checked as you type, with
help for the `xsl:` elements, for what the stylesheet writes and for the
XPath in it.

### Checking

A stylesheet is checked with the modules it includes or imports. This
stops at the first error, as an XSLT processor does, so fix one to see
the next.

Names that are not declared are marked as well, all at once: variables,
functions (also built-in ones, with a wrong number of arguments), named
templates, keys and attribute sets. A name that a stylesheet of the
workspace declares, and that includes or imports this one, counts as
declared. Nothing is said where the names can't be known, such as when
an included file is missing or a package is used. Local variables and
parameters that nothing uses are greyed out.

Element and attribute names in a stylesheet's XPath are checked against
the schema of the documents it reads: for `tei:persname` you get "Did
you mean tei:persName?". TEI is checked against `tei_all`. If your
project adds elements to TEI, or you read other documents, name the
schema in `urdr.xslt.inputSchemas`, for example
`{ "http://www.tei-c.org/ns/1.0": "odd/project.odd" }`. Names the
stylesheet writes itself are not marked, nor those in a namespace
without a schema.

### Quick fixes

The warnings about names come with quick fixes (the light bulb, or
`Ctrl+.`):

- change a misspelled name to the one likely meant: an element or
  attribute in XPath, a variable, function, template, key or attribute
  set;
- declare a missing variable, before the instruction that uses it or for
  the whole stylesheet, or a parameter of the template or stylesheet. A
  variable starts as `select="()"`, for you to fill in;
- create the template or function that is called, with the parameters of
  the call;
- remove a variable or parameter that nothing uses. This isn't offered
  for a parameter that a call may still give a value.

### Suggestions

The `xsl:` elements, attributes and values come from the XSLT 3.0 schema
that ships with the extension.

Inside templates come the elements of what the stylesheet writes, from a
schema picked by the namespaces it writes in: TEI (`tei_all`) and HTML
ship with the extension, and HTML in no namespace counts when the
stylesheet has `<xsl:output method="html"/>` or uses HTML's names.
Inside a `<p>` you get what the schema allows in a `<p>`, plus the
instructions; the schema cannot know where a template's output lands in
the final document.

Map another namespace to a schema of your own (RELAX NG, XSD or an ODD)
in `urdr.xslt.outputSchemas`, for example
`{ "http://www.tei-c.org/ns/1.0": "odd/project.odd" }`. The literal
result elements the stylesheet already uses come first.

In `select`, `test`, `match` and the other attributes that hold XPath,
and in the `{…}` of attribute value templates, the functions (XPath's
and XSLT's, and the stylesheet's own `xsl:function`s) and, after `$`,
the variables and parameters in scope are suggested, also those of
included and imported modules.

Element names are suggested there too, and attribute names after `@`,
from the schema of the documents the stylesheet reads: TEI and XHTML
from those that ship with the extension, others from
`urdr.xslt.inputSchemas`. What can stand in that place comes first:
after `tei:app/`, or in a template that matches `tei:app`, the children
of `<app>`. Without a schema you get the names the stylesheet already
uses. Hovering over a name shows its documentation.

`xsl:call-template name="…"` suggests the named templates, and `mode="…"`
the modes. Suggestions inside attribute values open as you type in
`.xsl` files.

### Hovers and argument hints

Hovering over an `xsl:` element or attribute says what it does, and over
a function, variable, template, key or mode what it is: its parameters
and types, its value, and the comment (or `xd:doc`) right before its
declaration. Built-in functions show their types and what they do.

While you write a call, the function's arguments are shown, and in
`xsl:with-param` those of the template called.

### Finding and renaming

**Go to Definition** (`F12`), **Find All References** (`Shift+F12`) and
the **Outline** work for templates, functions, variables, parameters,
modes, keys and attribute sets, also in the modules a stylesheet
includes or imports. A function call goes to the declaration with as
many parameters, and a variable to the declaration in scope. Going to
the definition of a mode lists the templates in it. References are found
in the module, what it includes or imports, and the open files that
include or import it.

**Rename Symbol** (`F2`) renames a variable, parameter, template,
function, mode, key or attribute set everywhere it is used, also in the
modules the stylesheet includes or imports, and in the workspace's
stylesheets that include or import it. The prefix stays as it is. A
rename that would change what the stylesheet does, as when the new name
is taken, is refused.

### Colours

The `xsl:` tags have a colour of their own, so that they stand out from
the elements the stylesheet writes. The XPath is coloured too: in
`select`, `test`, `match` and the other attributes that hold an
expression or pattern, in the `{…}` of attribute value templates, and in
text where `expand-text="yes"` applies. Schematron's XPath is coloured
as well.

## Transforming with XSLT

**Transform with XSLT…** runs a stylesheet on the current document. With
a stylesheet open, it asks for the document to run it on. The result
opens beside the document, or is written to a file. You'll find the
command in the Command Palette and on the right-click menu of XML and
XSLT files.

**Open XSLT Preview to the Side** (the preview button at the top right of
the editor) shows the result next to the document, and updates it as you
edit the document or the stylesheet, and when they or the files beside
them change on disk, such as after a `git pull`. HTML results are shown
as a page, as a browser shows it (on white, in the browser's fonts and
margins, not in the editor's theme), with scripts turned off (see
below). Pictures, fonts and stylesheets load from the workspace and from the web; a stylesheet linked by `http`
address, which the preview may not load itself, is read by the extension
and put in the page. In VS Code for the Web, a stylesheet, picture or
font from another site shows only if its server allows use by other
sites, with the `Access-Control-Allow-Origin: *` and
`Cross-Origin-Resource-Policy: cross-origin` headers; the bar on top of
the preview names a stylesheet that could not be read. Other results are
shown as text.

A stylesheet can read a whole folder:

```xml
<xsl:for-each select="collection('letters?select=*.xml;recurse=yes')">
```

`select` is a pattern for the files' names (`*.xml` when you leave it
out), and `recurse=yes` goes into the folders in the folder. The address
is relative to the stylesheet. `uri-collection()` takes the same, and
gives the files' addresses without reading them, for `doc()`,
`json-doc()` or `unparsed-text()`. Only folders in the open workspace,
or in the folders of the stylesheet and the document, can be read, so
that a stylesheet can't look around your computer. Links to files and
folders are left out. The preview updates when a file in the folder
changes.

Scripts in the result don't run unless you allow them. When a page has
scripts, the bar on top says so. To run them in one preview, choose
**Allow Scripts in This Preview** from the preview's menu (…); they stay
on until you close it, or until you choose **Block Scripts in This
Preview**. To run them in every preview, turn on
`urdr.preview.allowScripts` in your user settings. A workspace's own
settings can't turn it on, so a project you cloned can't run its
scripts without you choosing to. Allow scripts only for stylesheets and
documents you trust: a script in the page can read the files in your
workspace and send them to the web. It can't reach anything else in VS
Code, and the extension doesn't act on messages from the page.

The extension picks the stylesheet in this order:

1. a saved transform whose `source` matches the document;
2. the document's own `<?xml-stylesheet type="text/xsl" href="…"?>`;
3. otherwise it asks.

Save transforms in the workspace's `.vscode/settings.json`:

```jsonc
"urdr.transforms": [
  {
    "name": "Letters to HTML",
    "stylesheet": "xslt/letters-to-html.xsl",
    "source": "letters/*.xml",
    "output": "html/${fileBasenameNoExtension}.html",
    "parameters": { "title": "Letters" }
  }
]
```

Leave out `output` to open the result in an editor. A transform can also
set `initialTemplate` and `initialMode`.

`xsl:include`, `xsl:import`, `doc()` and `unparsed-text()` read from open
editors and from disk. `xsl:result-document` writes files next to the
output. `xsl:message` output goes to the **Urðr-XML: XSLT** output panel.

## Writing XQuery

XQuery 3.1 modules are checked with the library modules they import, up
to the first error. XQuery files get syntax colours, which VS Code
doesn't have on its own.

The engine's built-in functions (with `map:`, `array:` and the other
prefixes), keywords, the functions and global variables of the module
and the library modules it imports, and the variables in scope after `$`
are suggested. **Go to Definition**, **Find All References** and the
**Outline** work as in XSLT, also in the library modules a module
imports.

In a path, element and attribute names are suggested for the namespaces
the query declares: TEI's and XHTML's from the schemas that ship with the
extension, others from the schemas in `urdr.xslt.inputSchemas`. Those the
schema allows at that place come first, as after `//tei:app/`, in
`//tei:app[…]`, or after `$a/` in `for $a in //tei:app`. After `tei:`
they are suggested even when the prefix is not declared yet; the name you
take then adds `declare namespace tei = …` to the query.

Point at a function or variable to see what it is: its arguments and
their types, what it does, and where it is declared. A comment
`(:~ … :)` before your own function shows there too, with its `@param`
and `@return` lines. While you type a call, a box shows its arguments,
the one you are at in bold.

**Rename Symbol** (`F2`) renames a variable or function wherever it is
used, also in the workspace's queries that import the module. A function
is renamed for its number of arguments; one of the same name that takes
another number keeps it. A rename that would change what the query does
is refused, with the reason.

## Evaluate XPath

**Evaluate XPath…** runs an XPath 3.1 expression on the open document,
as Oxygen's XPath bar does. Names without a prefix are in the root
element's namespace, so `//p` finds TEI paragraphs; the root's prefixes
work too, and `tei:` in TEI documents. The results are listed with their
path and text. Moving through the list shows each node in the editor,
and Enter selects it. Values such as `count(//p)` are listed as they are.

## TEI ids

In TEI documents, an `xml:id` and the `#id` pointers to it (in `ref`,
`target`, `corresp`, `who` and any other attribute) are linked:

- **Go to Definition** (`F12`, or Ctrl/Cmd+click) on `#p1` goes to the
  element with `xml:id="p1"`, also in another file (`people.xml#ana`).
- **Find All References** (`Shift+F12`) lists every pointer to an id.
- **Rename** (`F2`) on an id or a pointer renames the id and every
  pointer to it in the document.
- After `#` in an attribute value, the document's ids are suggested.
- An id given twice is an error, and a `#id` that no element has is a
  warning.

## Editing elements

These actions work as in Oxygen XML Editor, with Oxygen's keys in XML
and XSLT files (the keymap preset, below). Each is also in the Command
Palette under **Urðr-XML**.

| Action | Windows, Linux | macOS |
|---|---|---|
| **Surround with Tags…**: wraps the selection in an element, choosing from those the schema allows there (the ones that may also hold the selection come first), or typing any name | `Ctrl+E` | `Cmd+E` |
| **Surround with the Last Tag** | `Ctrl+/` | `Cmd+/` |
| **Delete Element Tags**: removes the tags around the caret, keeping the content | `Alt+Shift+X` | `Cmd+Option+X` |
| **Split Element** at the caret, into two with the same attributes (but not the same id) | `Alt+Shift+D` | `Ctrl+Option+D` |
| **Join Elements**: joins the two elements on either side of the caret, when they have the same name and attributes | `Alt+Shift+J` | `Cmd+Option+J` |
| **Rename Element**: renames the start and end tag together | `F2` | `F2` |
| **Format and Indent**: see below | `Shift+Alt+F` | `Shift+Option+F` |
| **Select Element**: selects the element around the selection; again, the one around that | | |
| **Go to Matching Tag**: from a start tag to its end tag and back | | |

In XML files these keys replace VS Code's own: `Ctrl+E` (Quick Open),
`Ctrl+/` (comment lines; Oxygen's `Ctrl+Shift+,` and `Ctrl+K Ctrl+C`
still comment) and `Shift+Alt+F` (Format Document, which runs Format and
Indent here). Oxygen formats with `Ctrl+Shift+P`, but the extension
never takes that key: it always opens VS Code's Command Palette.

`urdr.keymap` chooses whose keys these are, as Urðr Studio's keymap
presets do:

- **Oxygen** (the default): the keys above, and `Ctrl+Shift+,` to
  comment. Oxygen's keys for moving and copying lines are left to
  VS Code, which uses them for several cursors.
- **XMLSpy**: `F7` and `F8`, where XMLSpy checks and validates, open the
  Problems list (checking itself runs as you type), and `F10` runs
  **Transform with XSLT…**.
- **VS Code**: the extension adds no keys; the actions stay in the
  Command Palette.

**Format and Indent** puts each element that holds only elements on
lines of its own, indented with the editor's tab settings. An element
that holds text, or that the schema lets hold text, such as a TEI `<p>`,
keeps its content as written, as adding line breaks there would add
text; so do `xml:space="preserve"`, `xsl:text` and CDATA. A blank line
between elements is kept (several become one). Tags are tidied
everywhere, as that never changes text: one space before each
attribute, none around `=`, values in double quotes (single quotes where
the value holds a double quote), no space before `>` or `/>`. A tag
written over several lines keeps one attribute per line, lined up under
the first. Attribute values and comments stay as written. **Format
Document** does the same.

**Expand Selection** (`Shift+Alt+Right`, `Ctrl+Shift+Cmd+Right` on macOS)
grows the selection by elements: the content, then the element, then its
parent's content.

The status bar shows where the caret is, as a path of elements such as
`/TEI/text/body/div[2]/p[3]`. Click it, or run **Copy XPath**, to copy
the path.

## TEI ODD files

A document can name an ODD as its schema:

```xml
<?xml-model href="myproject.odd" type="application/xml"
            schematypens="http://relaxng.org/ns/structure/1.0"?>
```

The extension compiles the ODD with the TEI Stylesheets (odd2odd, then
odd2relax) and checks the document against the result, including the
ODD's Schematron constraints. Suggestions and hovers use it too.

The first compile takes from a few seconds for a small ODD to a few
minutes for `tei_all`, with a progress note. The
result is kept until the ODD changes, also between sessions.

The TEI Stylesheets and the TEI P5 source (`p5subset.xml`, version
4.12.0) ship with the extension. To compile against another TEI version,
set `urdr.odd.source` to its `p5subset.xml`.

To save the schema as a file, right-click the `.odd` and choose
**Compile ODD to RELAX NG**.

## Settings

| Setting | Default | |
|---|---|---|
| `urdr.validation.enabled` | `true` | Check XML documents against their schemas. |
| `urdr.validation.fetchRemoteSchemas` | `true` | Download schemas named by `http(s)` address. |
| `urdr.checkDelay` | `400` | Milliseconds to wait after typing stops before checking. |
| `urdr.preview.allowScripts` | `false` | Run scripts in every XSLT preview. User settings only. |
| `urdr.transforms` | `[]` | Saved XSLT transforms (see above). |
| `urdr.transform.timeout` | `60` | Seconds a transformation may run before it is stopped. |
| `urdr.keymap` | `oxygen` | Whose keys the element actions take: `oxygen`, `xmlspy` or `vscode`. |
| `urdr.autoCloseTags` | `true` | Close tags as they are typed. |
| `urdr.xslt.outputSchemas` | `{}` | Schemas of what stylesheets write, by namespace (see above). |
| `urdr.xslt.inputSchemas` | `{}` | Schemas of the documents stylesheets read, by namespace. Those not named here are taken from `urdr.xslt.outputSchemas`. |
| `urdr.odd.source` | | The `p5subset.xml` that ODDs compile against. Empty uses the bundled TEI P5 4.12.0. |

## Limitations

- In VS Code for the Web (vscode.dev, github.dev), schemas and
  stylesheets named by web address download only over https, from sites
  that let browser pages read them (CORS). For an `http` address the
  extension tries `https` first. Files in the workspace always work.
  When a download fails, the problem says why.
- In transformations, `collection()` and `uri-collection()` read folders
  of the project only, and there is no default collection.

## Reporting problems

Please open an issue on
[GitHub](https://github.com/urdr-db/vs-code-extension/issues) with the
document and schema (or a small part of them) that show the problem.

To build the extension yourself, see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MPL-2.0. The bundled TEI Stylesheets and TEI P5 source keep their own
licenses; see [extension/tei-stylesheets/README.md](extension/tei-stylesheets/README.md).
