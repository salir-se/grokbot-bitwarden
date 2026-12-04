/** Public install facts. This module stays free of secrets and of React. */

export const SITE_ORIGIN = "https://gbb.salir.one";
export const MCP_URL = "https://gbb.salir.one/mcp";
export const PAGE_TITLE = "Install Grokbot Bitwarden in Grok Bot";
export const PAGE_DESCRIPTION =
  "Copy a setup prompt into Grok Bot, connect the companion and control approvals on your own access page. Read how browser-local unlock works, what you must trust and why the planned local CLI may suit longer tasks. Website autofill and persistent CLI access are not available in this build.";

export const GROK_CONNECTOR = `Set up Grokbot Bitwarden for me.

1. Configure the connector yourself using your available app-settings or browser controls. Use Connect apps → Add a custom connector with these settings:
Name: Grokbot Bitwarden
Type: Remote HTTPS
Server URL: ${MCP_URL}
Authentication: leave empty
Then choose Add plugin. If you cannot change those settings yourself, explain the minimum manual step I need to complete, then continue when I have done it.

2. Once the connector is available, perform a Bitwarden check-in. Show me the returned QR code or short-lived access link so I can open it on my phone or another trusted browser outside your browser. The link expires in three minutes if unopened; obtain a new one if needed. Do not repeat the long-term access-page address in chat.

3. Ask me to unlock Bitwarden: choose the region, enter my account e-mail and master password on my access page, and enter a code there if Bitwarden asks. The keys stay in that browser. Never ask me to paste a master password, API key or session key into chat, and never open or unlock my vault in your browser.

4. Ask me for the six-digit code shown after unlocking, then confirm the connection through the connector. Report success only when it is confirmed. The page then says: Access active while this page is connected. Remind me to leave the page open. Choose Disconnect on the page to withdraw access.

5. Check the actual available tools before offering to use a login. This build records Approve or Deny decisions only; it does not fill a login into a website. Do not claim that approval means I am signed in, and do not install a full-vault password-manager extension in your browser as a workaround.

The companion has secretHandling none: it never receives your master password, a vault key, or a vault item, and does not read a Bitwarden vault.`;

export const CLI_COMMANDS = "bunx @salir/grokbot-bitwarden-cli";
export const CLI_STDOUT = "grokbot-bitwarden-cli 0.1.0";
export const COFFEE_URL = "https://buymeacoffee.com/salir";
export const COFFEE_LABEL = "Buy me a coffee";

/** Goals of the selected local-source design, not capabilities of the version-check package. */
export const CLI_REASONS = [
  {
    title: "Keep longer tasks running",
    detail:
      "The planned local source can stay online after you close the access-page tab, while its machine is awake, connected and its vault is unlocked. Persistent availability does not mean permanent access.",
  },
  {
    title: "Control the process yourself",
    detail:
      "Choose when your local source starts and stops. Ending it withdraws permission for further credential use; existing website sessions need separate logout or revocation.",
  },
  {
    title: "Keep unlock on your own machine",
    detail:
      "Local mode is intended to keep vault unlock in a local client rather than a hosted webpage. You still need to trust the client and its updates; a qualified local unlock integration is not available here yet.",
  },
  {
    title: "Use a hardware cutoff",
    detail:
      "A planned native companion can require your registered USB YubiKey to remain attached. Removal must end authorization. Desktop and phone USB paths need separate implementation and physical-device testing.",
  },
  {
    title: "Fit your operating workflow",
    detail:
      "Manage the source with your own service tools and inspect connection status without putting secrets in logs. Local automation must preserve the approval rules for every credential release.",
  },
] as const;

export const FAQ = [
  {
    question: "Why should I trust this page?",
    answer:
      "This is an independent integration, not an official Bitwarden login page. Browser-local decryption and no-storage rules reduce exposure, but you still trust the JavaScript we serve and its updates with your unlocked vault. Review the source and security model before using it. Automated tests are evidence of behavior, not an independent security audit.",
  },
  {
    question: "Where do my master password and vault keys go?",
    answer:
      "The access page uses them in memory on your device. They are not sent to Grok Bot or included in the cloud relay requests. The relay does handle the derived login credential, Bitwarden session tokens and encrypted vault responses; it must not store or log them. Disconnect locks the page and clears its owned secret buffers and references. Our page code remains part of what you must trust.",
  },
  {
    question: "Does this Grok Bot connector read a Bitwarden vault?",
    answer:
      "No. The companion does not read a Bitwarden vault. Your access page is the vault client, on your own device. Grok Bot learns your approval decision only. An allowance can skip the decision prompt, but does not release a credential or sign you in.",
  },
  {
    question: "Can Grok Bot sign me in to a website?",
    answer:
      "Not in this build. The request appears there for you to Approve or Deny. Grok Bot learns only your decision, cannot put the login into a page and never receives the password. Protected extension filling still requires a trusted browser-host integration; installing an extension alone does not establish that protection.",
  },
  {
    question: "What does Disconnect stop?",
    answer:
      "It locks this access page, ends its account connection and clears the connection approvals and allowances. Reconnecting requires a fresh unlock and verification. It cannot undo a completed website sign-in. A physical-key kill switch is planned for desktop USB and phone USB; removal monitoring and a measured remote cutoff are not implemented yet.",
  },
  {
    question: "Can an API key replace my master password?",
    answer:
      "A personal Bitwarden API key authenticates an account in the official CLI, but does not itself decrypt its vault. A separate local unlock is still needed. Current official client code also describes desktop biometric unlock. Our page does not support API-key, biometric or passkey unlock yet. Never paste an API key or an unlocked CLI session key into Grok Bot.",
  },
  {
    question: "Why are self-hosted servers unavailable?",
    answer:
      "The deployed page only connects through a relay with fixed Bitwarden Cloud US/EU destinations. It cannot forward to a custom server. Self-hosted support needs an owner-configured direct connection or local companion, with server identity, HTTPS and browser-origin permissions checked. Docker Vaultwarden tests already verify password compatibility, but self-hosted servers are not supported in this build.",
  },
  {
    question: "Which Bitwarden accounts work on the access page?",
    answer:
      "Bitwarden Cloud in the US or EU region, with a classic account. Authenticator-app and e-mail second factors and the e-mailed new-device code are accepted. Single sign-on, other second factors and organisation items are refused with a plain message; self-hosted servers are not supported in this build.",
  },
  {
    question: "How do I run the CLI on my own machine?",
    answer: `Run ${CLI_COMMANDS}. Bun installs that package and runs it. The command prints ${CLI_STDOUT} and does not unlock Bitwarden. It is an optional package check, not a way to enable persistent access.`,
  },
  {
    question: "Is the persistent local CLI available?",
    answer:
      "Not in this build. The five local-mode benefits above describe the intended design. The current command only prints its version. A future local source must still be online, unlocked and authorized; it cannot grant permanent or unrestricted vault access.",
  },
] as const;
