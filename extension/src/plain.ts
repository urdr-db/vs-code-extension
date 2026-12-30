// Settings as plain data. VS Code hands out an object or array setting as
// a read-only Proxy. A Node server gets its messages as JSON, so that goes
// unnoticed there, but in VS Code for the Web the client posts each message
// to the server's web worker, and a Proxy cannot be copied that way: the
// server then fails to start ("#<Object> could not be cloned"). Everything
// taken from the settings goes through `plain` before it is sent.

/** A copy of `value` holding only JSON data: objects, arrays, strings, numbers, booleans and null. */
export function plain<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

/** Reads one setting, as `WorkspaceConfiguration.get` does. */
export type Setting = <T>(key: string, fallback: T) => T;

/** The options the language server starts with, from the `urdr` settings and `extra`. */
export function initializationOptions(get: Setting, extra: Record<string, unknown>): Record<string, unknown> {
  return plain({
    validation: get<boolean>("validation.enabled", true),
    fetchRemote: get<boolean>("validation.fetchRemoteSchemas", true),
    delay: get<number>("checkDelay", 400),
    transformTimeout: get<number>("transform.timeout", 60),
    oddSource: get<string>("odd.source", ""),
    outputSchemas: get<Record<string, string>>("xslt.outputSchemas", {}),
    inputSchemas: get<Record<string, string>>("xslt.inputSchemas", {}),
    ...extra,
  });
}
