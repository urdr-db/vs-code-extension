// Folders as collections: what `collection('letters?select=*.xml')` reads
// in a transformation. The core asks for a folder's files as
// `urdr-folder:files:<its URI>` (or `urdr-folder:tree:…`, with the folders
// in it), and takes the listing as JSON (core/src/transform.rs). Only the
// folders of the project may be listed: a stylesheet can read a file only
// if it knows its name, and must not find out the names in any folder of
// the computer.
import type { Reader } from "./converse.ts";
import type { Platform } from "./platform.ts";

/** Something in a folder. */
export interface FolderEntry {
  name: string;
  kind: "file" | "folder" | "other";
}

/** A folder a transformation read. */
export interface FolderRead {
  uri: string;
  /** With the folders in it. */
  tree: boolean;
}

/** More files than this are not a collection to transform in an editor. */
const MAX_FILES = 20_000;
/** As deep as the engine goes. */
const MAX_DEPTH = 128;

/** The address of `name` in `folder` (which ends in `/`), escaped as VS
 * Code does, so that a file open in an editor is found by it. */
const inside = (folder: string, name: string) => folder + encodeURIComponent(name).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The folder that holds the file `uri`; none for an address without
 * folders, such as that of a new document. */
export function folderOf(uri: string): string | undefined {
  return URL.canParse(".", uri) ? new URL(".", uri).href : undefined;
}

type Disk = Pick<Platform, "listFolder" | "realFolder">;

/** `read`, which also lists folders within `allowed`. Those listed are
 * added to `seen`. */
export function folderReader(read: Reader, disk: Disk, allowed: () => Promise<string[]>, seen: FolderRead[] = []): Reader {
  return async (uri) => {
    const m = /^urdr-folder:(files|tree):(.*)$/s.exec(uri);
    if (!m) return read(uri);
    try {
      return JSON.stringify({ files: await list(m[2]!, m[1] === "tree", disk, allowed, seen) });
    } catch (e) {
      return JSON.stringify({ error: e instanceof Error ? e.message : String(e) });
    }
  };
}

async function list(uri: string, tree: boolean, disk: Disk, allowed: () => Promise<string[]>, seen: FolderRead[]): Promise<Array<[string, string]>> {
  // An escaped slash would hide a `..` from the check below.
  if (!URL.canParse(uri) || /%2f|%5c/i.test(uri)) throw new Error("it is not the address of a folder");
  const folder = new URL(uri).href.replace(/\/*$/, "/");
  // Links resolved, so that one in the project does not lead out of it.
  const real = await disk.realFolder(folder);
  if (real === undefined) throw new Error("there is no such folder");
  const roots = await Promise.all((await allowed()).map((r) => disk.realFolder(r)));
  if (!roots.some((r) => r !== undefined && real.startsWith(r))) {
    throw new Error("it is outside the open workspace and the folders of the stylesheet and the document. Open the folder in VS Code to use it");
  }
  seen.push({ uri: folder, tree });
  const files: Array<[string, string]> = [];
  const walk = async (at: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH) throw new Error(`its folders are nested more than ${MAX_DEPTH} deep`);
    const entries = await disk.listFolder(at);
    if (!entries) throw new Error(depth ? `${at} can't be listed` : "it can't be listed");
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (e.kind === "file") {
        if (files.length === MAX_FILES) throw new Error(`it has more than ${MAX_FILES} files`);
        files.push([e.name, inside(at, e.name)]);
      } else if (e.kind === "folder" && tree) await walk(`${inside(at, e.name)}/`, depth + 1);
    }
  };
  await walk(folder, 0);
  return files;
}
