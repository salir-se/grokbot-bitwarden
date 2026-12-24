/** Shared by the install prompts and MCP. Keep live URLs out of previewable prose. */
export const PAIRING_QR_GUIDANCE =
  "For Bitwarden check-in, show the owner a scannable QR image first. Fetch only qrSvgUrl to display it. This does not claim the invitation. Never fetch, open or preview pageUrl. Even a link preview can claim it before the phone does. Alternatively, generate the QR from pageUrl offline. Never send either URL to a third-party QR service. Only if the QR cannot be displayed or the owner requests a link, show pageUrl privately as inline code with previews disabled.";
