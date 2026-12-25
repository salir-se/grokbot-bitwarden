/**
 * Websites that ask automated tools to stay away from their sign-in page. No command in this
 * repository opens them. A person can check one in an ordinary browser. Read the site's robots
 * file and terms before adding or removing an entry.
 */
export const closedSites = [
  // "The use of robots or other automated means to access the eBay site without the express
  // permission of eBay is strictly prohibited." Read on 24 December 2026.
  { site: "eBay", robots: "https://signin.ebay.com/robots.txt" },
  // Disallows every path for every robot. Read on 24 December 2026.
  { site: "Reddit", robots: "https://www.reddit.com/robots.txt" },
] as const;

export function closedToAutomation(site: string): boolean {
  return closedSites.some((entry) => entry.site === site);
}
