/**
 * Entry point of the access page script. The build script bundles this module, with the
 * pure view-model and the socket glue, into one generated file the page serves from this
 * origin only (packages/mcp-plugin/src/pairing-app.bundle.ts).
 */

import { startPairingPage } from "./socket.ts";

const page = startPairingPage();

/**
 * Integration point the Bitwarden unlock work will call once the vault is unlocked in this
 * browser. It is exposed under a reserved name and wired to no button, so the page offers
 * no way to pretend an unlock today.
 */
const reservedGlobal = globalThis as { __gbbPairingPage?: typeof page };
reservedGlobal.__gbbPairingPage = page;
