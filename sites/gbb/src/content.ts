/** Public install facts. This module stays free of secrets and of React. */

export const SITE_ORIGIN = "https://gbb.salir.one";

export const MCP_URL = "https://gbb.salir.one/mcp";

export const PAGE_TITLE = "Install Grokbot Bitwarden in Grok Bot";

export const PAGE_DESCRIPTION =
  "Copy the Grok Bot custom connector for the Grokbot Bitwarden companion, and run the version-only CLI on your own machine. The companion does not read a Bitwarden vault.";

export const GROK_CONNECTOR = `1. Open Grok Bot.
2. Choose Connect apps, then Add a custom connector.
3. Enter this connector and leave authentication empty:

Name: Grokbot Bitwarden
Type: Remote HTTPS
Server URL: ${MCP_URL}
Authentication: leave empty

4. Choose Add plugin.
5. Ask Grok Bot to run bitwarden_connection_status.
Expect guidance. This connector does not read a Bitwarden vault.`;

export const CLI_COMMANDS = "bunx @salir/grokbot-bitwarden-cli";

export const CLI_STDOUT = "grokbot-bitwarden-cli 0.1.0";

export const COFFEE_URL = "https://buymeacoffee.com/salir";

export const COFFEE_LABEL = "Buy me a coffee";

export const FAQ = [
  {
    question: "Does this Grok Bot connector read a Bitwarden vault?",
    answer:
      "No. The connector is the Track 2 public companion. Its secretHandling is none. It does not read a Bitwarden vault, and it does not sign a website in.",
  },
  {
    question: "How do I run the CLI on my own machine?",
    answer: `Run \`bunx @salir/grokbot-bitwarden-cli\`. Bun installs that package and runs it. The command prints \`${CLI_STDOUT}\`. It does not unlock Bitwarden.`,
  },
  {
    question: "Is the persistent local CLI available?",
    answer:
      "Not in this build. The selected persistent local CLI would stay available after the webpage closes and would still need a current unlock. The command on this page only prints its version.",
  },
] as const;
