import {
  type ExtensionFillBinding,
  hashBytes,
  metadataBytes,
  parseExtensionFillBinding,
  type SignedExtensionDelivery,
} from "@salir/gbb-common/browser";

import type { ExtensionFillCommand, ExtensionFillPort } from "./extension-fill.ts";
import type { TrustedNativeContext } from "./metadata-port.ts";

export interface ProtectedInputOutcome {
  readonly state: "filled" | "unavailable" | "refused" | "input_unknown";
  readonly fields_filled: readonly ("username" | "password" | "totp")[];
}

/** Durable, atomic effect reservation supplied by the independently trusted host. */
export interface ExtensionOperationJournal {
  claim(
    operationId: string,
    fingerprint: string,
  ): Promise<
    | { readonly state: "claimed" }
    | { readonly state: "conflict" }
    | { readonly state: "existing"; readonly outcome: ProtectedInputOutcome | null }
  >;
  finish(operationId: string, fingerprint: string, outcome: ProtectedInputOutcome): Promise<void>;
}

export interface EnrolledExtensionConnection {
  readonly userId: string;
  readonly trustedContext: TrustedNativeContext;
  readonly connection: string;
  readonly sourceGeneration: string;
  readonly receiverEpoch: string;
  /** Live source/broker authority; a database row or a client-supplied flag is insufficient. */
  current(): Promise<boolean>;
  /** Gets actual tab/document/frame identity through the private browser integration. */
  prepare(command: ExtensionFillCommand): Promise<ExtensionFillBinding>;
  /** Owner-side call; the coordinator never sees vault keys or the selected plaintext item. */
  release(binding: ExtensionFillBinding): Promise<SignedExtensionDelivery>;
  /** Private encrypted delivery to the paired receiver, never an MCP result. */
  deliver(delivery: SignedExtensionDelivery, binding: ExtensionFillBinding): Promise<unknown>;
}

const refusal: ProtectedInputOutcome = { state: "refused", fields_filled: [] };
const uncertain: ProtectedInputOutcome = { state: "input_unknown", fields_filled: [] };
const fields = { login: 3, username: 1, password: 2, totp: 4 } as const;
const roles = ["username", "password", "totp"] as const;

/** One enrolled source/receiver/context and its independent operation journal. */
export class ExtensionFillCoordinator implements ExtensionFillPort {
  readonly #owner: {
    userId: string;
    trustedContext: TrustedNativeContext;
    connection: string;
    sourceGeneration: string;
    receiverEpoch: string;
  };

  constructor(
    private readonly session: EnrolledExtensionConnection,
    private readonly journal: ExtensionOperationJournal,
    private readonly now = Date.now,
  ) {
    this.#owner = {
      userId: session.userId,
      trustedContext: { ...session.trustedContext },
      connection: session.connection,
      sourceGeneration: session.sourceGeneration,
      receiverEpoch: session.receiverEpoch,
    };
  }

  async request(command: ExtensionFillCommand): Promise<ProtectedInputOutcome> {
    const owner = this.#owner;
    const live = async () =>
      Number.isSafeInteger(this.now()) &&
      this.now() < command.authorizationExpiresAt * 1_000 &&
      (await this.session.current()) &&
      this.now() < command.authorizationExpiresAt * 1_000;
    if (
      command.userId !== owner.userId ||
      command.connection !== owner.connection ||
      ["conversationId", "agentId", "browserId"].some(
        (key) =>
          command.trustedContext[key as keyof TrustedNativeContext] !==
          owner.trustedContext[key as keyof TrustedNativeContext],
      ) ||
      !Object.hasOwn(fields, command.mode)
    )
      return refusal;
    const fingerprint = hashBytes(
      metadataBytes({
        user: owner.userId,
        context: owner.trustedContext,
        connection: command.connection,
        request: command.request,
        website: command.website,
        mode: command.mode,
      }),
    );
    let reserved = false;
    let dispatched = false;
    let outcome: ProtectedInputOutcome = refusal;
    try {
      if (!(await live())) return refusal;
      const claim = await this.journal.claim(command.idempotencyKey, fingerprint);
      if (claim.state === "conflict") return refusal;
      if (claim.state === "existing") return claim.outcome ?? uncertain;
      reserved = true;
      if (!(await live())) return refusal;
      const binding = parseExtensionFillBinding(await this.session.prepare(command));
      if (
        !(await live()) ||
        binding.connection !== owner.connection ||
        binding.source_generation !== owner.sourceGeneration ||
        binding.receiver_epoch !== owner.receiverEpoch ||
        binding.operation_id !== command.idempotencyKey ||
        binding.request_id !== command.request ||
        binding.fields !== fields[command.mode] ||
        binding.target.origin !== command.website ||
        this.now() < binding.issued_at_ms ||
        this.now() >= binding.expires_at_ms ||
        binding.expires_at_ms > command.authorizationExpiresAt * 1_000
      )
        return refusal;
      const delivery = await this.session.release(binding);
      if (!(await live()) || this.now() >= binding.expires_at_ms) return refusal;
      dispatched = true;
      const raw = await this.session.deliver(delivery, binding);
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return (outcome = uncertain);
      const value = raw as Record<string, unknown>;
      const expected = roles.filter((_, index) => (binding.fields & (1 << index)) !== 0);
      if (
        Object.keys(value).sort().join() !== "fields_filled,state" ||
        !Array.isArray(value.fields_filled) ||
        typeof value.state !== "string" ||
        !["filled", "unavailable", "refused", "input_unknown"].includes(String(value.state)) ||
        (value.state === "filled"
          ? value.fields_filled.slice().sort().join() !== expected.slice().sort().join()
          : value.fields_filled.length !== 0)
      )
        return (outcome = uncertain);
      outcome = {
        state: value.state as ProtectedInputOutcome["state"],
        fields_filled: value.state === "filled" ? expected : [],
      };
      return outcome;
    } catch {
      return (outcome = dispatched ? uncertain : refusal);
    } finally {
      if (reserved) {
        // A missing terminal journal write retains the original durable reservation as uncertain.
        try {
          await this.journal.finish(command.idempotencyKey, fingerprint, outcome);
        } catch {
          /* Never redispatch an unresolved reservation. */
        }
      }
    }
  }
}
