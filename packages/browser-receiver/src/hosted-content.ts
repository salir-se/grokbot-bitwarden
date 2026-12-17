import { installPanelChecks } from "./apple-panel-content.ts";
import { installFieldPreview } from "./field-preview.ts";
import { installHostedTeachingContent } from "./hosted-teaching-content.ts";
import { installTrustedFieldContent, type TrustedFieldRuntime } from "./trusted-field-content.ts";

const runtime = (globalThis as unknown as { chrome?: { runtime?: TrustedFieldRuntime } }).chrome
  ?.runtime;
if (runtime) {
  installPanelChecks(runtime, document);
  installFieldPreview(runtime, document);
  const fields = installTrustedFieldContent(runtime);
  installHostedTeachingContent(runtime, document, "background.js", Date.now, fields);
}
