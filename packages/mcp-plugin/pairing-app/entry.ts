/**
 * Entry point of the access page script. The build script bundles this module, with the
 * pure view-model, the socket glue and the unlock form, into one generated file the page
 * serves from this origin only (packages/mcp-plugin/src/pairing-app.bundle.ts).
 */

import { wireNotifications } from "./notifications.ts";
import { startPairingPage } from "./socket.ts";
import { wireUnlockUi } from "./unlock/ui.ts";

const page = startPairingPage();

/**
 * The unlock form: signs the owner into Bitwarden through the narrow relay, derives the
 * keys in the page worker, and keeps everything in this page's memory until Lock,
 * Disconnect or the page closing wipes it.
 */
wireUnlockUi(page);
wireNotifications(page);

/**
 * Integration point the Bitwarden unlock flow calls once the vault is unlocked in this
 * browser; the room stores only the short masked label it is given.
 */
const reservedGlobal = globalThis as { __gbbPairingPage?: typeof page };
reservedGlobal.__gbbPairingPage = page;
