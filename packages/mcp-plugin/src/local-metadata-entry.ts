import {
  type LocalMetadataAdapterHandle,
  parseLocalMetadataAdapterConfig,
  startLocalMetadataAdapter,
} from "./local-metadata-adapter.ts";

export function runLocalMetadataCli(
  env: Readonly<Record<string, string | undefined>> = process.env,
): LocalMetadataAdapterHandle {
  const config = parseLocalMetadataAdapterConfig(env);
  return startLocalMetadataAdapter(config);
}

if (import.meta.main) {
  try {
    const handle = runLocalMetadataCli(process.env);
    process.stdout.write(
      `${JSON.stringify({
        ok: true,
        service: "local-metadata-adapter",
        host: handle.host,
        port: handle.port,
        secretHandling: "none",
      })}\n`,
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to start local metadata adapter";
    process.stderr.write(`${JSON.stringify({ ok: false, error: message })}\n`);
    process.exit(1);
  }
}
