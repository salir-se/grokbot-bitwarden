/** Public install facts. This module stays free of secrets and of React. */

export const SITE_ORIGIN = "https://gbb.salir.one";

export const MCP_URL = "https://gbb.salir.one/mcp";

export const PAGE_TITLE = "Install Grokbot Bitwarden in Grok Bot";

export const PAGE_DESCRIPTION =
  "Copy the Grok Bot custom connector for the Grokbot Bitwarden companion, ask Grok Bot for a Bitwarden check-in, unlock Bitwarden on your access page and approve Grok Bot with a six-digit code. The companion does not read a Bitwarden vault, and the CLI on this page only prints its version.";

export const GROK_CONNECTOR = `1. Open Grok Bot.
2. Choose Connect apps, then Add a custom connector.
3. Enter this connector and leave authentication empty:

Name: Grokbot Bitwarden
Type: Remote HTTPS
Server URL: ${MCP_URL}
Authentication: leave empty

4. Choose Add plugin.
5. Ask Grok Bot for a Bitwarden check-in. It shows a QR code and a link for your access page. Scan the code or open the link in a phone or another browser outside Grok Bot. The link expires in three minutes if you do not open it; ask again for a new one. Do not repeat the page address in chat.
6. On the page, unlock Bitwarden: choose the region, then enter your account e-mail and master password, and a code if Bitwarden asks for one. The keys stay in that browser.
7. Press Approve Grok Bot and read the six-digit code to Grok Bot. When it confirms, the page says: Access active while this page is connected.
8. Leave the page open while Grok Bot works. Choose Disconnect on the page to withdraw access.

This connector never receives your master password, a vault key, or a vault item, and it does not fill a login into a website. It does not read a Bitwarden vault.`;

export const CLI_COMMANDS = "bunx @salir/grokbot-bitwarden-cli";

export const CLI_STDOUT = "grokbot-bitwarden-cli 0.1.0";

export const COFFEE_URL = "https://buymeacoffee.com/salir";

export const COFFEE_LABEL = "Buy me a coffee";

export const FAQ = [
  {
    question: "Does this Grok Bot connector read a Bitwarden vault?",
    answer:
      "No. The connector is the Track 2 public companion. Its secretHandling is none. It does not read a Bitwarden vault, and it does not sign a website in. You unlock Bitwarden on the access page yourself; the keys stay in your browser and are never shared with Grok Bot.",
  },
  {
    question: "Can Grok Bot sign me in to a website?",
    answer:
      "Not in this build. When Grok Bot needs a website login, it asks your access page. The request appears there for you to Approve or Deny, and Grok Bot learns only your decision. It never receives the password and cannot put the login into a page, so you sign in on the website yourself.",
  },
  {
    question: "Which Bitwarden accounts work on the access page?",
    answer:
      "Bitwarden Cloud in the US or EU region, with a classic account. Authenticator-app and e-mail second factors and the e-mailed new-device code are accepted. Single sign-on, other second factors and organisation items are refused with a plain message, and self-hosted servers are not supported in this build.",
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
