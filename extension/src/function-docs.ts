// What the built-in functions of XPath 3.1 and XSLT 3.0 and the engine's
// own (`ft:`, `validate:`, `file:` and others) do, in a line each, and the names of their parameters. The engine's table (core.ts,
// `builtins`) has which functions there are and their types; where the
// specification's catalog gives no types, they are here (`name:type`).
import type { Builtin } from "./xquery-complete.ts";

/** `name(parameters) what it does`, one a line. */
const FN = `
QName(paramURI paramQName) Makes an xs:QName from a namespace and a name.
abs(arg) The absolute value of a number.
adjust-date-to-timezone(arg timezone) Moves a date to a timezone, or removes its timezone.
adjust-dateTime-to-timezone(arg timezone) Moves a date and time to a timezone, or removes its timezone.
adjust-time-to-timezone(arg timezone) Moves a time to a timezone, or removes its timezone.
analyze-string(input pattern flags) Marks the parts of a string that match a regular expression, as elements.
apply(function:function(*) array:array(*)) Calls a function with the members of an array as its arguments.
available-environment-variables() The names of the environment variables.
avg(arg) The average of the values.
base-uri(arg) The base URI of a node.
boolean(arg) The effective boolean value: false for nothing, "", 0, NaN and false().
ceiling(arg) Rounds up to a whole number.
codepoint-equal(comparand1 comparand2) Whether two strings are the same, character by character.
codepoints-to-string(arg) Makes a string from Unicode code points.
collation-key(key:xs:string collation:xs:string) A value that compares as the string does under a collation.
collection(arg) The XML files in a folder, as in collection('letters?select=*.xml;recurse=yes').
compare(comparand1 comparand2 collation) Compares two strings: -1, 0 or 1.
concat(arg1 arg2 ...) Joins its arguments into one string.
contains(arg1 arg2 collation) Whether the first string contains the second.
contains-token(input token collation) Whether a token is among the words of the strings.
count(arg) The number of items.
current-date() Today's date.
current-dateTime() The current date and time.
current-time() The current time.
data(arg) The typed values of the items.
dateTime(arg1 arg2) Makes an xs:dateTime from a date and a time.
day-from-date(arg) The day of a date.
day-from-dateTime(arg) The day of a date and time.
days-from-duration(arg) The days in a duration.
deep-equal(parameter1 parameter2 collation) Whether two sequences have equal content, nodes compared by what they hold.
default-collation() The default collation.
default-language() The default language.
distinct-values(arg collation) The values without duplicates.
doc(uri) The document at an address.
doc-available(uri) Whether doc() can read the document at an address.
document-uri(arg) The address of a document node.
element-with-id(arg node) The elements with the given ids.
empty(arg) Whether there are no items.
encode-for-uri(uri-part) Escapes a string for use in a part of a URI.
ends-with(arg1 arg2 collation) Whether the first string ends with the second.
environment-variable(name) The value of an environment variable.
error(code description error-object) Stops with an error.
escape-html-uri(uri) Escapes a URI as HTML user agents do.
exactly-one(arg) The item, or an error when there is not exactly one.
exists(arg) Whether there is at least one item.
false() The boolean value false.
filter(seq f) The items for which a function returns true.
floor(arg) Rounds down to a whole number.
fold-left(seq zero f) Works through the items from the first, carrying a result along.
fold-right(seq zero f) Works through the items from the last, carrying a result along.
for-each(seq action) Calls a function on each item.
for-each-pair(seq1 seq2 action) Calls a function on the items of two sequences, pair by pair.
format-date(value picture language calendar place) Writes a date by a picture such as '[D] [MNn] [Y]'.
format-dateTime(value picture language calendar place) Writes a date and time by a picture such as '[Y]-[M01]-[D01] [H01]:[m01]'.
format-integer(value picture lang) Writes a whole number by a picture such as '1', 'i', 'a' or 'w'.
format-number(value picture decimal-format-name) Writes a number by a picture such as '#,##0.00'.
format-time(value picture language calendar place) Writes a time by a picture such as '[H01]:[m01]'.
function-arity(func) How many arguments a function takes.
function-lookup(name arity) The function with a name and number of arguments, if there is one.
function-name(func) The name of a function.
generate-id(arg) A string that identifies a node.
has-children(node) Whether a node has children.
head(arg) The first item.
hours-from-dateTime(arg) The hours of a date and time.
hours-from-duration(arg) The hours in a duration.
hours-from-time(arg) The hours of a time.
id(arg node) The elements with the given ids.
idref(arg node) The nodes that refer to the given ids.
implicit-timezone() The timezone of values that have none.
in-scope-prefixes(element) The namespace prefixes in scope for an element.
index-of(seq search collation) The positions at which a value occurs.
innermost(nodes) The nodes that have none of the others inside them.
insert-before(target position inserts) Inserts items at a position.
iri-to-uri(iri) Escapes an IRI to a URI.
json-doc(href options) Reads a JSON file as maps and arrays.
json-to-xml(json-text options) Turns JSON text into XML.
lang(testlang node) Whether a node's xml:lang is a language.
last() The number of items being processed.
load-xquery-module(module-uri options) Loads an XQuery library module.
local-name(arg) The name of a node, without its prefix.
local-name-from-QName(arg) The local part of an xs:QName.
lower-case(arg) The string in lower case.
matches(input pattern flags) Whether a string matches a regular expression.
max(arg collation) The greatest value.
min(arg collation) The least value.
minutes-from-dateTime(arg) The minutes of a date and time.
minutes-from-duration(arg) The minutes in a duration.
minutes-from-time(arg) The minutes of a time.
month-from-date(arg) The month of a date.
month-from-dateTime(arg) The month of a date and time.
months-from-duration(arg) The months in a duration.
name(arg) The name of a node, as written.
namespace-uri(arg) The namespace of a node's name.
namespace-uri-for-prefix(prefix element) The namespace a prefix stands for on an element.
namespace-uri-from-QName(arg) The namespace of an xs:QName.
nilled(arg) Whether an element is nilled (xsi:nil).
node-name(arg) The name of a node, as an xs:QName.
normalize-space(arg) Trims the string and makes each run of spaces one space.
normalize-unicode(arg normalizationForm) Normalizes a string to a Unicode form, such as 'NFC'.
not(arg) True when the effective boolean value is false.
number(arg) The value as a number, or NaN.
one-or-more(arg) The items, or an error when there are none.
outermost(nodes) The nodes that are inside none of the others.
parse-ietf-date(value:xs:string?) Reads a date as written in e-mail and HTTP headers.
parse-json(json-text options) Turns JSON text into maps and arrays.
parse-xml(arg) Reads a string as an XML document.
parse-xml-fragment(arg) Reads a string as a piece of XML.
path(arg) The path from the root to a node.
position() The position of the context item among those being processed.
prefix-from-QName(arg) The prefix of an xs:QName.
random-number-generator(seed) A random number, with functions for more.
remove(target position) The items without the one at a position.
replace(input pattern replacement flags) Replaces what matches a regular expression; $1 stands for its first group.
resolve-QName(qname element) Reads a name as an xs:QName, with the prefixes in scope for an element.
resolve-uri(relative base) Makes a relative URI absolute.
reverse(arg) The items in reverse order.
root(arg) The root of the tree a node is in.
round(arg precision) Rounds to the nearest number, halves up.
round-half-to-even(arg precision) Rounds to the nearest number, halves to the even one.
seconds-from-dateTime(arg) The seconds of a date and time.
seconds-from-duration(arg) The seconds in a duration.
seconds-from-time(arg) The seconds of a time.
serialize(arg params) Writes nodes or other items as a string.
sort(input:item()* collation:xs:string? key:function(item()) as xs:anyAtomicType*) Sorts the items, by a key when one is given.
starts-with(arg1 arg2 collation) Whether the first string starts with the second.
static-base-uri() The base URI of the stylesheet or query.
string(arg) The value as a string.
string-join(arg1 arg2) Joins the strings, with a separator between them.
string-length(arg) The number of characters.
string-to-codepoints(arg) The Unicode code points of a string.
subsequence(sourceSeq startingLoc length) The items from a position on, at most as many as given.
substring(sourceString start length) Part of a string; the first character is at 1.
substring-after(arg1 arg2 collation) What follows the first occurrence of the second string in the first.
substring-before(arg1 arg2 collation) What comes before the first occurrence of the second string in the first.
sum(arg zero) The sum of the values.
tail(arg) All the items but the first.
timezone-from-date(arg) The timezone of a date.
timezone-from-dateTime(arg) The timezone of a date and time.
timezone-from-time(arg) The timezone of a time.
tokenize(input pattern flags) Splits a string at what matches a regular expression, or at spaces.
trace(value label) Returns the value, and writes it to the trace.
transform(options) Runs an XSLT stylesheet.
translate(arg mapString transString) Replaces characters one by one; those without a counterpart go.
true() The boolean value true.
unordered(sourceSeq) The items in any order.
unparsed-text(href encoding) The text of a file.
unparsed-text-available(href encoding) Whether unparsed-text() can read a file.
unparsed-text-lines(href encoding) The lines of a text file.
upper-case(arg) The string in upper case.
uri-collection(arg) The addresses of the files in a folder, as in uri-collection('letters?select=*.json').
xml-to-json(input:node()? options:map(*)) Turns the XML form of JSON into JSON text.
year-from-date(arg) The year of a date.
year-from-dateTime(arg) The year of a date and time.
years-from-duration(arg) The years in a duration.
zero-or-one(arg) The item or nothing, or an error when there are more.
math:acos(arg) The arc cosine, in radians.
math:asin(arg) The arc sine, in radians.
math:atan(arg) The arc tangent, in radians.
math:atan2(y x) The angle of the point (x, y), in radians.
math:cos(θ) The cosine of an angle in radians.
math:exp(arg) e to the power of a number.
math:exp10(arg) 10 to the power of a number.
math:log(arg) The natural logarithm.
math:log10(arg) The logarithm to base 10.
math:pi() The number π.
math:pow(x y) x to the power of y.
math:sin(θ) The sine of an angle in radians.
math:sqrt(arg) The square root.
math:tan(θ) The tangent of an angle in radians.
map:contains(map:map(*) key:xs:anyAtomicType) Whether a map has a key.
map:entry(key:xs:anyAtomicType value:item()*) A map with one entry.
map:find(input:item()* key:xs:anyAtomicType) The values of a key in maps at any depth.
map:for-each(map:map(*) action:function(xs:anyAtomicType, item()*) as item()*) Calls a function on each key and value.
map:get(map:map(*) key:xs:anyAtomicType) The value of a key.
map:keys(map) The keys of a map.
map:merge(maps:map(*)* options:map(*)) Joins maps into one.
map:put(map:map(*) key:xs:anyAtomicType value:item()*) The map with an entry added or replaced.
map:remove(map:map(*) keys:xs:anyAtomicType*) The map without some keys.
map:size(map:map(*)) The number of entries.
array:append(array appendage) The array with a member added at the end.
array:filter(array function) The members for which a function returns true.
array:flatten(input:item()*) The members of arrays at any depth, as a sequence.
array:fold-left(array zero function) Works through the members from the first, carrying a result along.
array:fold-right(array zero function) Works through the members from the last, carrying a result along.
array:for-each(array action) Calls a function on each member.
array:for-each-pair(array1 array2 function) Calls a function on the members of two arrays, pair by pair.
array:get(array position) The member at a position.
array:head(array) The first member.
array:insert-before(array position member) Inserts a member at a position.
array:join(arrays) Joins arrays into one.
array:put(array:array(*) position:xs:integer member:item()*) The array with the member at a position replaced.
array:remove(array positions) The array without the members at some positions.
array:reverse(array) The members in reverse order.
array:size(array) The number of members.
array:sort(array:array(*) collation:xs:string? key:function(item()*) as xs:anyAtomicType*) Sorts the members, by a key when one is given.
array:subarray(array start length) The members from a position on, at most as many as given.
array:tail(array) All the members but the first.
ft:locate(node:node()? query:xs:string options:map(*)) The words of a node that match, as location elements with page, column, line and word number.
ft:score(node:node()?) How well the node matched the last search that found it; 0 when none did.
ft:search(nodes:node()* query:xs:string options:map(*)) The nodes that match a search, the best first. Options: limit, boost, lemma and language.
ft:snippet(node:node()? query:xs:string options:map(*)) A piece of the node's text around the first match, each matching word in a mark element. Options: width, lemma and language.
validate:rng(doc:node() schema:item() options:map(*)) Whether a document is valid against a RELAX NG schema.
validate:rng-report(doc:node() schema:item() options:map(*)) A report of every problem a RELAX NG schema finds, with its path.
validate:schematron(doc:node() schema:node() options:map(*)) Whether no rule of a Schematron schema fails.
validate:schematron-report(doc:node() schema:node() options:map(*)) The report of a Schematron schema (SVRL).
urdr:analyze-string(input:xs:string? pattern:xs:string flags:xs:string) As analyze-string(), but the regular expression may match an empty string.
urdr:unparsed-entity-public-id(name:xs:string node:node()) The public identifier of an unparsed entity of the node's document.
urdr:unparsed-entity-uri(name:xs:string node:node()) The address of an unparsed entity of the node's document.
urdr:validate(node:node() mode:xs:string) A copy of a node, validated with the imported schemas: strict, lax, or by a type.
xpath:evaluate(expression:xs:string options:map(*)) Runs an XPath expression given as a string. Options such as context-item, variables and namespaces.
file:append(file:xs:string items:item()* params:item()) Writes items after what a file holds.
file:append-binary(file:xs:string value:xs:anyAtomicType) Writes bytes after what a file holds.
file:append-text(file:xs:string value:xs:string encoding:xs:string) Writes text after what a file holds.
file:append-text-lines(file:xs:string values:xs:string* encoding:xs:string) Writes lines after what a file holds.
file:base-dir() The folder the query is in.
file:children(dir:xs:string) The full paths of what is in a folder.
file:copy(source:xs:string target:xs:string) Copies a file or folder.
file:create-dir(dir:xs:string) Makes a folder, and those above it that are missing.
file:delete(path:xs:string recursive:xs:boolean) Deletes a file or an empty folder; with true(), a folder and all in it.
file:descendants(dir:xs:string) The full paths of all that is in a folder, at any depth.
file:dir-separator() What stands between the folders of a path.
file:exists(path:xs:string) Whether a file or folder is there.
file:is-absolute(path:xs:string) Whether a path is absolute.
file:is-dir(path:xs:string) Whether a path is a folder.
file:is-file(path:xs:string) Whether a path is a file.
file:last-modified(path:xs:string) When a file or folder last changed.
file:line-separator() What ends a line in a text file.
file:list(dir:xs:string recursive:xs:boolean pattern:xs:string) The names in a folder; with true(), also those in the folders in it; with a pattern such as '*.xml', those that match.
file:move(source:xs:string target:xs:string) Moves a file or folder.
file:name(path:xs:string) The last part of a path.
file:parent(path:xs:string) The folder a path is in.
file:path-separator() What stands between the paths of a list.
file:path-to-native(path:xs:string) The path of something that exists, with . and .. taken out.
file:path-to-uri(path:xs:string) A path as a file: URI.
file:read-binary(file:xs:string offset:xs:integer length:xs:integer) The bytes of a file, or a part of them.
file:read-text(file:xs:string encoding:xs:string fallback:xs:boolean) The text of a file.
file:read-text-lines(file:xs:string encoding:xs:string fallback:xs:boolean) The lines of a text file.
file:resolve-path(path:xs:string base:xs:string) Makes a relative path absolute.
file:size(path:xs:string) The size of a file in bytes.
file:write(file:xs:string items:item()* params:item()) Writes items to a file, as serialize() does, replacing what it holds.
file:write-binary(file:xs:string value:xs:anyAtomicType) Writes bytes to a file, replacing what it holds.
file:write-text(file:xs:string value:xs:string encoding:xs:string) Writes text to a file, replacing what it holds.
file:write-text-lines(file:xs:string values:xs:string* encoding:xs:string) Writes lines to a file, replacing what it holds.
`;

/** The functions XSLT adds, with every form's types. */
const XSLT = `
accumulator-after($name as xs:string) as item()* | The value of an accumulator after the context node.
accumulator-before($name as xs:string) as item()* | The value of an accumulator before the context node.
available-system-properties() as xs:QName* | The names system-property() knows.
copy-of() as item() ; ($input as item()*) as item()* | A deep copy of the nodes.
current() as item() | The item the template or loop is processing, also inside a predicate.
current-group() as item()* | The items of the group xsl:for-each-group is processing.
current-grouping-key() as xs:anyAtomicType* | The key of the group xsl:for-each-group is processing.
current-merge-group() as item()* ; ($source as xs:string) as item()* | The items xsl:merge is processing together.
current-merge-key() as xs:anyAtomicType* | The key of the items xsl:merge is processing.
current-output-uri() as xs:anyURI? | Where the result is being written.
document($uri-sequence as item()*) as node()* ; ($uri-sequence as item()*, $base-node as node()) as node()* | The documents at the given addresses.
element-available($element-name as xs:string) as xs:boolean | Whether an XSLT instruction is available.
function-available($function-name as xs:string) as xs:boolean ; ($function-name as xs:string, $arity as xs:integer) as xs:boolean | Whether a function is available.
key($key-name as xs:string, $key-value as xs:anyAtomicType*) as node()* ; ($key-name as xs:string, $key-value as xs:anyAtomicType*, $top as node()) as node()* | The nodes with a value in an index that xsl:key declares.
regex-group($group-number as xs:integer) as xs:string | What a group of the regular expression matched, in xsl:matching-substring.
snapshot() as item() ; ($input as item()*) as item()* | A copy of the nodes with their ancestors.
stream-available($uri as xs:string?) as xs:boolean | Whether a document can be read by streaming.
system-property($property-name as xs:string) as xs:string | A property of the processor, such as 'xsl:version'.
type-available($type-name as xs:string) as xs:boolean | Whether a schema type is available.
unparsed-entity-public-id($entity-name as xs:string) as xs:string ; ($entity-name as xs:string, $doc as node()) as xs:string | The public identifier of an unparsed entity.
unparsed-entity-uri($entity-name as xs:string) as xs:anyURI ; ($entity-name as xs:string, $doc as node()) as xs:anyURI | The address of an unparsed entity.
`;

/** One form of a function: each parameter as `$name as type`. */
export interface Signature {
  parameters: string[];
  result?: string;
}

export interface FunctionDoc {
  summary?: string;
  signatures: Signature[];
  link?: string;
}

interface Entry {
  names: string[];
  types: Array<string | undefined>;
  summary: string;
}

let entries: Map<string, Entry> | undefined;

/** The parameters between the brackets at `line[from]`, split at spaces
 * outside nested brackets that start a new name. */
function read(): Map<string, Entry> {
  const out = new Map<string, Entry>();
  for (const line of FN.trim().split("\n")) {
    const from = line.indexOf("(");
    let depth = 0;
    let to = from;
    for (; to < line.length; to++) {
      if (line[to] === "(") depth++;
      else if (line[to] === ")" && --depth === 0) break;
    }
    const names: string[] = [];
    const types: Array<string | undefined> = [];
    // A type may hold spaces ("function(item()) as item()*"): only
    // outside brackets, and not around "as", does a space separate.
    const list = line.slice(from + 1, to);
    let item = "";
    let inner = 0;
    const push = () => {
      if (!item) return;
      const colon = item.indexOf(":");
      names.push(colon < 0 ? item : item.slice(0, colon));
      types.push(colon < 0 ? undefined : item.slice(colon + 1));
      item = "";
    };
    for (let i = 0; i < list.length; i++) {
      const c = list[i]!;
      if (c === "(") inner++;
      else if (c === ")") inner--;
      if (c === " " && !inner && !list.startsWith(" as ", i) && !item.endsWith(" as")) push();
      else item += c;
    }
    push();
    out.set(line.slice(0, from), { names, types, summary: line.slice(to + 1).trim() });
  }
  return out;
}

const XSLT_DOCS = new Map<string, FunctionDoc>(
  XSLT.trim()
    .split("\n")
    .map((line) => {
      const [forms, summary] = line.split(" | ") as [string, string];
      const name = forms.slice(0, forms.indexOf("("));
      const signatures = forms
        .slice(name.length)
        .split(" ; ")
        .map((form): Signature => {
          const m = /^\((.*)\) as (.+)$/.exec(form)!;
          return { parameters: m[1] ? m[1].split(", ") : [], result: m[2] };
        });
      return [name, { summary, signatures, link: `https://www.w3.org/TR/xslt-30/#func-${name}` }];
    }),
);

/** The function XSLT adds with this name. */
export const xsltFunction = (name: string): FunctionDoc | undefined => XSLT_DOCS.get(name);

/** What is known of a built-in function: its forms, by number of
 * arguments, and what it does. */
export function builtinDoc(f: Builtin): FunctionDoc {
  entries ??= read();
  const entry = entries.get(f.prefix === "fn" ? f.name : `${f.prefix}:${f.name}`);
  const specified = ["fn", "math", "map", "array"].includes(f.prefix);
  const name = (i: number) => entry?.names[i] ?? `arg${i + 1}`;
  const link = entry && specified ? `https://www.w3.org/TR/xpath-functions-31/#func-${f.prefix === "fn" ? "" : `${f.prefix}-`}${f.name}` : undefined;
  if (f.variadicFrom !== null) {
    const type = f.signatures?.[0]?.parameters[0];
    const as = type ? ` as ${type}` : "";
    return { summary: entry?.summary, signatures: [{ parameters: [`$arg1${as}`, `$arg2${as}`, "..."], result: f.signatures?.[0]?.result }], link };
  }
  const signatures = f.arities.map((n): Signature => {
    const typed = f.signatures?.find((s) => s.parameters.length === n);
    const parameters = Array.from({ length: n }, (_, i) => {
      const type = typed?.parameters[i] ?? entry?.types[i];
      return `$${name(i)}${type ? ` as ${type}` : ""}`;
    });
    return { parameters, result: typed?.result };
  });
  return { summary: entry?.summary, signatures, link };
}

/** Every name documented here, for the tests. */
export function documented(): Map<string, number> {
  entries ??= read();
  return new Map([...entries].map(([name, e]) => [name, e.names.length]));
}
