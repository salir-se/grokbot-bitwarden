import { readFileSync } from "node:fs";

const manifest = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

/** Non-secret identity of the published MCP companion. */
export function mcpCompanionDescriptor() {
  return Object.freeze({
    kind: "mcp",
    name: "@salir/grokbot-bitwarden-mcp",
    version: manifest.version,
    companion: "bitwarden",
    secretHandling: "none",
  });
}
