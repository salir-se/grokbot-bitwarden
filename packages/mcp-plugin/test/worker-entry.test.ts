import { expect, test } from "bun:test";

interface WranglerConfig {
  main: string;
  durable_objects?: { bindings?: Array<{ name: string; class_name: string }> };
  migrations?: Array<{ new_sqlite_classes?: string[] }>;
}

test("the configured Cloudflare entry exposes the request handler and exactly the bound Durable Object classes", async () => {
  // Given: deployment loads the entry named in the package's Wrangler configuration
  const config = Bun.TOML.parse(
    await Bun.file(new URL("../wrangler.toml", import.meta.url)).text(),
  ) as WranglerConfig;

  // When: that module is loaded independently of the library's public exports
  const entry = (await import(new URL(`../${config.main}`, import.meta.url).href)) as Record<
    string,
    unknown
  >;
  const bound = (config.durable_objects?.bindings ?? []).map((binding) => binding.class_name);

  // And: this package binds exactly its access page sessions
  expect(bound).toEqual(["PairingSessionDurableObject"]);

  // Then: every named export is a bound class that a migration creates, so no library
  // constant can be mistaken for a Cloudflare service entrypoint
  expect(Object.keys(entry).sort()).toEqual(["default", ...bound].sort());
  for (const className of bound) {
    expect(typeof entry[className]).toBe("function");
    expect(
      config.migrations?.some((migration) => migration.new_sqlite_classes?.includes(className)),
    ).toBe(true);
  }

  // And: the default export remains the request handler
  const worker = entry.default as { fetch(request: Request): Promise<Response> };
  const response = await worker.fetch(new Request("https://companion.example/health"));
  expect(response.status).toBe(200);
});
