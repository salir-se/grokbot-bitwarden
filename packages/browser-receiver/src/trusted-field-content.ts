import { isCanonicalUuid, SecretBytes } from "@salir/gbb-common/browser";

import { type FieldSelection, TrustedFields } from "./trusted-fields.ts";

export interface TrustedFieldRuntime {
  readonly id: string;
  getURL(path: string): string;
  readonly onMessage: {
    addListener(
      listener: (
        message: unknown,
        sender: { id?: string; tab?: unknown; url?: string },
        reply: (value: unknown) => void,
      ) => undefined,
    ): void;
  };
}

/** Private extension worker ingress. Neither page messages nor model arguments establish target identity. */
export function installTrustedFieldContent(
  runtime: TrustedFieldRuntime,
  page: Document = document,
  workerPath = "background.js",
): TrustedFields {
  const fields = new TrustedFields(page, Date.now, true);
  runtime.onMessage.addListener((message, sender, reply) => {
    if (
      sender.id !== runtime.id ||
      sender.tab !== undefined ||
      sender.url !== runtime.getURL(workerPath) ||
      !message ||
      typeof message !== "object" ||
      Array.isArray(message)
    )
      return;
    const value = message as Record<string, unknown>;
    if (value.channel !== "gbb-trusted-fields-v1") return;
    try {
      const reviewId = Object.hasOwn(value, "review_id") ? value.review_id : undefined;
      if (
        Object.hasOwn(value, "review_id") &&
        (!isCanonicalUuid(reviewId) || !["discover", "prepare"].includes(String(value.kind)))
      )
        throw new Error("FIELD_REQUEST_REFUSED");
      const keys = Object.keys(value)
        .filter((key) => key !== "review_id")
        .sort()
        .join();
      if (value.kind === "discover" && keys === "channel,kind")
        reply({ ok: true, discovery: fields.discover(reviewId as string | undefined) });
      else if (
        value.kind === "prepare" &&
        keys === "channel,expires_at_ms,kind,operation_id,selection"
      )
        reply({
          ok: true,
          prepared: fields.prepare(
            value.selection as FieldSelection,
            value.operation_id as string,
            value.expires_at_ms as number,
            reviewId as string | undefined,
          ),
        });
      else if (
        value.kind === "cancel" &&
        keys === "channel,kind,operation_id" &&
        typeof value.operation_id === "string"
      ) {
        fields.cancel(value.operation_id);
        reply({ ok: true });
      } else if (
        value.kind === "fill" &&
        keys === "channel,expires_at_ms,kind,operation_id,values" &&
        Number.isSafeInteger(value.expires_at_ms) &&
        typeof value.operation_id === "string" &&
        Array.isArray(value.values) &&
        value.values.length <= 8192 &&
        value.values.every((entry) => Number.isInteger(entry) && entry >= 0 && entry <= 255)
      ) {
        const bytes = Uint8Array.from(value.values);
        value.values.fill(0);
        const secret = SecretBytes.fromBytes(bytes);
        bytes.fill(0);
        // The worker must check live owner authority before dispatch; local deadlines are rechecked per effect.
        reply({
          ok: true,
          fields_filled: fields.fill(
            value.operation_id,
            secret,
            () => true,
            value.expires_at_ms as number,
          ),
        });
      } else throw new Error("FIELD_REQUEST_REFUSED");
    } catch (error) {
      reply({
        ok: false,
        error:
          error instanceof Error && error.message === "FIELD_REQUEST_REFUSED"
            ? "FIELD_REQUEST_REFUSED"
            : "FIELD_INPUT_UNKNOWN",
      });
    }
  });
  return fields;
}
