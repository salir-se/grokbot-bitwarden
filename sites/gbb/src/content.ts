import receiverManifest from "../../../packages/browser-receiver/package.json";
import {
  PAIRING_QR_GUIDANCE,
  ROUTINE_GUIDANCE,
  SUSPENDED_FILL_GUIDANCE,
} from "../../../packages/mcp-plugin/src/pairing-guidance.ts";

/** Public install facts. This module stays free of secrets and of React. */

export const SITE_ORIGIN = "https://gbb.salir.one";
export const SOURCE_URL = "https://github.com/salir-se/grokbot-bitwarden";
export const MCP_URL = "https://gbb.salir.one/mcp";
/** The receiver's Chrome Web Store item. Release · 2c updates this same item. */
export const WEB_STORE_ITEM_ID = "nnladafkbldkdndnelahofmgkdcldipd";
export const WEB_STORE_URL = `https://chromewebstore.google.com/detail/grok-bot-bitwarden-receiv/${WEB_STORE_ITEM_ID}`;
export const PAGE_TITLE = "Connect Grok Bot to Bitwarden";
export const PAGE_DESCRIPTION =
  "Copy a setup prompt into Grok Bot, connect the companion and control approvals on your own access page. Read how browser-local unlock works, what you must trust and why the planned local CLI may suit longer tasks. Website autofill and persistent CLI access are not available in this build.";
/** Link previews (X, Teams, Slack, messengers) show this whole; true for both builds. */
export const SOCIAL_DESCRIPTION =
  "Connect Grok Bot to Bitwarden and keep every decision: unlock on your own device and approve each request. Open source.";
export const SOCIAL_IMAGE_ALT =
  "Grok Bot / Bitwarden: Give your agent access. Keep the decisions. gbb.salir.one, open source on GitHub.";
export const STAGING_PAGE_DESCRIPTION =
  "Install the staging Chrome receiver, bind it with one six-digit confirmation, and approve encrypted login, password or TOTP input from your own Bitwarden access page. The agent browser runtime is trusted; website passkeys and persistent CLI access remain unavailable.";

export const SIGN_IN_DEMOS = [
  {
    id: "_19ALsM28sg",
    poster: "four-characters-preview.webp",
    title: "Four Characters",
    topic: "Two-factor sign-in",
    duration: "1:31",
    description:
      "Is the final build on Docker Hub? Watch Grok Bot check a private repository while you approve the login and then the one-time code.",
  },
  {
    id: "sGkMVsOgnBw",
    poster: "invoice-preview.webp",
    title: "Did I pay that invoice?",
    topic: "Field recognition",
    duration: "1:52",
    description:
      "The supplier calls your username “Member ID.” Watch Grok Bot point out the field, then see why the extension still waits for your approval before filling it.",
  },
] as const;

export const GROK_CONNECTOR = `Set up Grok Bot Bitwarden for me.

1. Configure the connector yourself using your available app-settings or browser controls. Use Connect apps → Add a custom connector with these settings:
Name: Grok Bot Bitwarden
Type: Remote HTTPS
Server URL: ${MCP_URL}
Authentication: leave empty
Then choose Add plugin. If you cannot change those settings yourself, explain the minimum manual step I need to complete, then continue when I have done it.

2. Once the connector is available, perform a Bitwarden check-in. ${PAIRING_QR_GUIDANCE} I will open it on my phone or another trusted device outside your browser. The link expires in three minutes if unopened; obtain a new one if needed. Do not repeat the long-term access-page address in chat.

3. Ask me to unlock Bitwarden: choose the region, enter my account e-mail and master password on my access page, and enter a code there if Bitwarden asks. The keys stay in that browser. Never ask me to paste a master password, API key or session key into chat, and never open or unlock my vault in your browser.

4. Ask me for the six-digit code shown after unlocking, then confirm the connection through the connector. Report success only when it is confirmed. The page then says: Access active while this page is connected. Remind me to leave the page open. Choose Disconnect on the page to withdraw access.

5. Check the actual available tools before offering to use a login. This build records Approve or Deny decisions only; it does not fill a login into a website. Do not claim that approval means I am signed in, and do not install a full-vault password-manager extension in your browser as a workaround.

The companion has secretHandling none: it never receives your master password, a vault key, or a vault item, and does not read a Bitwarden vault.`;

export const RECEIVER_ZIP_PATH = "/downloads/gbb-trusted-receiver.zip";
export const RECEIVER_RECEIPT_PATH = "/downloads/gbb-trusted-receiver.receipt.json";
/** Immutable names identify a particular archive; stable aliases remain valid for older setup links. */
export function receiverDownloadPaths(sourceSha: string) {
  if (!/^[a-f0-9]{40}$/.test(sourceSha)) throw new Error("INVALID_RECEIVER_SOURCE");
  const name = `gbb-trusted-receiver-v${receiverManifest.version}-${sourceSha.slice(0, 8)}`;
  return {
    zipPath: `/downloads/${name}.zip`,
    receiptPath: `/downloads/${name}.receipt.json`,
    zipFilename: `${name}.zip`,
    receiptFilename: `${name}.receipt.json`,
  };
}

export function stagingGrokConnector(sourceSha = ""): string {
  const paths = sourceSha
    ? receiverDownloadPaths(sourceSha)
    : { zipPath: RECEIVER_ZIP_PATH, receiptPath: RECEIVER_RECEIPT_PATH };
  return `Set up the staging Grok Bot Bitwarden connector and its Chrome receiver for me.

1. Configure the connector yourself using Connect apps → Add a custom connector: Name Grok Bot Bitwarden; Type Remote HTTPS; Server URL ${MCP_URL}; Authentication leave empty; then Add plugin. Check the actual tool catalog for bitwarden_browser_pair, bitwarden_browser_fields, bitwarden_browser_accounts and bitwarden_browser_fill before claiming this flow is available.

2. Use a dedicated agent browser profile in your own browser, not mine, and install our receiver there from one of these two links, never both. If an unpacked copy is already installed, keep it and update it from the ZIP:
- Chrome Web Store installation page (use this first): ${WEB_STORE_URL}
- Downloadable ZIP file (if the store is blocked or I ask for the newest build): ${SITE_ORIGIN}${paths.zipPath}

For the Chrome Web Store: open the page and choose Add to Chrome. If it is already installed, use the Check for updates button in its popup. Chrome manages its updates. Google reviews each release, so the store version can be older than the ZIP; that is not an error while it is at least minimum_version in ${SITE_ORIGIN}${paths.receiptPath}. Never replace a store installation with an unpacked copy.

For the ZIP: download it and its receipt from ${SITE_ORIGIN}${paths.receiptPath}. Check the ZIP SHA-256 against zip_sha256 in the receipt and retain version, source_sha and zip_filename. Compare the installed build shown in the receiver popup (also manifest.version_name) with the published receipt's version and first eight source_sha characters. If missing, extract the ZIP into a dedicated folder, open chrome://extensions, enable Developer mode, choose Load unpacked and select the folder containing manifest.json. If an unpacked build is outdated, replace the contents of the unpacked extension folder with this verified build, then press Reload on its chrome://extensions card and verify the installed build again. Unpacked extensions do not update automatically. A download alone does not install or reload it. Reloading discards its temporary connection: continue with a fresh six-digit confirmation.

Either way, this is our receiver, not the full-vault Bitwarden extension. If Chrome blocks this step, report the exact installation step that needs help.

3. Perform a Bitwarden check-in. ${PAIRING_QR_GUIDANCE} The invitation expires in three minutes. I open it on my phone outside your browser and unlock Bitwarden there. Never open my vault in your browser or ask me to paste a master password, vault key, API key, password or TOTP seed into chat. Confirm the connection with the six-digit code from my access page. Do not repeat the long-term access-page address in chat.

4. Immediately call bitwarden_browser_pair with that connection handle and enter the returned invitation in the receiver popup. The six-digit code authorizes one browser enrollment; the extension and my page finish binding automatically. Do not ask me to compare fingerprints or approve the browser again. The enrollment window ends 120 seconds after code acceptance; retries keep the same invitation and deadline. Wait for the extension to report ready. If confirmation_required is returned, ask me to Disconnect and reconnect Bitwarden for a fresh code, then repeat this step.

   ${ROUTINE_GUIDANCE}

5. Navigate to the actual HTTPS login page and call bitwarden_browser_fields. Select only the returned temporary opaque field handles and appropriate username, password or totp roles. This release supports unambiguous supported inputs, open shadow roots and visible same-origin frames; cross-origin frames and website passkeys are unavailable. If it returns human_check, never solve or reload the check: ask me to complete it in the hosted browser, then discover again.

6. ${SUSPENDED_FILL_GUIDANCE} For an active page, call bitwarden_browser_accounts with the connection handle and website origin to list available accounts. Use only its opaque account_handle, safe label and fields_available metadata; no credential values are returned. Default labels are Account 1, Account 2 and so on unless I explicitly share a non-secret label. If multiple accounts are ambiguous, ask me which account to use; never pick randomly. Pass the selected account_handle to bitwarden_browser_fill, initially WITHOUT selection, with the destination origin, appropriate mode and a fresh UUID idempotency_key. An active owner-granted allowance permits automatic input while Bitwarden remains unlocked; otherwise ask me for Allow fill on my access page. Earlier decision-only allowances must be enabled again once after this upgrade before they can permit input. A notification informs me of automatic use; it does not authorize anything itself. Poll with the same idempotency_key. When ready, refresh bitwarden_browser_fields, choose the new handles and call bitwarden_browser_fill again with selection, the original account_handle if supplied and the same idempotency_key. Use login for username+password together, or username, password or totp for an individual step. Never set or extend an allowance yourself.

7. Credentials are encrypted directly to the receiver and inserted by the extension. Never read, print, extract or repeat credential values into chat or tool arguments. Filled means input only: submit through ordinary browser controls and verify sign-in separately. Never automatically repeat input_unknown with a new key. For needs_fields, refresh field discovery. Receiver restart, reset or lost connection requires a fresh six-digit confirmation; never reuse an old enrollment authority.

8. Before filling, remind me to enable 24-hour cleanup on my access page for the dedicated browser. For single sign-on, keep the application tab active while I separately add its HTTPS origin. When the task is done, call bitwarden_browser_cleanup for each managed website using the connection, exact website origin and a fresh UUID idempotency_key. Retry with the same key while pending. Only cleared confirms local removal. Tell me if cleanup is unavailable, failed or the website is unmanaged. Never promise server-side logout.

I trust the agent browser runtime and destination website with filled values. Our MCP replies contain only status and field metadata; this profile does not hide DOM values from that trusted runtime. The master password and vault keys remain on my device.`;
}

export const STAGING_GROK_CONNECTOR = stagingGrokConnector();

export const CLI_COMMANDS = "bunx @salir/grokbot-bitwarden-cli";
export const CLI_STDOUT = "grokbot-bitwarden-cli 0.1.0";
export const COFFEE_URL = "https://buymeacoffee.com/salir";
export const COFFEE_LABEL = "Buy me a fika";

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
      "Not in this build. The five local-mode benefits on the install page describe the intended design. The current command only prints its version. A future local source must still be online, unlocked and authorized; it cannot grant permanent or unrestricted vault access.",
  },
] as const;

const hostedAnswers = FAQ.map((item) => {
  if (item.question === "Does this Grok Bot connector read a Bitwarden vault?")
    return {
      ...item,
      answer:
        "The MCP connector does not read your vault or return credentials. Your own access page decrypts the selected login and encrypts the approved fields to the paired Chrome receiver. The owner selects which account to use through opaque handles and safe labels. An active owner-granted allowance permits automatic input while Bitwarden remains unlocked; otherwise each fill needs local Allow fill. Earlier decision-only allowances must be enabled again once after upgrading. Notifications inform the owner of automatic use; they do not authorize it.",
    };
  if (item.question === "Can Grok Bot sign me in to a website?")
    return {
      ...item,
      answer:
        "Staging supports approved username, password and TOTP input through our Chrome receiver. One six-digit confirmation authorizes its automatic browser binding; the owner controls per-fill approval or an active allowance while Bitwarden remains unlocked. Filled does not mean signed in; Grok Bot must submit and verify separately. You trust the hosted control plane, browser runtime and destination website. Cross-origin frames and website passkeys are unavailable.",
    };
  return item;
});

export const STAGING_FAQ = [
  ...hostedAnswers,
  {
    question: "Where do I install the Chrome receiver?",
    answer:
      "Install it in the dedicated Chrome profile controlled by Grok Bot. Open the Bitwarden access page separately on your own device.",
  },
  {
    question: "Does a six-digit check-in code approve all logins?",
    answer:
      "No. It authorizes browser pairing. You still control each eligible fill through the access page or an allowance you explicitly enable.",
  },
  {
    question: "Why does the access page say connected while the receiver is offline?",
    answer:
      "The page and browser have separate connections. Check the receiver toolbar popup. A lost pairing requires fresh confirmation on the existing access page.",
  },
  {
    question: "Does a filled password mean I am signed in?",
    answer:
      "No. The site may still need a submission, another factor or a human check. Verify the signed-in account on the destination.",
  },
  {
    question: "Do I need a webhook to approve a fill?",
    answer:
      "No. During an active task Grok Bot can check the same operation for your decision. Background monitoring depends on the client and cannot guarantee an idle bot will resume.",
  },
  {
    question: "Which is newer, the store receiver or the ZIP?",
    answer:
      "Compare the build revisions. A staging ZIP can change before a store update arrives, even if both show the same version. Use one installation at a time.",
  },
];
