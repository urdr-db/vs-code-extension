// What the desktop client (client.ts) and the web client (client-web.ts)
// share: the documents served and the settings passed to the server.
import * as vscode from "vscode";
import type { BaseLanguageClient, LanguageClientOptions } from "vscode-languageclient";
import { initializationOptions } from "./plain.ts";

export function clientOptions(extra: Record<string, unknown>): LanguageClientOptions {
  const config = vscode.workspace.getConfiguration("urdr");
  return {
    documentSelector: [{ language: "xml" }, { language: "xsl" }, { language: "xquery" }],
    synchronize: { configurationSection: "urdr" },
    initializationOptions: initializationOptions((key, fallback) => config.get(key, fallback), extra),
  };
}

/** Answers what the server asks of the workspace. */
export function answerRequests(client: BaseLanguageClient): void {
  // Its stylesheets, among which the server looks for those that include
  // or import another.
  client.onRequest("urdr/stylesheets", async () => {
    const found = await vscode.workspace.findFiles("**/*.{xsl,xslt}", "**/node_modules/**", 2000);
    return found.map((uri) => uri.toString());
  });
}
