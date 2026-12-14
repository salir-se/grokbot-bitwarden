import { installHostedTeachingContent } from "./hosted-teaching-content.ts";
import { installTrustedFieldContent, type TrustedFieldRuntime } from "./trusted-field-content.ts";

const runtime = (globalThis as unknown as { chrome?: { runtime?: TrustedFieldRuntime } }).chrome
  ?.runtime;
if (runtime) {
  installTrustedFieldContent(runtime);
  installHostedTeachingContent(runtime);
}
