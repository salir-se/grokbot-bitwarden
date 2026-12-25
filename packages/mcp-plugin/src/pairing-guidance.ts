/** Shared by the install prompts and MCP. Keep live URLs out of previewable prose. */
export const PAIRING_QR_GUIDANCE =
  "For Bitwarden check-in, show the owner a scannable QR image first. Fetch only qrSvgUrl to display it. This does not claim the invitation. Never fetch, open or preview pageUrl. Even a link preview can claim it before the phone does. Alternatively, generate the QR from pageUrl offline. Never send either URL to a third-party QR service. Only if the QR cannot be displayed or the owner requests a link, show pageUrl privately as inline code with previews disabled.";

export const SUSPENDED_FILL_GUIDANCE =
  "For a requested fill with a paired receiver and a suspended access page, skip bitwarden_browser_accounts. After successful bitwarden_browser_fields discovery, call bitwarden_browser_fill without selection or account_handle before asking the owner to return. Only the request can trigger an enabled phone notification. A status check cannot. While pending, poll with the same idempotency_key and unchanged arguments. Pending does not confirm notification delivery. If notifications are unavailable or the request expires, ask the owner to reopen the existing page and unlock Bitwarden. Never infer approval from a notification.";

export const RECEIVER_GUIDANCE =
  "Before requesting the six-digit code, open Grok Bot Bitwarden Receiver from the Chrome toolbar and verify its popup is ready. Never open popup.html in a tab. If the popup fails to open, resolve that first. A bound result confirms the owner only. For confirmation_required or receiver loss, have the owner Disconnect and reconnect Bitwarden on the existing access page for a fresh code. Reuse the same connection for confirmation and pairing. Do not start a new check-in or call bitwarden_pairing_guide again unless the owner confirms the page is unusable. " +
  SUSPENDED_FILL_GUIDANCE;
