// What the client sends the language server must survive the copy a web
// worker makes of each message (structuredClone). VS Code hands out object
// and array settings as read-only Proxies, which cannot be copied that way.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { initializationOptions, plain, type Setting } from "../src/plain.ts";

/** A read-only Proxy over `value` and everything inside it, as VS Code's settings are. */
function readonly<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  return new Proxy(value as object, {
    get: (target, key) => readonly(Reflect.get(target, key)),
    set: () => {
      throw new TypeError("read-only setting");
    },
  }) as T;
}

test("a Proxy cannot be posted to a worker, so the guard below means something", () => {
  assert.throws(() => structuredClone({ outputSchemas: readonly({ "urn:x": "x.rng" }) }), { name: "DataCloneError" });
});

test("the server's start options can be posted to a web worker", () => {
  const settings: Record<string, unknown> = {
    "xslt.outputSchemas": { "http://www.tei-c.org/ns/1.0": "schemas/tei_all.rng", "urn:x": "x.rng" },
    "odd.source": "odd/project.odd",
    checkDelay: 250,
  };
  const get: Setting = <T,>(key: string, fallback: T) => readonly((key in settings ? settings[key] : fallback) as T);
  const options = initializationOptions(get, { extensionUri: "https://example.test/ext/" });
  assert.deepEqual(structuredClone(options), {
    validation: true,
    fetchRemote: true,
    delay: 250,
    transformTimeout: 60,
    oddSource: "odd/project.odd",
    outputSchemas: { "http://www.tei-c.org/ns/1.0": "schemas/tei_all.rng", "urn:x": "x.rng" },
    inputSchemas: {},
    extensionUri: "https://example.test/ext/",
  });
});

test("plain copies nested settings and leaves undefined alone", () => {
  const saved = readonly({ stylesheet: "a.xsl", parameters: { lang: "en" }, list: [{ n: 1 }] });
  assert.deepEqual(structuredClone(plain(saved)), { stylesheet: "a.xsl", parameters: { lang: "en" }, list: [{ n: 1 }] });
  assert.equal(plain(undefined), undefined);
});

test("both clients build the start options with initializationOptions", () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "client-common.ts"), "utf8");
  assert.match(src, /initializationOptions: initializationOptions\(/);
});
