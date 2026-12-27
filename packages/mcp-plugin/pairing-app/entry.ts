/**
 * Entry point of the access page script. The build script bundles this module, with the
 * pure view-model, the socket glue and the unlock form, into one generated file the page
 * serves from this origin only (packages/mcp-plugin/src/pairing-app.bundle.ts).
 */

import { wireAccessLog } from "./access-log.ts";
import { wireHostedOwner } from "./hosted-owner.ts";
import { mountMobileWorkspace } from "./mobile.ts";
import { wireNotifications } from "./notifications.ts";
import { startPairingPage } from "./socket.ts";
import { wireUnlockUi } from "./unlock/ui.ts";

if (document.getElementById("unlock")) startAccessPage();
else {
  // Expired pages can export retained metadata without opening a socket or vault.
  let storage: Storage | undefined;
  try {
    storage = window.sessionStorage;
  } catch {
    /* The in-memory fallback stays downloadable. */
  }
  wireAccessLog(window, storage, location.pathname);
}

function startAccessPage() {
  mountMobileWorkspace();
  const page = startPairingPage();

  /**
   * The unlock form: signs the owner into Bitwarden through the narrow relay, derives the
   * keys in the page worker, and keeps everything in this page's memory until Lock,
   * Disconnect or the page closing wipes it.
   */
  const vault = wireUnlockUi(page);
  wireNotifications(page);
  wireHostedOwner(page, vault);

  /**
   * Integration point the Bitwarden unlock flow calls once the vault is unlocked in this
   * browser; the room stores only the short masked label it is given.
   */
  const publicPage = {
    notifyBitwardenUnlocked: page.notifyBitwardenUnlocked,
    notifyBitwardenLocked: page.notifyBitwardenLocked,
    canConnect: page.canConnect,
    disconnectBitwarden: page.disconnectBitwarden,
    accountRevision: page.accountRevision,
    focusRequest: page.focusRequest,
    onAccountReset: page.onAccountReset,
    onState: page.onState,
    stop: page.stop,
  };
  const reservedGlobal = globalThis as { __gbbPairingPage?: typeof publicPage };
  reservedGlobal.__gbbPairingPage = publicPage;
}
