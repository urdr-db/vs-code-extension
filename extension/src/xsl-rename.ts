// Renaming what an XSLT stylesheet or an XQuery module declares: a
// variable, parameter, template, function, mode, key or attribute set,
// with every use of it in the modules that see it. The rename is tried on the texts first,
// and refused when a name would then mean something else.
import { resolve, targetAt, type Declaration, type Loaded, type Module, type Reference } from "./code-nav.ts";
import { xqueryModule } from "./xquery-symbols.ts";
import { xslModule } from "./xsl-symbols.ts";

export interface RenameEdit {
  uri: string;
  start: number;
  end: number;
}

/** The language of the modules: how they are read, and what they are
 * called. */
export interface RenameLanguage {
  parse(text: string): Module;
  name: string;
  /** The module at hand, and those it reads. */
  module: string;
  others: string;
}
export const XSLT: RenameLanguage = { parse: xslModule, name: "XSLT", module: "stylesheet", others: "the modules it includes or imports" };
export const XQUERY: RenameLanguage = { parse: xqueryModule, name: "XQuery", module: "query", others: "the modules it imports" };

/** Why a name cannot be renamed, for the user. */
export class RenameError extends Error {}

type Group = "variable" | Exclude<Reference["kind"], "with-param">;
const group = (kind: Declaration["kind"] | Reference["kind"]): Group | undefined =>
  kind === "param" || kind === "with-param" ? "variable" : kind === "match" ? undefined : kind;

const localName = (name: string) => name.slice(name.lastIndexOf("}") + 1);
const NCNAME = /^[\p{L}_][\p{L}\p{N}\p{M}_.\-·]*$/u;

/** The modules each module sees: itself, and what it includes or
 * imports, directly or not. */
export function closures(all: Loaded[]): Map<string, Loaded[]> {
  const byUri = new Map(all.map((m) => [m.uri, m]));
  const out = new Map<string, Loaded[]>();
  for (const root of all) {
    const seen = new Set<Loaded>([root]);
    for (const m of seen) {
      for (const href of m.module.imports) {
        if (!URL.canParse(href, m.uri)) continue;
        const next = byUri.get(new URL(href, m.uri).href);
        if (next) seen.add(next);
      }
    }
    out.set(root.uri, [...seen]);
  }
  return out;
}

/** The part of the name at `start`..`end` that a rename changes: the
 * name without its prefix. */
function localPart(text: string, start: number, end: number, local: string): { start: number; end: number } | undefined {
  const at = text.slice(start, end).lastIndexOf(local);
  return at < 0 ? undefined : { start: start + at, end: start + at + local.length };
}

/** What can be renamed at `offset` of `here`: where its name is, without
 * a prefix. */
export function renameRange(here: Loaded, offset: number): { start: number; end: number } | undefined {
  const t = targetAt(here, offset);
  if (!t) return undefined;
  // Only names a module can declare: not map:get(), math:pi() or
  // ft:search(), but local:f().
  if (t.ref.kind === "function" && /^Q\{(?:http:\/\/www\.w3\.org\/(?!2005\/xquery-local-functions\})|http:\/\/expath\.org\/|urn:urdr[:}])/.test(t.ref.name)) return undefined;
  return localPart(here.text, t.ref.start, t.ref.end, localName(t.ref.name));
}

/** Every place to change so that what is at `offset` of `here` is called
 * `newName`. `all` has `here`, the modules it includes or imports, and
 * the stylesheets that include or import it, with theirs. */
export function renameEdits(here: Loaded, offset: number, all: Loaded[], newName: string, language = XSLT): RenameEdit[] {
  const t = targetAt(here, offset);
  if (!t) throw new RenameError("There is nothing to rename here.");
  const old = t.ref.name;
  const local = localName(old);
  // A prefix typed with the name is taken when it is the one already there.
  const written = here.text.slice(t.ref.start, t.ref.end).trim();
  const prefix = written.includes(":") && !written.startsWith("Q{") ? written.slice(0, written.indexOf(":") + 1) : "";
  const wanted = prefix && newName.startsWith(prefix) ? newName.slice(prefix.length) : newName.replace(/^\$/, "");
  if (wanted.includes(":")) throw new RenameError("Rename changes the name after the prefix; the prefix stays.");
  if (!NCNAME.test(wanted)) throw new RenameError(`“${newName}” can't be a name in ${language.name}.`);
  if (wanted === local) return [];
  const renamed = old.slice(0, old.length - local.length) + wanted;
  const kind = group(t.ref.kind)!;

  const places: Array<{ m: Loaded; start: number; end: number }> = [];
  let modules: Loaded[];
  const declarations = t.declaration ? [{ ...t.declaration, uri: here.uri }] : resolve(t.ref, here, all).filter((d) => d.kind !== "match");
  const first = declarations[0];
  if (first?.implicit) throw new RenameError("XSLT itself names this variable, so it can't be renamed.");
  if (t.ref.kind === "with-param" && !first) {
    throw new RenameError("This parameter goes to whichever templates match, so it can't be renamed from here. Rename it in each template and call by hand.");
  }
  if (!first && kind !== "mode") throw new RenameError(`No declaration of ${local} was found in this ${language.module} or ${language.others}.`);

  if (first?.scope) {
    // A local variable or parameter. A template's parameter is also
    // named by the calls that give it a value, and by the templates of
    // the same name that override it.
    const owner = first.owner;
    modules = all;
    const sameModule = !owner?.name || owner.name.startsWith("#");
    const targets = sameModule
      ? [first]
      : all.flatMap((m) => m.module.declarations.filter((d) => d.kind === "param" && d.name === old && d.owner?.name === owner!.name).map((d) => ({ ...d, uri: m.uri })));
    for (const d of targets) {
      if (!d.owner?.match && !d.owner?.tunnel) continue;
      if (all.some((m) => m.module.references.some((r) => r.kind === "with-param" && r.template === null && r.name === old))) {
        throw new RenameError(`$${local} also gets its value through xsl:apply-templates or a tunnel, which doesn't say which templates it goes to. Rename it in each template and call by hand.`);
      }
    }
    const isTarget = (d: Declaration & { uri: string }) => targets.some((x) => x.uri === d.uri && x.start === d.start);
    for (const m of all) {
      for (const d of targets) if (d.uri === m.uri) places.push({ m, start: d.start, end: d.end });
      for (const r of m.module.references) {
        if (r.name !== old || group(r.kind) !== "variable") continue;
        if (r.kind === "with-param" ? (sameModule ? m.uri === first.uri : true) && owner?.name !== undefined && r.template === owner.name : resolve(r, m, all).some(isTarget)) places.push({ m, start: r.start, end: r.end });
      }
    }
  } else {
    // A name of the whole stylesheet. Every declaration of it changes,
    // as one may override another; so do the stylesheets that share a
    // changed module, which may count on the name.
    const arity = kind === "function" ? first!.arity : undefined;
    const sees = closures(all);
    const mine = (m: Loaded) => [
      ...m.module.declarations.filter((d) => group(d.kind) === kind && !d.scope && d.name === old && (arity === undefined || d.arity === arity)),
      ...m.module.references.filter(
        (r) => r.kind === kind && r.name === old && (arity === undefined || r.arity === undefined || r.arity === arity) && !(kind === "variable" && resolve(r, m, [m])[0]?.scope),
      ),
    ];
    const touched = new Set<Loaded>([here]);
    const reached = new Set<Loaded>();
    for (let size = -1; size !== touched.size; ) {
      size = touched.size;
      for (const seen of sees.values()) {
        if (!seen.some((m) => touched.has(m))) continue;
        for (const m of seen) {
          if (reached.has(m)) continue;
          reached.add(m);
          if (mine(m).length) touched.add(m);
        }
      }
    }
    modules = [...reached];
    for (const m of modules) for (const x of mine(m)) places.push({ m, start: x.start, end: x.end });
    for (const m of modules) {
      const taken = m.module.declarations.find((d) => group(d.kind) === kind && !d.scope && d.name === renamed && (arity === undefined || d.arity === arity));
      if (taken) throw new RenameError(`There is already a ${kind === "attribute-set" ? "attribute set" : kind} named ${wanted}.`);
    }
  }

  const edits: RenameEdit[] = [];
  const seen = new Set<string>();
  for (const p of places) {
    const at = localPart(p.m.text, p.start, p.end, local);
    const key = `${p.m.uri} ${at?.start}`;
    if (!at || seen.has(key)) continue;
    seen.add(key);
    if (/^https?:/.test(p.m.uri)) throw new RenameError(`${local} is also used in ${p.m.uri}, which can't be changed from here.`);
    edits.push({ uri: p.m.uri, ...at });
  }
  verify(modules, edits, wanted, new Set([old, renamed]), language);
  return edits;
}

/** Tries the edits, and refuses them when a name then means another
 * declaration than before. */
function verify(modules: Loaded[], edits: RenameEdit[], text: string, names: Set<string>, language: RenameLanguage): void {
  const after = modules.map((m) => {
    const own = edits.filter((e) => e.uri === m.uri).sort((a, b) => b.start - a.start);
    if (!own.length) return m;
    let out = m.text;
    for (const e of own) out = out.slice(0, e.start) + text + out.slice(e.end);
    return { uri: m.uri, text: out, module: language.parse(out) };
  });
  // What each use of the names means: its declarations, by their place
  // in the order of their module.
  const meanings = (all: Loaded[], uses: number[][]) =>
    all.map((m, i) =>
      uses[i]!.map((k) => {
        const r = m.module.references[k];
        if (!r) return "";
        const found = resolve(r, m, all).map((d) => {
          const j = all.findIndex((x) => x.uri === d.uri);
          return `${j}:${all[j]!.module.declarations.findIndex((x) => x.start === d.start && x.kind === d.kind)}`;
        });
        return found.join(" ");
      }).join("|"),
    );
  const uses = modules.map((m, i) => {
    const there = after[i]!.module.references;
    return m.module.references.flatMap((r, k) => (names.has(r.name) || names.has(there[k]?.name ?? "") ? [k] : []));
  });
  const same = modules.every((m, i) => m.module.references.length === after[i]!.module.references.length && m.module.declarations.length === after[i]!.module.declarations.length);
  const before = meanings(modules, uses);
  if (!same || meanings(after, uses).some((x, i) => x !== before[i])) throw new RenameError(`${text} already has a meaning where this is used, so the rename would change what the ${language.module} does.`);
}
