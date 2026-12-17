import { hashBytes } from "@salir/gbb-common/browser";

import {
  RECEIVER_RECEIPT_PATH,
  RECEIVER_ZIP_PATH,
  receiverDownloadPaths,
  SITE_ORIGIN,
} from "../../../../sites/gbb/src/content.ts";
import manifest from "../../package.json";

type Read = (url: string, init: RequestInit) => Promise<Response>;

export class DistributionFailure extends Error {
  constructor(
    reason: string,
    readonly temporary = false,
  ) {
    super("STAGING_DISTRIBUTION_" + reason);
  }
}

// A landing page and four separately cached files may roll out at different times.
// Never load a stable alias or follow a redirect to determine what to install.
export async function downloadReceiver(
  sha: string,
  read: Read = fetch,
  pause: (ms: number) => Promise<void> = Bun.sleep,
) {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new DistributionFailure("SOURCE");
  const paths = receiverDownloadPaths(sha);
  async function attempt() {
    const signal = AbortSignal.timeout(6000);
    async function get(path: string) {
      try {
        const response = await read(SITE_ORIGIN + path, {
          redirect: "manual",
          cache: "no-store",
          signal,
        });
        if (response.status !== 200) {
          const status = response.status;
          if (status === 404 || status === 408 || status >= 500)
            throw new DistributionFailure("UNAVAILABLE", true);
          throw new DistributionFailure("HTTP_" + status);
        }
        return new Uint8Array(await response.arrayBuffer());
      } catch (error) {
        if (error instanceof DistributionFailure) throw error;
        throw new DistributionFailure("NETWORK", true);
      }
    }
    const homepage = new TextDecoder().decode(await get("/"));
    if (
      ![paths.zipPath, paths.receiptPath].every((path) => homepage.includes('href="' + path + '"'))
    )
      throw new DistributionFailure("LINKS", true);

    const receipt = await get(paths.receiptPath);
    let distribution;
    try {
      distribution = JSON.parse(new TextDecoder().decode(receipt));
    } catch {
      throw new DistributionFailure("RECEIPT");
    }
    if (distribution?.source_sha !== sha) throw new DistributionFailure("SOURCE");
    if (distribution.service_origin !== SITE_ORIGIN) throw new DistributionFailure("ORIGIN");
    if (
      distribution.version !== manifest.version ||
      distribution.zip_filename !== paths.zipFilename ||
      distribution.receipt_filename !== paths.receiptFilename ||
      !distribution.resources ||
      typeof distribution.resources !== "object" ||
      Array.isArray(distribution.resources) ||
      !Object.hasOwn(distribution.resources, "manifest.json")
    )
      throw new DistributionFailure("RECEIPT");

    const bytes = await get(paths.zipPath);
    if (hashBytes(bytes) !== distribution.zip_sha256) throw new DistributionFailure("ZIP_HASH");
    const [aliasZip, aliasReceipt] = await Promise.all([
      get(RECEIVER_ZIP_PATH),
      get(RECEIVER_RECEIPT_PATH),
    ]);
    if (hashBytes(aliasZip) !== distribution.zip_sha256)
      throw new DistributionFailure("ALIAS_ZIP", true);
    if (hashBytes(aliasReceipt) !== hashBytes(receipt))
      throw new DistributionFailure("ALIAS_RECEIPT", true);
    return { bytes, distribution };
  }
  for (let n = 1; ; n++) {
    try {
      return await attempt();
    } catch (error) {
      if (!(error instanceof DistributionFailure) || !error.temporary || n === 4) throw error;
      await pause(2500);
    }
  }
}
