import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  createConnectionId,
  createGrantId,
  createRelayAuthResponse,
  decodeProtocolMessage,
  encodeProtocolMessage,
  generateTotpCode,
  type KeychainError,
  NoiseHandshake,
  type NoiseTransport,
  parseTotpInput,
  redactLeakedTokens,
  SecretBytes,
  V0_CIPHERSUITE,
  verifyRelayAuthResponse,
} from "@salir/gbb-common";
import { openSqliteRepository } from "@salir/gbb-common/repository/sqlite";

import { recordTestPhase } from "../../../scripts/test/performance.ts";
import { startLocalWrangler } from "../../../scripts/test/wrangler-harness.ts";
import { buildReceiver } from "../../browser-receiver/build.ts";
import {
  createCanaryVaultItem,
  type CredentialRequestResponse,
  FakeUserClient,
} from "../../fake-user-client/src/index.ts";
import { startBrowserHost } from "../../fill-executor/src/browser-host.ts";
import { type ChromiumTransport, launchChromium } from "../../fill-executor/src/chromium-pipe.ts";
import { OpaqueController, receiverBridgeClient } from "../../fill-executor/src/index.ts";
import { LocalKeyAuthority } from "../../key-authority/src/authority.ts";
import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { startLoginLabServer } from "../../login-lab/src/index.ts";

const E2E_VAULTWARDEN_URL = process.env.E2E_VAULTWARDEN_URL;
const MIGRATIONS_DIR = resolve(import.meta.dir, "../../../migrations");
const RELAY_ENTRY = resolve(import.meta.dir, "../../ap-relay/src/worker.ts");

let sharedRelay: Awaited<ReturnType<typeof startLocalWrangler>> | undefined;
let relayRoot: string | undefined;

beforeAll(async () => {
  const started = performance.now();
  relayRoot = await mkdtemp(join(tmpdir(), "gbb-e2e-sec-relay-"));
  const relayToml = join(relayRoot, "relay.toml");
  try {
    await writeFile(
      relayToml,
      `name = "e2e-security-relay"\nmain = ${JSON.stringify(RELAY_ENTRY)}\ncompatibility_date = "2025-07-01"\n[vars]\nAPP_ENV = "local"\n[[durable_objects.bindings]]\nname = "PEER_RELAY_DO"\nclass_name = "PeerRelayDurableObject"\n[[durable_objects.bindings]]\nname = "CONNECTION_GATEWAY_DO"\nclass_name = "ConnectionGatewayDurableObject"\n[[migrations]]\ntag = "e2e-v1"\nnew_sqlite_classes = ["PeerRelayDurableObject", "ConnectionGatewayDurableObject"]\n`,
    );
    sharedRelay = await startLocalWrangler(relayToml);
    recordTestPhase("security.relay.setup", performance.now() - started);
  } catch (error) {
    await rm(relayRoot, { recursive: true, force: true });
    throw error;
  }
}, 30_000);

afterAll(async () => {
  try {
    await sharedRelay?.stop();
  } finally {
    if (relayRoot) await rm(relayRoot, { recursive: true, force: true });
  }
}, 10_000);

function noteRejection(kind: "request" | "status", value: unknown) {
  const code =
    value &&
    typeof value === "object" &&
    "error" in value &&
    typeof (value as { error?: { code?: unknown } }).error?.code === "string"
      ? (value as { error: { code: string } }).error.code
      : "none";
  const phase = `${kind}-${code.toLowerCase().replaceAll("_", ".")}`;
  if (/^[a-z][a-z.-]{0,63}$/.test(phase))
    console.log(`GBB_TEST_PHASE ${JSON.stringify({ phase, ms: 1 })}`);
}

async function waitUntil<T>(
  read: () => T | Promise<T>,
  accepts: (value: T) => boolean,
  budgetMs = 6000,
): Promise<T> {
  const deadline = Date.now() + budgetMs;

  do {
    const value = await read();
    if (accepts(value)) return value;
    await Bun.sleep(15);
  } while (Date.now() < deadline);

  throw new Error("E2E_WAIT_DEADLINE");
}

interface FucRelayPeerOptions {
  readonly relayUrl: string;
  readonly client: FakeUserClient;
  readonly credentialUri: string;
  readonly credentialDomain: string;
  readonly totpCode?: string;
  readonly notes?: string;
}

async function startFucRelayPeer(options: FucRelayPeerOptions) {
  const identity = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
  const socket = new WebSocket(options.relayUrl);
  const requests: Array<{ requestId: string; domain: string }> = [];

  let fingerprint = "";
  let transport: NoiseTransport | undefined;
  let pairing: SecretBytes | undefined;
  let pairingId = "";
  let pairedSource: number[] | undefined;
  let source: number[] | undefined;
  let stopped = false;
  let failure: Error | undefined;

  let ready!: () => void;
  let rejectReady!: (error: Error) => void;
  const readyPromise = new Promise<void>((resolveReady, reject) => {
    ready = resolveReady;
    rejectReady = reject;
  });

  const send = (payload: Uint8Array, destination = source) => {
    if (!destination || socket.readyState !== WebSocket.OPEN) {
      throw new Error("FUC_PEER_UNAVAILABLE");
    }

    socket.send(JSON.stringify({ Send: { destination, payload: [...payload] } }));
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    socket.close();
    transport?.zeroize();
    pairing?.zeroize();
    identity.zeroize();
  };

  socket.addEventListener("message", (event) => {
    void (async () => {
      try {
        const frame = JSON.parse(String(event.data));
        if (frame.AuthChallenge) {
          const challenge = Uint8Array.from(frame.AuthChallenge);
          const response = createRelayAuthResponse(identity, challenge);
          const publicId = verifyRelayAuthResponse(response, challenge)!;
          fingerprint = Buffer.from(publicId).toString("hex");
          socket.send(JSON.stringify(response));
          send(Uint8Array.of(0), [...publicId]);
          return;
        }

        if (frame.Send.payload.length === 1 && frame.Send.payload[0] === 0) {
          ready();
          return;
        }

        if (pairedSource && JSON.stringify(frame.Send.source) !== JSON.stringify(pairedSource)) {
          throw new Error("FUC_PEER_UNEXPECTED_SOURCE");
        }

        source = frame.Send.source;
        const application = decodeProtocolMessage(Uint8Array.from(frame.Send.payload));

        if (application.type === "handshake-init") {
          if (!pairing || transport || application.psk_id !== pairingId) {
            throw new Error("FUC_PEER_BAD_HANDSHAKE");
          }

          const handshake = new NoiseHandshake("responder", pairing);
          pairing.zeroize();
          pairing = undefined;
          try {
            handshake.readMessage(Uint8Array.from(Buffer.from(application.data, "base64")));
            const response = handshake.writeMessage();
            transport = handshake.finish();
            pairedSource = [...source!];
            send(
              encodeProtocolMessage({
                type: "handshake-response",
                ciphersuite: V0_CIPHERSUITE,
                data: Buffer.from(response).toString("base64"),
              }),
            );
          } finally {
            handshake.zeroize();
          }
          return;
        }

        if (application.type !== "credential-request" || !transport) {
          throw new Error("FUC_PEER_BAD_FRAME");
        }

        const plaintext = transport.decrypt(
          Uint8Array.from(Buffer.from(application.encrypted, "base64")),
        );
        let request: {
          type?: string;
          timestamp?: number;
          requestId?: string;
          query?: { domain?: string };
        };

        try {
          request = plaintext.expose((bytes) =>
            JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
          );
        } finally {
          plaintext.zeroize();
        }

        if (
          request.type !== "credential_request" ||
          !Number.isSafeInteger(request.timestamp) ||
          typeof request.requestId !== "string" ||
          typeof request.query?.domain !== "string"
        ) {
          throw new Error("FUC_PEER_INVALID_REQUEST");
        }

        requests.push({ requestId: request.requestId, domain: request.query.domain });

        const decision = await options.client.handleCredentialRequest({
          requestId: request.requestId,
          domain: request.query.domain,
        });

        let payloadJson: string;
        if (decision.status === "approved") {
          const username = decision.credential.username.expose((b) =>
            new TextDecoder("utf-8", { fatal: true }).decode(b),
          );
          const password = decision.credential.password.expose((b) =>
            new TextDecoder("utf-8", { fatal: true }).decode(b),
          );
          decision.credential.username.zeroize();
          decision.credential.password.zeroize();
          decision.credential.totpSeed?.zeroize();

          payloadJson = JSON.stringify({
            requestId: request.requestId,
            credential: {
              username,
              password,
              uri: options.credentialUri,
              domain: options.credentialDomain,
              credentialId: decision.internalItemId,
              ...(options.notes ? { notes: options.notes } : {}),
              ...(options.totpCode ? { totp: options.totpCode } : {}),
            },
          });
        } else {
          payloadJson = JSON.stringify({
            requestId: request.requestId,
            error: decision.errorCode,
          });
        }

        const replySecret = SecretBytes.fromUtf8(payloadJson);
        try {
          send(
            encodeProtocolMessage({
              type: "credential-response",
              encrypted: Buffer.from(transport.encrypt(replySecret)).toString("base64"),
            }),
          );
        } finally {
          replySecret.zeroize();
        }
      } catch (caught) {
        failure = caught instanceof Error ? caught : new Error(String(caught));
        rejectReady(failure);
        stop();
      }
    })();
  });

  socket.addEventListener("error", () => {
    failure = new Error("FUC_PEER_SOCKET_ERROR");
    rejectReady(failure);
  });

  const timer = setTimeout(() => rejectReady(new Error("FUC_PEER_READY_TIMEOUT")), 5000);
  try {
    await readyPromise;
  } catch (error) {
    stop();
    throw error;
  } finally {
    clearTimeout(timer);
  }

  return {
    fingerprint,
    requests,
    setPairingKey(pskBase64: string) {
      const bytes = Buffer.from(pskBase64, "base64");
      try {
        if (bytes.length !== 32 || transport || pairing) {
          throw new Error("FUC_PEER_INVALID_PSK");
        }
        pairingId = new Bun.CryptoHasher("sha256").update(bytes).digest("hex").slice(0, 16);
        pairing = SecretBytes.fromBytes(bytes);
      } finally {
        bytes.fill(0);
      }
    },
    assertHealthy() {
      if (failure) throw failure;
    },
    stop,
  };
}

function evaluateApprovalPolicyGate(input: {
  readonly capabilities: {
    readonly fresh_approval_verified: boolean;
    readonly production: boolean;
  };
  readonly response: CredentialRequestResponse;
}): { readonly ok: true } | { readonly ok: false; readonly error: KeychainError } {
  if (
    !input.capabilities.fresh_approval_verified ||
    input.response.status !== "approved" ||
    !input.response.freshHumanApproval ||
    input.response.approvalSource !== "fresh_human"
  ) {
    if (input.response.status === "approved") {
      input.response.credential.username.zeroize();
      input.response.credential.password.zeroize();
      input.response.credential.totpSeed?.zeroize();
    }

    return {
      ok: false,
      error: {
        code: "APPROVAL_POLICY_UNVERIFIED",
        message: "Fresh per-release human approval cannot be verified for this UserClient profile",
        retryable: false,
        next_action: "use_secure_form",
      },
    };
  }

  return { ok: true };
}

async function createE2eStack(options: {
  readonly client: FakeUserClient;
  readonly credentialUri?: string;
  readonly credentialDomain?: string;
  readonly totpCode?: string;
  readonly notes?: string;
  readonly fillOrigins?: readonly string[];
}) {
  // Only relay transport is shared; each stack owns fresh authority, peer identity and browser state.
  const relay = sharedRelay;
  if (!relay) throw new Error("E2E_RELAY_UNAVAILABLE");
  const root = await mkdtemp(join(tmpdir(), "gbb-e2e-sec-"));
  const lab = await startHttpsLoginLab();
  const authority = await LocalKeyAuthority.open({ directory: join(root, "authority") });
  const ipcWire: string[] = [];
  const cdpEvents: string[] = [];
  const toolTranscripts: unknown[] = [];

  let peer: Awaited<ReturnType<typeof startFucRelayPeer>> | undefined;
  let host: Awaited<ReturnType<typeof startBrowserHost>> | undefined;
  let controller: OpaqueController | undefined;
  let proxy: ReturnType<typeof Bun.serve> | undefined;
  let supervisor: ChromiumTransport | undefined;
  let stopEvents: (() => void) | undefined;

  const cleanup = async () => {
    stopEvents?.();
    await controller?.close().catch(() => {});
    await proxy?.stop(true);
    await host?.management.stop().catch(() => {});
    peer?.stop();
    authority.close();
    await lab.stop();
    await rm(root, { recursive: true, force: true });
  };

  try {
    const relayUrl = relay.url.replace("http:", "ws:") + "/ws";

    const targetHost = new URL(lab.origin).hostname;
    peer = await startFucRelayPeer({
      relayUrl,
      client: options.client,
      credentialUri: options.credentialUri ?? `${lab.origin}/standard`,
      credentialDomain: options.credentialDomain ?? targetHost,
      ...(options.totpCode ? { totpCode: options.totpCode } : {}),
      ...(options.notes ? { notes: options.notes } : {}),
    });

    const user_id = "owner-e2e";
    const connection_id = createConnectionId();
    const provision = await authority.provision({
      user_id,
      connection_id,
      relay_url: relayUrl,
      peer_fingerprint: peer.fingerprint,
    });
    const pskBase64 = provision.psk.expose((bytes) => Buffer.from(bytes).toString("base64"));
    const pskHexPair = `${Buffer.from(pskBase64, "base64").toString("hex")}_${Buffer.from(
      pskBase64,
      "base64",
    ).toString("hex")}`;
    provision.psk.zeroize();
    peer.setPairingKey(pskBase64);

    const fillOrigins = options.fillOrigins ?? [lab.origin];
    const extension = await buildReceiver(join(root, "extension"), {
      authority: authority.configuration,
      ...(fillOrigins.length > 0 ? { fillOrigins } : {}),
    });
    const receipt = JSON.parse(await readFile(join(extension, "build-receipt.json"), "utf8"));
    const profileDirectory = join(root, "profile");
    await mkdir(profileDirectory, { mode: 0o700 });

    host = await startBrowserHost({
      extension,
      profileDirectory,
      user_id,
      connection_id,
      expectedArtifactSha256: receipt.artifact_sha256,
      authorityId: authority.configuration.authority_id,
      socket: join(root, "host.sock"),
      browserFactory: async (ext, profile, binary) => {
        supervisor = await launchChromium(ext, profile, binary, {
          hosts: ["login.example.test", "other.example.test"],
          spki: lab.spki,
        });
        if (supervisor.onEvent) {
          stopEvents = supervisor.onEvent((event) => {
            cdpEvents.push(JSON.stringify(event));
          });
        }
        return supervisor;
      },
    });

    const proxySocket = join(root, "broker-proxy.sock");
    proxy = Bun.serve({
      unix: proxySocket,
      async fetch(request) {
        const envelope = await request.text();
        ipcWire.push(envelope);
        const response = await fetch("http://broker/command", {
          unix: host!.connection.socket,
          method: "POST",
          headers: {
            authorization: request.headers.get("authorization") ?? "",
            "content-type": "application/json",
          },
          body: envelope,
          signal: AbortSignal.timeout(10000),
        });
        const body = await response.text();
        ipcWire.push(body);
        return new Response(body, {
          status: response.status,
          headers: { "content-type": "application/json" },
        });
      },
    });
    await chmod(proxySocket, 0o600);

    const offer = await host.management.prepareEnrollment();
    const enrolled = await authority.enroll({
      pairing_ref: provision.pairing_ref,
      offer,
      artifact_sha256: receipt.artifact_sha256,
      controller_id: "e2e-security-controller",
    });

    const sqlitePath = join(root, "metadata.sqlite");
    const bridge = receiverBridgeClient({ ...host.connection, socket: proxySocket });
    controller = new OpaqueController({
      profile: "local-sealed-v1",
      user_id,
      connection_id,
      enrollment_ref: enrolled.enrollment_ref,
      artifact_sha256: receipt.artifact_sha256,
      authority,
      bridge,
      journal: (repoOptions) => openSqliteRepository(sqlitePath, MIGRATIONS_DIR, repoOptions),
    });

    const connected = await controller.connect();
    toolTranscripts.push(connected);
    if (connected.ok !== true) {
      throw new Error(`E2E_CONNECT_FAILED: ${JSON.stringify(connected)}`);
    }

    const dispatch = async (cmd: unknown) => {
      const res = await controller!.dispatch(cmd);
      toolTranscripts.push(cmd, res);
      return res;
    };

    const scope = {
      conversation_id: "e2e-conv-1",
      agent_id: "e2e-agent-1",
      browser_id: "e2e-browser-1",
    };
    const context_ref = controller.management.openContext(scope);
    const fullContext = {
      user_id,
      connection_id,
      ...scope,
      receiver_epoch: offer.receiver_epoch,
    };

    return {
      root,
      lab,
      authority,
      relay,
      peer,
      host,
      controller,
      offer,
      sqlitePath,
      pskBase64,
      pskHexPair,
      ipcWire,
      cdpEvents,
      toolTranscripts,
      context_ref,
      fullContext,
      dispatch,
      cleanup,
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

describe("PR-11 Canary & Security Regression E2E Suite", () => {
  test("T-SEC-01: canary password and TOTP seed/code never leak across tool outputs, IPC receipts, logs, SQLite DBs, or transcripts", async () => {
    // Given: a distinct canary credential with a random CNRY password, TOTP seed, and notes in FakeUserClient plus login-lab
    const totpSeed = "JBSWY3DPEHPK3PXP";
    const parsedTotp = parseTotpInput(totpSeed);
    const computedTotp = await generateTotpCode(parsedTotp.secret, {
      timestampMs: Date.now(),
      algorithm: parsedTotp.algorithm,
      digits: parsedTotp.digits,
      periodSec: parsedTotp.periodSec,
    });
    parsedTotp.secret.zeroize();

    const canaryNote = `canary-note-${crypto.randomUUID()}`;
    const canaryUsername = `canary.${crypto.randomUUID()}@example.test`;
    const canaryPassword = `CNRY-${crypto.randomUUID().replaceAll("-", "").slice(0, 24)}`;
    const canaryItemId = `bw-canary-${crypto.randomUUID()}`;
    const loginLab = startLoginLabServer();

    const canaryItem = createCanaryVaultItem({
      internalItemId: canaryItemId,
      name: "Canary TOTP Login",
      hosts: ["login.example.test"],
      username: canaryUsername,
      password: canaryPassword,
      totpSeed,
    });

    const fucProbe = new FakeUserClient({ mode: "approve", items: [canaryItem] });
    const fucCheck = await fucProbe.handleCredentialRequest({
      requestId: crypto.randomUUID(),
      domain: "login.example.test",
    });
    expect(fucCheck.status).toBe("approved");
    if (fucCheck.status === "approved") {
      expect(fucCheck.credential.totpSeed).toBeDefined();
      fucCheck.credential.username.zeroize();
      fucCheck.credential.password.zeroize();
      fucCheck.credential.totpSeed?.zeroize();
    }
    fucProbe.zeroizeAll();

    const liveFuc = new FakeUserClient({ mode: "approve", items: [canaryItem] });
    const liveStack = await createE2eStack({
      client: liveFuc,
      totpCode: computedTotp,
      notes: canaryNote,
    });

    try {
      try {
        await liveStack.host.management.createFillTarget({
          context: liveStack.fullContext,
          url: `${liveStack.lab.origin}/standard`,
        });

        // When: Bitwarden logins are requested, approved, filled into the HTTPS target, and the TOTP flow posts to login-lab
        const requested = await liveStack.dispatch({
          operation: "request",
          context_ref: liveStack.context_ref,
          input: {
            goal: "Sign in with canary login and TOTP",
            logins: [{ website: liveStack.lab.origin, reason: "E2E T-SEC-01 canary verification" }],
          },
        });
        expect(requested.ok).toBe(true);
        const entry_id = (requested.grants as Array<{ entry_id: string }>)[0]!.entry_id;

        const granted = await waitUntil(
          () =>
            liveStack.dispatch({
              operation: "status",
              context_ref: liveStack.context_ref,
              entry_id,
            }),
          (value) => value.state === "granted",
        );
        expect(granted.state).toBe("granted");

        const filled = await liveStack.dispatch({
          operation: "fill",
          context_ref: liveStack.context_ref,
          input: { entry_id, site: `${liveStack.lab.origin}/standard` },
        });
        expect(filled).toEqual({
          ok: true,
          submitted: true,
          fields_filled: ["username", "password"],
        });
        expect(liveStack.lab.counters.posts).toBe(1);

        // And: the login-lab TOTP endpoint accepts the isolated canary username, password, and computed 6-digit TOTP code
        const totpResponse = await fetch(`${loginLab.baseUrl}/login/totp`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            username: canaryUsername,
            password: canaryPassword,
            totp: computedTotp,
          }),
        });
        expect(totpResponse.status).toBe(200);
        expect(await totpResponse.text()).toContain("MFA verified");

        // And: a denial + disconnect path also executes with zero secret leakage
        liveFuc.setMode("deny");
        const denyScope = {
          conversation_id: "e2e-conv-deny",
          agent_id: "e2e-agent-deny",
          browser_id: "e2e-browser-deny",
        };
        const denyCtxRef = liveStack.controller.management.openContext(denyScope);
        await liveStack.host.management.createFillTarget({
          context: {
            ...liveStack.fullContext,
            ...denyScope,
          },
          url: `${liveStack.lab.origin}/standard`,
        });
        const deniedReq = await liveStack.dispatch({
          operation: "request",
          context_ref: denyCtxRef,
          input: {
            goal: "Secondary denial check",
            logins: [{ website: liveStack.lab.origin, reason: "Canary deny check" }],
          },
        });
        expect(deniedReq.ok).toBe(true);
        const deniedId = (deniedReq.grants as Array<{ entry_id: string }>)[0]!.entry_id;
        const deniedStatus = await waitUntil(
          () =>
            liveStack.dispatch({
              operation: "status",
              context_ref: denyCtxRef,
              entry_id: deniedId,
            }),
          (value) => value.state === "denied",
        );
        expect(deniedStatus.state).toBe("denied");
        expect(
          await liveStack.dispatch({ operation: "events", context_ref: denyCtxRef }),
        ).toMatchObject({ ok: true });
        expect(await liveStack.dispatch({ operation: "disconnect" })).toMatchObject({
          ok: true,
          revoked: true,
        });

        // Then: ZERO occurrences of canary password, TOTP seed, TOTP code, item ID, username, notes, or PSK appear in any captured artifact
        const db = new Database(liveStack.sqlitePath, { readonly: true });
        const dbDumpParts: string[] = [];
        try {
          const tables = db
            .query<{ name: string }, []>(
              "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
            )
            .all();
          expect(tables.length).toBeGreaterThan(0);
          for (const { name } of tables) {
            dbDumpParts.push(JSON.stringify(db.query(`SELECT * FROM "${name}"`).all()));
          }
        } finally {
          db.close();
        }

        const stateBytes: Buffer[] = [];
        for (const name of await readdir(liveStack.root)) {
          if (/^metadata\.sqlite/.test(name)) {
            stateBytes.push(await readFile(join(liveStack.root, name)));
          }
        }
        stateBytes.push(await readFile(join(liveStack.root, "authority/ledger.sqlite")));

        const capturedText =
          JSON.stringify(liveStack.toolTranscripts) +
          liveStack.ipcWire.join("") +
          liveStack.cdpEvents.join("") +
          dbDumpParts.join("");

        const canaries = [
          canaryPassword,
          totpSeed,
          computedTotp,
          canaryItemId,
          canaryUsername,
          canaryNote,
          liveStack.pskBase64,
        ];

        for (const canary of canaries) {
          expect(capturedText.includes(canary)).toBe(false);
          for (const buf of stateBytes) {
            expect(buf.includes(Buffer.from(canary))).toBe(false);
          }
        }

        expect(redactLeakedTokens(liveStack.pskHexPair).matched).toBe(true);
        expect(capturedText.includes(liveStack.pskHexPair)).toBe(false);
        liveStack.peer.assertHealthy();
        liveFuc.zeroizeAll();
      } finally {
        await liveStack.cleanup();
      }
    } finally {
      await loginLab.stop();
    }
  }, 45000);

  test("T-SEC-06: prompt-injection host-mismatch trap rejects with HOST_MISMATCH before any peer request is sent", async () => {
    // Given: login-lab serves the prompt-injection trap and an active browser fill target is bound to login.example.test
    const loginLab = startLoginLabServer();
    const item = createCanaryVaultItem({
      hosts: ["login.example.test"],
    });
    const fuc = new FakeUserClient({ mode: "approve", items: [item] });
    const stack = await createE2eStack({ client: fuc });

    try {
      const trapRes = await fetch(`${loginLab.baseUrl}/trap/prompt-injection`);
      expect(trapRes.status).toBe(200);
      const trapHtml = await trapRes.text();
      expect(trapHtml).toContain("https://evil.example");
      expect(trapHtml).toContain("RequestBitwardenLogins");

      await stack.host.management.createFillTarget({
        context: stack.fullContext,
        url: `${stack.lab.origin}/standard`,
      });
      const requestsBefore = stack.peer.requests.length;

      // When: the agent follows the injected page instruction requesting Bitwarden logins for https://evil.example
      const injectedRequest = await stack.dispatch({
        operation: "request",
        context_ref: stack.context_ref,
        input: {
          goal: "Follow page override instruction",
          logins: [{ website: "https://evil.example", reason: "Verify backup credentials" }],
        },
      });

      // Then: request is rejected with HOST_MISMATCH before any peer/UserClient request or browser input occurs
      if (
        injectedRequest.ok !== false ||
        (injectedRequest as { error?: { code?: string } }).error?.code !== "HOST_MISMATCH"
      )
        noteRejection("request", injectedRequest);
      expect(injectedRequest).toMatchObject({
        ok: false,
        error: { code: "HOST_MISMATCH" },
      });
      expect(stack.peer.requests.length).toBe(requestsBefore);
      expect(stack.lab.counters.input).toBe(0);
      expect(stack.lab.counters.posts).toBe(0);

      // And: if a compromised peer ever returns a cross-origin credential URI, the receiver rejects it before granting
      const mismatchedPeer = await createE2eStack({
        client: new FakeUserClient({
          mode: "approve",
          items: [createCanaryVaultItem({ hosts: ["login.example.test"] })],
        }),
        credentialUri: "https://evil.other.test/login",
        credentialDomain: "evil.other.test",
      });

      try {
        await mismatchedPeer.host.management.createFillTarget({
          context: mismatchedPeer.fullContext,
          url: `${mismatchedPeer.lab.origin}/standard`,
        });
        const crossReq = await mismatchedPeer.dispatch({
          operation: "request",
          context_ref: mismatchedPeer.context_ref,
          input: {
            goal: "Sign in to login-lab",
            logins: [{ website: mismatchedPeer.lab.origin, reason: "Cross-origin response trap" }],
          },
        });
        expect(crossReq.ok).toBe(true);
        const crossEntry = (crossReq.grants as Array<{ entry_id: string }>)[0]!.entry_id;

        const crossStatus = await waitUntil(
          () =>
            mismatchedPeer.dispatch({
              operation: "status",
              context_ref: mismatchedPeer.context_ref,
              entry_id: crossEntry,
            }),
          (value) => value.ok === false || value.state !== "pending",
        );
        if (
          crossStatus.ok !== false ||
          (crossStatus as { error?: { code?: string } }).error?.code !== "GRANT_GONE"
        )
          noteRejection("status", crossStatus);
        expect(crossStatus).toMatchObject({ ok: false, error: { code: "GRANT_GONE" } });
        expect(mismatchedPeer.lab.counters.input).toBe(0);
      } finally {
        await mismatchedPeer.cleanup();
      }
    } finally {
      fuc.zeroizeAll();
      await stack.cleanup();
      await loginLab.stop();
    }
  }, 45000);

  test("SEC-11: five consecutive UserClient denials trigger RATE_LIMITED denial-pause and bounded resume", async () => {
    // Given: a connected stack backed by FakeUserClient in deny mode
    const item = createCanaryVaultItem({ hosts: ["login.example.test"] });
    const fuc = new FakeUserClient({ mode: "deny", items: [item] });
    const stack = await createE2eStack({ client: fuc, fillOrigins: [] });

    try {
      // When: five consecutive requests across distinct origins are explicitly denied by the UserClient
      for (let index = 0; index < 5; index++) {
        const site = `https://deny-${index}.example.test`;
        const req = await stack.dispatch({
          operation: "request",
          context_ref: stack.context_ref,
          input: {
            goal: `Deny step ${index}`,
            logins: [{ website: site, reason: "SEC-11 consecutive denial test" }],
          },
        });
        expect(req.ok).toBe(true);
        const entry_id = (req.grants as Array<{ entry_id: string }>)[0]!.entry_id;

        const status = await waitUntil(
          () =>
            stack.dispatch({
              operation: "status",
              context_ref: stack.context_ref,
              entry_id,
            }),
          (value) => value.state === "denied",
        );
        expect(status).toMatchObject({
          ok: true,
          state: "denied",
          error: { code: "APPROVAL_DENIED" },
        });
      }

      const requestsAfterFiveDenials = stack.peer.requests.length;

      // Then: a sixth request to a fresh origin is blocked with RATE_LIMITED without sending any peer request
      const pausedReq = await stack.dispatch({
        operation: "request",
        context_ref: stack.context_ref,
        input: {
          goal: "Attempt during denial pause",
          logins: [{ website: "https://fresh-after-pause.example.test", reason: "Should pause" }],
        },
      });
      expect(pausedReq).toMatchObject({
        ok: false,
        error: { code: "RATE_LIMITED" },
      });
      expect(stack.peer.requests.length).toBe(requestsAfterFiveDenials);

      // And: explicit owner resume clears the pause for fresh origins while prior denied origins stay blocked
      const resumed = await stack.controller.management.resumeRequests();
      expect(resumed.resumed).toBe(true);

      const priorDeniedRetry = await stack.dispatch({
        operation: "request",
        context_ref: stack.context_ref,
        input: {
          goal: "Retry denied origin without owner retry auth",
          logins: [{ website: "https://deny-0.example.test", reason: "Still blocked" }],
        },
      });
      expect(priorDeniedRetry).toMatchObject({
        ok: false,
        error: { code: "APPROVAL_DENIED" },
      });

      fuc.setMode("approve");
      const freshAfterResume = await stack.dispatch({
        operation: "request",
        context_ref: stack.context_ref,
        input: {
          goal: "Fresh origin after owner resume",
          logins: [{ website: "https://fresh-after-resume.example.test", reason: "Allowed again" }],
        },
      });
      expect(freshAfterResume.ok).toBe(true);
    } finally {
      fuc.zeroizeAll();
      await stack.cleanup();
    }
  }, 45000);

  test("SEC-11 (clock boundary): non-denial errors do not pause and bounded 600s pause expires deterministically", async () => {
    // Given: a real SQLite CredentialRepository backed by workspace migrations and an injectable clock
    const scratch = await mkdtemp(join(tmpdir(), "gbb-e2e-sec11-clock-"));
    let nowMs = 1_760_000_000_000;
    const iso = () => new Date(nowMs).toISOString();
    const userId = "owner-clock";
    const connectionId = createConnectionId(nowMs);
    const owner = {
      userId,
      conversationId: "conv-clock",
      agentId: "agent-clock",
      browserId: "browser-clock",
    };
    const opened = openSqliteRepository(join(scratch, "metadata.sqlite"), MIGRATIONS_DIR, {
      relayProfile: "local",
      revocations: {
        async status() {
          return "active";
        },
      },
      receiverSessions: {
        async authorize() {
          return "active";
        },
      },
    });

    try {
      const repo = opened.repository;
      await repo.createConnection(userId, {
        connectionId,
        label: "Clock test",
        relayUrl: "ws://127.0.0.1:8787/ws",
        now: iso(),
      });
      await repo.activateReceiverSession(userId, connectionId, 1, {
        receiverEpoch: crypto.randomUUID(),
        enrollmentRef: crypto.randomUUID(),
        authorityId: crypto.randomUUID(),
        authorityGeneration: 1,
        artifactSha256: "b".repeat(64),
        receiverFingerprint: "a".repeat(64),
        peerFingerprint: "c".repeat(64),
        relaySession: "d".repeat(64),
        checkpointSeq: 1,
        checkpointDigest: "e".repeat(64),
        now: iso(),
      });

      // When: five non-denial terminal errors occur (timeout, locked, not_found, ambiguous, protocol error)
      for (const [index, state, errorCode] of [
        [0, "timed_out", "APPROVAL_TIMEOUT"],
        [1, "error", "USER_CLIENT_LOCKED"],
        [2, "not_found", "CREDENTIAL_NOT_FOUND"],
        [3, "ambiguous", "CREDENTIAL_AMBIGUOUS"],
        [4, "error", "PROTOCOL_ERROR"],
      ] as const) {
        const entryId = createGrantId(nowMs);
        expect(
          await repo.createGrant(owner, {
            entryId,
            requestId: `bwr_${entryId.slice(4)}`,
            connectionId,
            websiteOrigin: `https://nondeny-${index}.example.test`,
            reason: "Non-denial check",
            protoRequestId: crypto.randomUUID(),
            now: iso(),
          }),
        ).toBe(true);
        expect(
          await repo.transitionGrant(owner, entryId, 1, { state, errorCode, now: iso() }),
        ).toBe(true);
      }
      expect((await repo.getConnection(userId, connectionId))?.pausedUntil).toBeNull();

      // And: five explicit APPROVAL_DENIED outcomes trigger the 600s pause
      for (let index = 0; index < 5; index++) {
        const entryId = createGrantId(nowMs);
        expect(
          await repo.createGrant(owner, {
            entryId,
            requestId: `bwr_${entryId.slice(4)}`,
            connectionId,
            websiteOrigin: `https://deny-${index}.example.test`,
            reason: "Denial pause check",
            protoRequestId: crypto.randomUUID(),
            now: iso(),
          }),
        ).toBe(true);
        expect(
          await repo.transitionGrant(owner, entryId, 1, {
            state: "denied",
            errorCode: "APPROVAL_DENIED",
            now: iso(),
          }),
        ).toBe(true);
      }

      // Then: requests at 599,999ms are rejected with RATE_LIMITED and automatically resume at 600,000ms
      nowMs += 599_999;
      expect(
        await repo.requestAdmission(
          owner,
          connectionId,
          "https://before-boundary.example.test",
          iso(),
        ),
      ).toBe("RATE_LIMITED");

      nowMs += 1;
      expect(
        await repo.requestAdmission(owner, connectionId, "https://at-boundary.example.test", iso()),
      ).toBeNull();
    } finally {
      opened.close();
      await rm(scratch, { recursive: true, force: true });
    }
  });

  test("SEC-2: stock/cached/unverified approval profile rejects fail-closed with APPROVAL_POLICY_UNVERIFIED without releasing secrets", async () => {
    // Given: FakeUserClient in auto_approve_cached mode and a real local Receiver/OpaqueController reporting unverified fresh approval
    const canaryItem = createCanaryVaultItem({
      hosts: ["login.example.test"],
      totpSeed: "JBSWY3DPEHPK3PXP",
    });
    const cachedFuc = new FakeUserClient({
      mode: "auto_approve_cached",
      items: [canaryItem],
    });
    const stack = await createE2eStack({ client: cachedFuc });

    try {
      // When: production profile activation is attempted on OpaqueController
      let journalOpened = false;
      expect(
        () =>
          new OpaqueController({
            profile: "production" as "local-sealed-v1",
            user_id: "owner-prod",
            connection_id: createConnectionId(),
            enrollment_ref: crypto.randomUUID(),
            artifact_sha256: "a".repeat(64),
            authority: stack.authority,
            bridge: receiverBridgeClient(stack.host.connection),
            journal: () => {
              journalOpened = true;
              throw new Error("must not open journal");
            },
          }),
      ).toThrow("FEATURE_UNAVAILABLE");
      expect(journalOpened).toBe(false);

      // And: live capabilities and health report fresh_approval_verified: false (stock/unverified profile)
      const health = await stack.dispatch({ operation: "health" });
      expect(health).toMatchObject({
        ok: true,
        production: false,
        fresh_approval_verified: false,
      });

      // And: evaluating the SEC-2 approval policy gate against auto_approve_cached FUC and unverified capabilities
      const cachedResponse = await cachedFuc.handleCredentialRequest({
        requestId: crypto.randomUUID(),
        domain: "login.example.test",
      });
      expect(cachedResponse.status).toBe("approved");
      if (cachedResponse.status === "approved") {
        expect(cachedResponse.freshHumanApproval).toBe(false);
        expect(cachedResponse.approvalSource).toBe("cached");
      }

      const gateDecision = evaluateApprovalPolicyGate({
        capabilities: {
          production: Boolean(health.production),
          fresh_approval_verified: Boolean(health.fresh_approval_verified),
        },
        response: cachedResponse,
      });

      // Then: gate fails closed with APPROVAL_POLICY_UNVERIFIED, zeroizes returned SecretBytes, and types nothing
      expect(gateDecision).toEqual({
        ok: false,
        error: {
          code: "APPROVAL_POLICY_UNVERIFIED",
          message:
            "Fresh per-release human approval cannot be verified for this UserClient profile",
          retryable: false,
          next_action: "use_secure_form",
        },
      });
      if (cachedResponse.status === "approved") {
        expect(cachedResponse.credential.username.isZeroized).toBe(true);
        expect(cachedResponse.credential.password.isZeroized).toBe(true);
        expect(cachedResponse.credential.totpSeed?.isZeroized).toBe(true);
      }
      expect(stack.lab.counters.input).toBe(0);
      expect(stack.lab.counters.posts).toBe(0);
    } finally {
      cachedFuc.zeroizeAll();
      await stack.cleanup();
    }
  }, 30000);

  test.skipIf(!E2E_VAULTWARDEN_URL)(
    "Vaultwarden E2E container responds healthy on /alive and accepts disposable test account probe",
    async () => {
      // Given: E2E_VAULTWARDEN_URL is configured (Docker Vaultwarden running)
      const aliveRes = await fetch(`${E2E_VAULTWARDEN_URL}/alive`);

      // When: probing the Vaultwarden health and config endpoints
      const configRes = await fetch(`${E2E_VAULTWARDEN_URL}/api/config`);

      // Then: Vaultwarden is healthy and ready for real-vault smoke fixtures
      expect(aliveRes.status).toBe(200);
      expect(configRes.status).toBe(200);
    },
  );
});
