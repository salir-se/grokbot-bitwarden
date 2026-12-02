import { expect, test } from "bun:test";

test("the configured Cloudflare entry exposes only a request handler", async () => {
  // Given: deployment loads the entry named in the package's Wrangler configuration.
  const config = Bun.TOML.parse(
    await Bun.file(new URL("../wrangler.toml", import.meta.url)).text(),
  ) as { main: string };

  // When: that module is loaded independently of the library's public exports.
  const entry = await import(new URL(`../${config.main}`, import.meta.url).href);

  // Then: library constants cannot be mistaken for Cloudflare service entrypoints.
  expect(Object.keys(entry)).toEqual(["default"]);
  const response = await entry.default.fetch(new Request("https://companion.example/health"));
  expect(response.status).toBe(200);
});
