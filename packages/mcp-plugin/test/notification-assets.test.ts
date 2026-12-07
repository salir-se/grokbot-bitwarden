import { expect, test } from "bun:test";

import {
  buildNotificationWorkerScript,
  buildResumeScript,
  NOTIFICATION_OUTPUT,
  renderNotificationBundleModule,
  renderResumeBundleModule,
  RESUME_OUTPUT,
} from "../../../scripts/build-pairing-app.ts";
import { notificationAsset, resumePage } from "../src/notification-assets.ts";

test("the public app icon identifies GBB rather than a text placeholder", async () => {
  // Given: an owner installs the access page or receives its notification.
  // When: the shared public vector icon is requested.
  const icon = await notificationAsset("/pair/icon.svg")!.text();

  // Then: the combined project identity is present without font-dependent initials.
  expect(icon).toContain('data-brand="gbb"');
  expect(icon).not.toContain("<text");
});

test.each([192, 512])("Home Screen icon has a real %ipx PNG and manifest entry", async (size) => {
  // Given: an installer that needs a raster Home Screen icon.
  const path = `/pair/icon-${size}.png`;
  const response = notificationAsset(path);

  // When: the public image and manifest are requested.
  expect(response?.status).toBe(200);
  const bytes = new Uint8Array(await response!.arrayBuffer());
  const manifest = await notificationAsset("/pair/manifest.webmanifest")!.json();

  // Then: the bytes identify a correctly sized PNG, and the manifest names that same image.
  expect(response!.headers.get("content-type")).toBe("image/png");
  expect([...bytes.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  expect(new TextDecoder().decode(bytes.slice(12, 16))).toBe("IHDR");
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(header.getUint32(16)).toBe(size);
  expect(header.getUint32(20)).toBe(size);
  expect(manifest.icons).toContainEqual({
    src: path,
    type: "image/png",
    sizes: `${size}x${size}`,
    purpose: "any",
  });
});

test("public notification assets keep a neutral PWA start and no cache or inline resume code", async () => {
  // Given: public assets can be read without opening an owner room.
  const manifest = notificationAsset("/pair/manifest.webmanifest")!;
  // When: a browser installs or resumes the app.
  const data = await manifest.json();
  const page = await resumePage().text();
  // Then: startup has no private address or prior IndexedDB assumption, and scripts stay same-origin.
  expect(data.start_url).toBe("/pair/resume");
  expect(data.scope).toBe("/pair/");
  expect(page).toContain('src="/pair/resume.js"');
  expect(page).not.toContain("indexedDB");
  expect(page).not.toContain("/pair/s.");
  expect(notificationAsset("/pair/sw.js")!.headers.get("service-worker-allowed")).toBe("/pair/");
  expect(notificationAsset("/pair/resume.css")!.headers.get("cache-control")).toBe("no-store");
  expect(notificationAsset("/pair/icon.svg")!.headers.get("content-type")).toBe("image/svg+xml");
  expect(notificationAsset("/pair/unknown")).toBeNull();
});

test("committed notification and resume scripts match their own source builds", async () => {
  // Given: generated files are served unchanged by the Worker.
  const [worker, resume] = await Promise.all([
    buildNotificationWorkerScript(),
    buildResumeScript(),
  ]);
  // When: the source entrypoints are rebuilt.
  const actual = await Promise.all([
    Bun.file(NOTIFICATION_OUTPUT).text(),
    Bun.file(RESUME_OUTPUT).text(),
  ]);
  // Then: stale service-worker/resume code cannot silently pass qualification.
  expect(actual[0] === renderNotificationBundleModule(worker)).toBe(true);
  expect(actual[1] === renderResumeBundleModule(resume)).toBe(true);
  expect((await notificationAsset("/pair/sw.js")!.text()) === worker).toBe(true);
  expect((await notificationAsset("/pair/resume.js")!.text()) === resume).toBe(true);
});
