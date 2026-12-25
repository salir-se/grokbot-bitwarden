// Reviewed content dates, independent of the build clock or download revision.
export const guideDate = "2026-12-25";
export const guideTitles = {
  "/grok-bot-bitwarden": "Using Bitwarden with Grok Bot",
  "/bitwarden-mcp": "Bitwarden MCP tools for Grok Bot",
  "/chrome-extension": "Chrome receiver installation",
  "/how-it-works": "How a browser fill works",
  "/security": "Security and trust boundaries",
  "/setup": "Pair your first browser",
  "/troubleshooting": "Troubleshoot a sign-in",
  "/faq": "Frequently asked questions",
  "/changelog": "Staging changelog",
  "/methodology": "How we check compatibility",
};
export const siteGuides = {
  "/compatibility/docker": "Docker Hub",
  "/compatibility/github": "GitHub",
  "/compatibility/aws": "AWS",
  "/compatibility/google": "Google",
  "/compatibility/okta": "Okta Developer",
  "/compatibility/travis-ci": "Travis CI",
};
export const publicDocuments = ["/", "/compatibility", "/privacy", "/llms.txt"];
export const guidePaths = [...Object.keys(guideTitles), ...Object.keys(siteGuides)];
export const crawlPaths = new Set([
  ...publicDocuments,
  ...guidePaths,
  "/robots.txt",
  "/sitemap.xml",
]);
// Public proof of control. IndexNow fetches this file at the root of the host.
export const publicIndexNowProof = "gbb-salir-one-24a781653d204c89";
