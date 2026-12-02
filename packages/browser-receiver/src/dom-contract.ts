import type {
  FillBinding,
  FillReceiptBody,
  FillTarget,
  PreparedFillBody,
  SecretBytes,
} from "@salir/gbb-common/browser";

/** Receiver-internal only. This secret-bearing port must never become a host or public API. */
export interface ReceiverDomPort {
  /** Management-only, before the owned tab's first navigation; retained until actual tab destruction. */
  fence(tabId: number, origin: string): Promise<void>;
  /** Read-only bounded selection of the one safe same-origin frame; focus is separately verified before preparation. */
  selectTarget(tabId: number, origin: string): Promise<FillTarget>;
  /** Inspect only the pinned document; no credential input is permitted during preparation. */
  prepare(
    binding: FillBinding,
    signal: AbortSignal,
  ): Promise<Pick<PreparedFillBody, "stage" | "fields">>;
  /** Recheck authorize and the document before each effect; always attempt owned-field cleanup. */
  execute(
    prepared: PreparedFillBody,
    credential: SecretBytes,
    authorize: () => boolean,
    signal: AbortSignal,
  ): Promise<FillReceiptBody>;
  /** Retry only DOM clearing. This operation never types or submits again. */
  cleanup(operationId: string): Promise<FillReceiptBody["cleanup"]>;
}
