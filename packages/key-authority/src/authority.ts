/// <reference path="./assets.d.ts" />
import { Database } from "bun:sqlite";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

import {
  type AuthorityPublicConfiguration,
  type CheckpointSubmission,
  type DiscoveryAuthorizationResult,
  fillIntentDigest,
  type FillWitnessStatus,
  isCanonicalUuid as uuid,
  isValidPrefixedId,
  MANAGED_DISCOVERY_PROFILE,
  MAX_DISCOVERY_AUTHORIZATION_MS,
  metadataBytes,
  NoiseTransport,
  openRecipient,
  parseDiscoveryAuthorizationRequest,
  parseFillPermit,
  parseFillReceipt,
  parsePreparedFill,
  publicSigningKey,
  type ReceiverEnrollmentOffer,
  sealRecipient,
  SecretBytes,
  type SignedBootstrapCapsule,
  type SignedCheckpointAck,
  type SignedDiscoveryAuthorization,
  type SignedDiscoveryAuthorizationRequest,
  type SignedFillPermit,
  type SignedFillReceipt,
  type SignedLiveLease,
  type SignedPreparedFill,
  signMetadata,
  verifyMetadata,
} from "@salir/gbb-common";

import requireMigration from "../migrations/0001-independent-ledger.sql" with { type: "text" };
import fillWitnessMigration from "../migrations/0002-fill-witness.sql" with { type: "text" };
import discoveryMigration from "../migrations/0003-discovery-policy-and-quota.sql" with { type: "text" };

function fail(): never {
  throw new Error("AUTHORITY_DENIED");
}
const encode = (value: Uint8Array) => Buffer.from(value).toString("base64");
const hash = (value: Uint8Array) => new Bun.CryptoHasher("sha256").update(value).digest("hex");
const hex = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const id = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(value);
function exact(value: unknown, fields: string[]): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== fields.length ||
    fields.some((key) => !Object.hasOwn(value, key))
  )
    fail();
}
function bytes(value: string, maximum = 16384) {
  if (
    typeof value !== "string" ||
    value.length > maximum * 2 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value)
  )
    fail();
  const result = Buffer.from(value, "base64");
  if (!result.length || result.length > maximum || result.toString("base64") !== value) fail();
  return new Uint8Array(result);
}
function owner(user: unknown, connection: unknown) {
  if (!id(user) || typeof connection !== "string" || !isValidPrefixedId("connection", connection))
    fail();
}
type Connection = {
  connection_id: string;
  user_id: string;
  pairing_ref: string;
  relay_url: string;
  peer_fingerprint: string;
  status: string;
  generation: number;
  lease_seq: number;
  state_seq: number;
  last_issued: number;
  lease_until: number;
  current_ref: string | null;
  psk: Uint8Array | null;
  identity: Uint8Array | null;
  noise: Uint8Array | null;
};
type Enrollment = {
  enrollment_ref: string;
  connection_id: string;
  generation: number;
  controller_id: string;
  artifact_sha256: string;
  offer: string;
  nonce: string;
  capsule: string | null;
  ack: string | null;
  state_digest: string | null;
  terminal: number;
  revoked_generation: number | null;
  cleanup_cipher: Uint8Array | null;
};
type FillWitnessRow = {
  operation_id: string;
  enrollment_ref: string;
  connection_id: string;
  entry_id: string;
  intent_sha256: string;
  prepared: string;
  receiver_signing_key: string;
  permit: string;
  receipt: string | null;
};
interface Options {
  directory: string;
  now?: () => number;
  cleanupAcknowledged?: (binding: {
    enrollment_ref: string;
    generation: number;
  }) => Promise<boolean>;
}

/** Local development authority only. Its independent ledger/root must never be restored with app D1. */
export class LocalKeyAuthority {
  #db: Database;
  #root: CryptoKey;
  #signer: SecretBytes;
  #sealing: { privateKey: CryptoKey; publicKey: string };
  #closed = false;
  #queue: Promise<unknown> = Promise.resolve();
  readonly configuration: AuthorityPublicConfiguration;
  private constructor(
    private readonly options: Options,
    db: Database,
    root: CryptoKey,
    signer: SecretBytes,
    sealing: { privateKey: CryptoKey; publicKey: string },
    configuration: AuthorityPublicConfiguration,
  ) {
    this.#db = db;
    this.#root = root;
    this.#signer = signer;
    this.#sealing = sealing;
    this.configuration = Object.freeze(configuration);
  }
  static async open(options: Options): Promise<LocalKeyAuthority> {
    let db: Database | undefined, signer: SecretBytes | undefined;
    try {
      for (const name of ["APP_ENV", "GROKBOT_ENV", "CONFIG_PROFILE"]) {
        const value = process.env[name];
        if (value && !["local", "development", "test", "ci"].includes(value)) fail();
      }
      const directory = resolve(options.directory);
      const existing = await lstat(directory).catch(() => null);
      if (
        existing &&
        (!existing.isDirectory() || existing.isSymbolicLink() || existing.mode & 0o077)
      )
        fail();
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const rootPath = join(directory, "root.key"),
        ledgerPath = join(directory, "ledger.sqlite");
      const rootStat = await lstat(rootPath).catch(() => null),
        ledgerStat = await lstat(ledgerPath).catch(() => null);
      if (!!rootStat !== !!ledgerStat) fail();
      if (
        rootStat &&
        (!rootStat.isFile() ||
          rootStat.isSymbolicLink() ||
          rootStat.size !== 32 ||
          rootStat.mode & 0o077 ||
          !ledgerStat!.isFile() ||
          ledgerStat!.isSymbolicLink())
      )
        fail();
      if (!rootStat && (await readdir(directory)).length) fail();
      let raw: Uint8Array<ArrayBuffer>;
      if (!rootStat) {
        raw = crypto.getRandomValues(new Uint8Array(32));
        const file = await open(
          rootPath,
          constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
          0o600,
        );
        try {
          await file.writeFile(raw);
          await file.sync();
        } finally {
          await file.close();
        }
      } else {
        const file = await open(rootPath, constants.O_RDONLY | constants.O_NOFOLLOW);
        try {
          raw = new Uint8Array(await file.readFile());
        } finally {
          await file.close();
        }
      }
      let root: CryptoKey;
      try {
        root = await crypto.subtle.importKey("raw", raw!, "AES-GCM", false, ["encrypt", "decrypt"]);
      } finally {
        raw!.fill(0);
      }
      db = new Database(ledgerPath, { create: !ledgerStat, strict: true });
      await chmod(ledgerPath, 0o600);
      db.exec(
        "PRAGMA foreign_keys=ON; PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON; PRAGMA busy_timeout=5000;",
      );
      const fresh = !ledgerStat;
      if (fresh) db.transaction(() => db!.exec(requireMigration))();
      if ((db.query("PRAGMA user_version").get() as { user_version: number }).user_version === 1)
        db.transaction(() => db!.exec(fillWitnessMigration))();
      if ((db.query("PRAGMA user_version").get() as { user_version: number }).user_version === 2)
        db.transaction(() => db!.exec(discoveryMigration))();
      if ((db.query("PRAGMA user_version").get() as { user_version: number }).user_version !== 3)
        fail();
      const get = (name: string) =>
        (
          db!.query("SELECT value FROM metadata WHERE name=?").get(name) as {
            value: Uint8Array;
          } | null
        )?.value;
      let configuration: AuthorityPublicConfiguration,
        sealing: { privateKey: CryptoKey; publicKey: string };
      if (fresh) {
        signer = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
        const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
          "deriveBits",
        ]);
        const privateBytes = new Uint8Array(
          await crypto.subtle.exportKey("pkcs8", pair.privateKey),
        );
        const publicKey = encode(
          new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)),
        );
        configuration = {
          authority_id: crypto.randomUUID(),
          signing_public_key: publicSigningKey(signer),
          sealing_public_key: publicKey,
        };
        sealing = {
          privateKey: await crypto.subtle.importKey(
            "pkcs8",
            privateBytes,
            { name: "ECDH", namedCurve: "P-256" },
            false,
            ["deriveBits"],
          ),
          publicKey,
        };
        const encryptedSigner = await encrypt(root, signer, "signer");
        const privateSecret = SecretBytes.fromBytes(privateBytes);
        privateBytes.fill(0);
        let encryptedPrivate: Uint8Array;
        try {
          encryptedPrivate = await encrypt(root, privateSecret, "sealing");
        } finally {
          privateSecret.zeroize();
        }
        db.transaction(() => {
          for (const [name, value] of [
            ["configuration", new TextEncoder().encode(JSON.stringify(configuration))],
            ["signer", encryptedSigner],
            ["sealing", encryptedPrivate],
            ["clock", new TextEncoder().encode("0")],
          ] as const)
            db!.query("INSERT INTO metadata VALUES (?,?)").run(name, value);
        })();
      } else {
        configuration = JSON.parse(new TextDecoder().decode(get("configuration") ?? fail()));
        signer = await decrypt(root, get("signer") ?? fail(), "signer");
        if (publicSigningKey(signer) !== configuration.signing_public_key) fail();
        const privateSecret = await decrypt(root, get("sealing") ?? fail(), "sealing");
        const privateBytes = privateSecret.expose((value) => value.slice());
        try {
          sealing = {
            privateKey: await crypto.subtle.importKey(
              "pkcs8",
              privateBytes,
              { name: "ECDH", namedCurve: "P-256" },
              false,
              ["deriveBits"],
            ),
            publicKey: configuration.sealing_public_key,
          };
        } finally {
          privateBytes.fill(0);
          privateSecret.zeroize();
        }
      }
      return new LocalKeyAuthority(
        { ...options, directory },
        db,
        root,
        signer!,
        sealing!,
        configuration!,
      );
    } catch {
      signer?.zeroize();
      db?.close();
      return fail();
    }
  }
  #run<T>(operation: () => Promise<T> | T): Promise<T> {
    const result = this.#queue.then(async () => {
      if (this.#closed) fail();
      try {
        return await operation();
      } catch {
        return fail();
      }
    });
    this.#queue = result.catch(() => {});
    return result;
  }
  #clock(): number {
    if (this.#closed) fail();
    const now = (this.options.now ?? Date.now)();
    const row = this.#db.query("SELECT value FROM metadata WHERE name='clock'").get() as {
      value: Uint8Array;
    };
    const encoded = new TextDecoder("utf-8", { fatal: true }).decode(row.value);
    const last = Number(encoded);
    if (
      !/^(?:0|[1-9][0-9]*)$/.test(encoded) ||
      !Number.isSafeInteger(last) ||
      last < 0 ||
      String(last) !== encoded
    )
      fail();
    if (!Number.isSafeInteger(now) || now < last || now < 0) fail();
    this.#db
      .query("UPDATE metadata SET value=? WHERE name='clock'")
      .run(new TextEncoder().encode(String(now)));
    return now;
  }
  #connection(connection: string): Connection {
    return (
      (this.#db
        .query("SELECT * FROM connections WHERE connection_id=?")
        .get(connection) as Connection) ?? fail()
    );
  }
  #active(ref: string): { c: Connection; e: Enrollment; offer: ReceiverEnrollmentOffer } {
    if (!uuid(ref)) fail();
    const e = this.#db
      .query("SELECT * FROM enrollments WHERE enrollment_ref=?")
      .get(ref) as Enrollment | null;
    if (!e || e.terminal) fail();
    const c = this.#connection(e.connection_id);
    if (c.status !== "active" || c.current_ref !== ref || c.generation !== e.generation) fail();
    return { c, e, offer: JSON.parse(e.offer) };
  }
  #discoveryClock() {
    const fenced = this.#db
      .query("SELECT value FROM metadata WHERE name='discovery-clock-fenced'")
      .get() as { value: Uint8Array } | null;
    if (!fenced || new TextDecoder().decode(fenced.value) !== "0") fail();
    const now = (this.options.now ?? Date.now)();
    const row = this.#db.query("SELECT value FROM metadata WHERE name='clock'").get() as {
      value: Uint8Array;
    } | null;
    const encoded = row ? new TextDecoder().decode(row.value) : "";
    const last = Number(encoded);
    if (
      !/^(?:0|[1-9][0-9]*)$/.test(encoded) ||
      !Number.isSafeInteger(last) ||
      !Number.isSafeInteger(now) ||
      now < last ||
      now < 0
    ) {
      // Outside the issuance transaction: a later rollback must not erase this observed fence.
      this.#db.query("UPDATE metadata SET value=X'31' WHERE name='discovery-clock-fenced'").run();
      fail();
    }
    return now;
  }
  /** Private owner management only. Never expose this setter on the controller socket. */
  setDiscoveryPolicy(value: {
    user_id: string;
    connection_id: string;
    profile: typeof MANAGED_DISCOVERY_PROFILE;
    enabled: boolean;
    expected_revision: number;
  }): Promise<{ revision: number }> {
    return this.#run(() => {
      exact(value, ["user_id", "connection_id", "profile", "enabled", "expected_revision"]);
      owner(value.user_id, value.connection_id);
      if (
        value.profile !== MANAGED_DISCOVERY_PROFILE ||
        typeof value.enabled !== "boolean" ||
        !Number.isSafeInteger(value.expected_revision) ||
        value.expected_revision < 0
      )
        fail();
      this.#discoveryClock();
      return this.#db
        .transaction(() => {
          this.#clock();
          const c = this.#connection(value.connection_id);
          if (c.user_id !== value.user_id || c.status !== "active") fail();
          const previous = this.#db
            .query("SELECT revision FROM discovery_policy WHERE connection_id=?")
            .get(c.connection_id) as { revision: number } | null;
          if ((previous?.revision ?? 0) !== value.expected_revision) fail();
          const revision = value.expected_revision + 1;
          if (!Number.isSafeInteger(revision)) fail();
          if (!previous) this.#capacity();
          this.#db
            .query(
              "INSERT INTO discovery_policy(connection_id,user_id,enabled,profile,peer_fingerprint,revision) VALUES(?,?,?,?,?,?) ON CONFLICT(connection_id) DO UPDATE SET enabled=excluded.enabled,profile=excluded.profile,peer_fingerprint=excluded.peer_fingerprint,revision=excluded.revision",
            )
            .run(
              c.connection_id,
              c.user_id,
              Number(value.enabled),
              value.profile,
              c.peer_fingerprint,
              revision,
            );
          return { revision };
        })
        .immediate();
    });
  }
  /** An untrusted revision hint is not permission: every use still needs a freshly signed check. */
  discoveryRevision(user: string, connection: string): Promise<{ revision: number }> {
    return this.#run(() => {
      owner(user, connection);
      const c = this.#connection(connection);
      if (c.user_id !== user || c.status !== "active") fail();
      const row = this.#db
        .query("SELECT revision FROM discovery_policy WHERE connection_id=?")
        .get(connection) as { revision: number } | null;
      return { revision: row?.revision ?? 1 };
    });
  }
  authorizeDiscovery(
    ref: string,
    raw: SignedDiscoveryAuthorizationRequest,
  ): Promise<DiscoveryAuthorizationResult> {
    return this.#run(async () => {
      this.#discoveryClock();
      const { c } = this.#active(ref);
      const identity = await decrypt(
        this.#root,
        c.identity ?? fail(),
        c.connection_id + ":identity",
      );
      let request: ReturnType<typeof parseDiscoveryAuthorizationRequest>;
      try {
        request = parseDiscoveryAuthorizationRequest(raw, publicSigningKey(identity));
      } finally {
        identity.zeroize();
      }
      this.#discoveryClock();
      try {
        return this.#db
          .transaction((): DiscoveryAuthorizationResult => {
            const current = this.#active(ref),
              time = this.#clock();
            if (
              current.c.generation !== c.generation ||
              request.authority_id !== this.configuration.authority_id ||
              request.user_id !== current.c.user_id ||
              request.connection_id !== current.c.connection_id ||
              request.receiver_epoch !== current.offer.receiver_epoch ||
              request.enrollment_ref !== ref ||
              request.generation !== current.c.generation ||
              request.peer_fingerprint !== current.c.peer_fingerprint ||
              current.c.lease_until <= time ||
              request.operation_expires_at <= time ||
              request.operation_expires_at >
                time + (request.operation === "release" ? 180000 : 5000)
            )
              fail();
            const policy = this.#db
              .query(
                "SELECT user_id,enabled,profile,peer_fingerprint,revision FROM discovery_policy WHERE connection_id=?",
              )
              .get(c.connection_id) as {
              user_id: string;
              enabled: number;
              profile: string;
              peer_fingerprint: string;
              revision: number;
            } | null;
            if (
              !policy ||
              policy.profile !== MANAGED_DISCOVERY_PROFILE ||
              policy.peer_fingerprint !== current.c.peer_fingerprint
            )
              return { denied: "FEATURE_UNAVAILABLE" };
            if (!policy.enabled) return { denied: "FEATURE_DISABLED" };
            if (policy.user_id !== request.user_id || policy.revision !== request.policy_revision)
              fail();
            if (request.operation === "search") {
              this.#pruneDiscoveryAttempts(time);
              const previous = this.#db
                .query("SELECT * FROM discovery_attempt WHERE operation_id=?")
                .get(request.operation_id) as Record<string, unknown> | null;
              if (previous) {
                for (const field of [
                  "connection_id",
                  "user_id",
                  "receiver_epoch",
                  "generation",
                  "policy_revision",
                  "scope_digest",
                  "operation_expires_at",
                ] as const)
                  if (previous[field] !== request[field]) fail();
              } else {
                const count = this.#db
                  .query(
                    "SELECT count(*) AS count FROM discovery_attempt WHERE connection_id=? AND reserved_at>?",
                  )
                  .get(c.connection_id, time - 3600000) as { count: number };
                if (count.count >= 30) return { denied: "RATE_LIMITED" };
                this.#capacity();
                this.#db
                  .query(
                    "INSERT INTO discovery_attempt(operation_id,connection_id,user_id,receiver_epoch,generation,policy_revision,scope_digest,operation_expires_at,reserved_at) VALUES(?,?,?,?,?,?,?,?,?)",
                  )
                  .run(
                    request.operation_id,
                    c.connection_id,
                    c.user_id,
                    request.receiver_epoch,
                    c.generation,
                    request.policy_revision,
                    request.scope_digest,
                    request.operation_expires_at,
                    time,
                  );
              }
            }
            const body: SignedDiscoveryAuthorization["body"] = {
              ...request,
              purpose: "gbb-discovery-authorization-v1",
              issued_at: time,
              expires_at: Math.min(
                time + MAX_DISCOVERY_AUTHORIZATION_MS,
                request.operation_expires_at,
                current.c.lease_until,
              ),
            };
            return { body, signature: signMetadata(this.#signer, body) };
          })
          .immediate();
      } catch {
        this.#discoveryClock();
        return fail();
      }
    });
  }
  provision(value: {
    user_id: string;
    connection_id: string;
    relay_url: string;
    peer_fingerprint: string;
  }): Promise<{ pairing_ref: string; psk: SecretBytes }> {
    return this.#run(async () => {
      exact(value, ["user_id", "connection_id", "relay_url", "peer_fingerprint"]);
      owner(value.user_id, value.connection_id);
      if (!hex(value.peer_fingerprint) || typeof value.relay_url !== "string") fail();
      const url = new URL(value.relay_url);
      if (
        url.protocol !== "ws:" ||
        url.hostname !== "127.0.0.1" ||
        !url.port ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        !["/", "/ws"].includes(url.pathname)
      )
        fail();
      const old = this.#db
        .query("SELECT * FROM connections WHERE connection_id=?")
        .get(value.connection_id) as Connection | null;
      const now = this.#clock();
      if (
        old &&
        (old.user_id !== value.user_id || old.status !== "revoked" || old.lease_until > now)
      )
        fail();
      this.#capacity();
      const psk = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32))),
        identity = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
      try {
        const encryptedPsk = await encrypt(this.#root, psk, value.connection_id + ":psk"),
          encryptedIdentity = await encrypt(
            this.#root,
            identity,
            value.connection_id + ":identity",
          );
        const ref = crypto.randomUUID();
        this.#db.transaction(() => {
          this.#clock();
          const current = this.#db
            .query("SELECT generation,status FROM connections WHERE connection_id=?")
            .get(value.connection_id) as { generation: number; status: string } | null;
          if (
            current &&
            (!old || current.generation !== old.generation || current.status !== "revoked")
          )
            fail();
          if (!current) this.#capacity();
          this.#db
            .query(
              "INSERT INTO connections(connection_id,user_id,pairing_ref,relay_url,peer_fingerprint,status,generation,psk,identity) VALUES(?,?,?,?,?,'active',?,?,?) ON CONFLICT(connection_id) DO UPDATE SET pairing_ref=excluded.pairing_ref,relay_url=excluded.relay_url,peer_fingerprint=excluded.peer_fingerprint,status='active',generation=excluded.generation,psk=excluded.psk,identity=excluded.identity,noise=NULL,current_ref=NULL,state_seq=0",
            )
            .run(
              value.connection_id,
              value.user_id,
              ref,
              value.relay_url,
              value.peer_fingerprint,
              (old?.generation ?? 0) + 1,
              encryptedPsk,
              encryptedIdentity,
            );
        })();
        return { pairing_ref: ref, psk };
      } catch {
        psk.zeroize();
        return fail();
      } finally {
        identity.zeroize();
      }
    });
  }
  #pruneDiscoveryAttempts(now: number) {
    this.#db
      .query(
        "DELETE FROM discovery_attempt WHERE (SELECT value FROM metadata WHERE name='discovery-clock-fenced')=X'30' AND operation_id IN (SELECT operation_id FROM discovery_attempt WHERE reserved_at<=? LIMIT 100)",
      )
      .run(now - 3600000);
  }
  #capacity() {
    this.#pruneDiscoveryAttempts(this.#clock());
    const row = this.#db
      .query(
        "SELECT (SELECT count(*) FROM connections)+(SELECT count(*) FROM enrollments)+(SELECT count(*) FROM fill_witness)+(SELECT count(*) FROM discovery_policy)+(SELECT count(*) FROM discovery_attempt) AS count",
      )
      .get() as { count: number };
    if (row.count >= 10000) fail(); // Provisional local cap: retain tombstones and refuse new work.
  }
  enroll(value: {
    pairing_ref: string;
    offer: ReceiverEnrollmentOffer;
    artifact_sha256: string;
    controller_id: string;
  }): Promise<{ enrollment_ref: string; generation: number }> {
    return this.#run(async () => {
      exact(value, ["pairing_ref", "offer", "artifact_sha256", "controller_id"]);
      const offer = value.offer;
      exact(offer, [
        "version",
        "profile",
        "user_id",
        "connection_id",
        "receiver_epoch",
        "recipient_public_key",
        "recipient_key_hash",
        "nonce",
        "build_id",
      ]);
      owner(offer.user_id, offer.connection_id);
      if (
        !uuid(value.pairing_ref) ||
        !hex(value.artifact_sha256) ||
        !id(value.controller_id) ||
        offer.version !== 1 ||
        offer.profile !== "local-sealed-v1" ||
        !uuid(offer.receiver_epoch) ||
        !uuid(offer.nonce) ||
        !id(offer.build_id) ||
        !hex(offer.recipient_key_hash)
      )
        fail();
      const publicBytes = bytes(offer.recipient_public_key, 65);
      if (publicBytes.length !== 65 || hash(publicBytes) !== offer.recipient_key_hash) fail();
      await crypto.subtle.importKey(
        "raw",
        publicBytes,
        { name: "ECDH", namedCurve: "P-256" },
        false,
        [],
      );
      return this.#db.transaction(() => {
        const now = this.#clock(),
          c = this.#connection(offer.connection_id);
        if (
          c.user_id !== offer.user_id ||
          c.pairing_ref !== value.pairing_ref ||
          c.status !== "active" ||
          !c.identity ||
          (!c.psk && !c.noise) ||
          c.lease_until > now
        )
          fail();
        if (
          c.current_ref &&
          JSON.parse(
            (
              this.#db
                .query("SELECT offer FROM enrollments WHERE enrollment_ref=?")
                .get(c.current_ref) as { offer: string }
            ).offer,
          ).receiver_epoch === offer.receiver_epoch
        )
          fail();
        this.#capacity();
        const enrollment_ref = crypto.randomUUID(),
          generation = c.generation + 1;
        this.#db
          .query("UPDATE enrollments SET terminal=1,capsule=NULL WHERE connection_id=?")
          .run(c.connection_id);
        this.#db
          .query(
            "INSERT INTO enrollments(enrollment_ref,connection_id,generation,controller_id,artifact_sha256,offer,nonce) VALUES(?,?,?,?,?,?,?)",
          )
          .run(
            enrollment_ref,
            c.connection_id,
            generation,
            value.controller_id,
            value.artifact_sha256,
            JSON.stringify(offer),
            offer.nonce,
          );
        this.#db
          .query(
            "UPDATE connections SET generation=?,current_ref=?,lease_until=0 WHERE connection_id=?",
          )
          .run(generation, enrollment_ref, c.connection_id);
        return { enrollment_ref, generation };
      })();
    });
  }
  issueCapsule(ref: string): Promise<SignedBootstrapCapsule> {
    return this.#run(async () => {
      const { c, e, offer } = this.#active(ref),
        now = this.#clock();
      if (e.ack) fail(); // The first committed checkpoint consumes this bootstrap offer.
      if (e.capsule) {
        const cached = JSON.parse(e.capsule) as SignedBootstrapCapsule;
        if (cached.body.expires_at <= now) fail();
        return cached;
      }
      const identity = await decrypt(
        this.#root,
        c.identity ?? fail(),
        c.connection_id + ":identity",
      );
      let material: SecretBytes | undefined, plaintext: SecretBytes | undefined;
      try {
        material = await decrypt(
          this.#root,
          c.noise ?? c.psk ?? fail(),
          c.connection_id + (c.noise ? ":noise" : ":psk"),
        );
        plaintext = SecretBytes.fromUtf8(
          JSON.stringify({
            relay_identity_seed: identity.expose(encode),
            [c.noise ? "noise_state" : "psk"]: material.expose(encode),
          }),
        );
        const { recipient_public_key, ...metadata } = offer;
        const body = {
          ...metadata,
          purpose: c.noise ? ("recover" as const) : ("pair" as const),
          enrollment_ref: ref,
          generation: c.generation,
          key_version: 1,
          state_seq: c.state_seq,
          issued_at: now,
          expires_at: now + 30000,
          peer_fingerprint: c.peer_fingerprint,
          relay_url: c.relay_url,
        };
        const capsule: SignedBootstrapCapsule = {
          body: {
            ...body,
            sealed: await sealRecipient(recipient_public_key, plaintext, metadataBytes(body)),
          },
          signature: "",
        };
        capsule.signature = signMetadata(this.#signer, capsule.body);
        this.#db.transaction(() => {
          this.#clock();
          this.#active(ref);
          const update = this.#db
            .query(
              "UPDATE enrollments SET capsule=? WHERE enrollment_ref=? AND capsule IS NULL AND ack IS NULL AND terminal=0",
            )
            .run(JSON.stringify(capsule), ref);
          if (update.changes !== 1) fail();
        })();
        return capsule;
      } finally {
        plaintext?.zeroize();
        identity.zeroize();
        material?.zeroize();
      }
    });
  }
  issueLease(ref: string): Promise<SignedLiveLease> {
    return this.#run(() =>
      this.#db.transaction(() => {
        const { c, offer } = this.#active(ref),
          now = this.#clock();
        if (c.lease_until > 0 && now >= c.lease_until) fail();
        const body = {
          version: 1 as const,
          purpose: "live_use" as const,
          enrollment_ref: ref,
          user_id: c.user_id,
          connection_id: c.connection_id,
          receiver_epoch: offer.receiver_epoch,
          recipient_key_hash: offer.recipient_key_hash,
          generation: c.generation,
          lease_seq: c.lease_seq + 1,
          issued_at: now,
          expires_at: now + 5000,
        };
        if (!Number.isSafeInteger(body.lease_seq)) fail();
        this.#db
          .query(
            "UPDATE connections SET lease_seq=?,lease_until=?,last_issued=? WHERE connection_id=?",
          )
          .run(body.lease_seq, body.expires_at, now, c.connection_id);
        return { body, signature: signMetadata(this.#signer, body) };
      })(),
    );
  }
  /** Commits independent possible-effect evidence before issuing an executable receiver permit. */
  reserveFill(ref: string, raw: SignedPreparedFill): Promise<SignedFillPermit> {
    return this.#run(async () => {
      const prepared = parsePreparedFill(raw),
        body = prepared.body;
      const { c, offer } = this.#active(ref);
      const now = this.#clock();
      if (
        body.context.user_id !== c.user_id ||
        body.context.connection_id !== c.connection_id ||
        body.context.receiver_epoch !== offer.receiver_epoch ||
        body.expires_at_ms <= now ||
        c.lease_until <= now
      )
        fail();
      const identity = await decrypt(
        this.#root,
        c.identity ?? fail(),
        c.connection_id + ":identity",
      );
      let signingKey: string;
      try {
        signingKey = publicSigningKey(identity);
        if (!verifyMetadata(signingKey, body, prepared.signature)) fail();
      } finally {
        identity.zeroize();
      }
      return this.#db.transaction(() => {
        const current = this.#active(ref).c,
          time = this.#clock();
        if (
          current.generation !== c.generation ||
          current.lease_until <= time ||
          body.expires_at_ms <= time
        )
          fail();
        const digest = fillIntentDigest(body);
        const same = this.#db
          .query("SELECT * FROM fill_witness WHERE operation_id=?")
          .get(body.operation_id) as FillWitnessRow | null;
        if (same) {
          if (
            same.enrollment_ref !== ref ||
            same.intent_sha256 !== digest ||
            same.receiver_signing_key !== signingKey
          )
            fail();
          const permit = parseFillPermit(JSON.parse(same.permit));
          if (permit.body.expires_at_ms <= time) fail();
          return permit;
        }
        const previous = this.#lastFill(c.connection_id, body.entry_id);
        if (!previous) {
          if (body.previous_operation_id !== null) fail();
        } else {
          if (
            !previous.receipt ||
            previous.operation_id !== body.previous_operation_id ||
            previous.enrollment_ref !== ref
          )
            fail();
          const prior = parsePreparedFill(JSON.parse(previous.prepared)).body;
          const result = parseFillReceipt(JSON.parse(previous.receipt)).body;
          if (
            hash(metadataBytes(prior.context)) !== hash(metadataBytes(body.context)) ||
            prior.protocol_request_id !== body.protocol_request_id ||
            prior.expires_at_ms !== body.expires_at_ms ||
            prior.target.origin !== body.target.origin ||
            prior.target.tab_id !== body.target.tab_id ||
            prior.target.frame_id !== body.target.frame_id
          )
            fail();
          const noEffect =
            result.effect === "none" &&
            result.submission === "not_attempted" &&
            result.cleanup === "not_required";
          const nextPassword =
            result.continuation === "password" &&
            result.error_code === null &&
            result.submission === "acknowledged" &&
            ["cleared", "document_destroyed"].includes(result.cleanup) &&
            prior.stage === "username" &&
            body.stage === "password" &&
            body.fields === 2;
          if (!(
            nextPassword ||
            (noEffect && prior.stage === body.stage && prior.fields === body.fields)
          ))
            fail();
        }
        this.#capacity();
        const permit: SignedFillPermit = {
          body: {
            version: 1,
            purpose: "fill_permit",
            authority_id: this.configuration.authority_id,
            enrollment_ref: ref,
            generation: c.generation,
            operation_id: body.operation_id,
            intent_sha256: digest,
            issued_at_ms: time,
            expires_at_ms: Math.min(time + 5000, current.lease_until, body.expires_at_ms),
          },
          signature: "",
        };
        permit.signature = signMetadata(this.#signer, permit.body);
        this.#db
          .query(
            "INSERT INTO fill_witness(operation_id,enrollment_ref,connection_id,entry_id,intent_sha256,prepared,receiver_signing_key,permit) VALUES(?,?,?,?,?,?,?,?)",
          )
          .run(
            body.operation_id,
            ref,
            c.connection_id,
            body.entry_id,
            digest,
            JSON.stringify(prepared),
            signingKey!,
            JSON.stringify(permit),
          );
        return permit;
      })();
    });
  }
  #lastFill(connection: string, entry: string): FillWitnessRow | null {
    return this.#db
      .query(
        "SELECT * FROM fill_witness WHERE connection_id=? AND entry_id=? ORDER BY sequence DESC LIMIT 1",
      )
      .get(connection, entry) as FillWitnessRow | null;
  }
  /** A verified receiver outcome resolves uncertainty; ordinary caller assertions never do. */
  finishFill(ref: string, raw: SignedFillReceipt): Promise<{ recorded: true }> {
    return this.#run(() =>
      this.#db.transaction(() => {
        if (!uuid(ref)) fail();
        const receipt = parseFillReceipt(raw),
          body = receipt.body;
        const row = this.#db
          .query("SELECT * FROM fill_witness WHERE operation_id=?")
          .get(body.operation_id) as FillWitnessRow | null;
        if (
          !row ||
          row.enrollment_ref !== ref ||
          row.intent_sha256 !== body.intent_sha256 ||
          !verifyMetadata(row.receiver_signing_key, body, receipt.signature)
        )
          fail();
        const prepared = parsePreparedFill(JSON.parse(row.prepared)).body;
        if (
          (body.fields & prepared.fields) !== body.fields ||
          (body.submission !== "not_attempted" && !prepared.submit) ||
          (body.continuation === "password" && prepared.stage !== "username")
        )
          fail();
        if (row.receipt) {
          if (hash(metadataBytes(JSON.parse(row.receipt))) !== hash(metadataBytes(receipt))) fail();
        } else
          this.#db
            .query("UPDATE fill_witness SET receipt=? WHERE operation_id=? AND receipt IS NULL")
            .run(JSON.stringify(receipt), body.operation_id);
        return { recorded: true as const };
      })(),
    );
  }
  /** Metadata is available even after revoke/clock failure; a missing app row cannot erase this evidence. */
  fillWitness(user: string, connection: string, entry: string): Promise<FillWitnessStatus> {
    return this.#run(() => {
      owner(user, connection);
      if (!isValidPrefixedId("grant", entry) || this.#connection(connection).user_id !== user)
        fail();
      const row = this.#lastFill(connection, entry);
      return row
        ? {
            state: row.receipt ? "finished" : "pending",
            prepared: parsePreparedFill(JSON.parse(row.prepared)),
            receipt: row.receipt ? parseFillReceipt(JSON.parse(row.receipt)) : null,
          }
        : { state: "none" };
    });
  }
  checkpoint(value: CheckpointSubmission): Promise<SignedCheckpointAck> {
    return this.#run(async () => {
      exact(value, [
        "enrollment_ref",
        "receiver_epoch",
        "generation",
        "state_seq",
        "nonce",
        "sealed",
        "signature",
      ]);
      const { c, e, offer } = this.#active(value.enrollment_ref);
      const now = this.#clock();
      if (
        value.receiver_epoch !== offer.receiver_epoch ||
        value.generation !== c.generation ||
        value.nonce !== offer.nonce ||
        !Number.isSafeInteger(value.state_seq) ||
        value.state_seq < 1 ||
        value.state_seq < c.state_seq
      )
        fail();
      const { signature, ...signed } = value,
        { sealed, ...binding } = signed;
      const identity = await decrypt(
        this.#root,
        c.identity ?? fail(),
        c.connection_id + ":identity",
      );
      let state: SecretBytes | undefined;
      try {
        if (!verifyMetadata(publicSigningKey(identity), signed, signature)) fail();
        state = await openRecipient(this.#sealing, sealed, metadataBytes(binding));
        const restored = NoiseTransport.restoreState(state, { now: () => Math.floor(now / 1000) });
        restored.zeroize();
        const digest = state.expose(hash);
        if (value.state_seq === c.state_seq) {
          if (digest !== e.state_digest || !e.ack) fail();
          const ack = JSON.parse(e.ack) as SignedCheckpointAck;
          if (ack.body.expires_at <= now) fail();
          return ack;
        }
        const ciphertext = await encrypt(this.#root, state, c.connection_id + ":noise");
        const body = {
          purpose: "checkpoint_ack" as const,
          enrollment_ref: value.enrollment_ref,
          receiver_epoch: value.receiver_epoch,
          generation: c.generation,
          state_seq: value.state_seq,
          nonce: value.nonce,
          state_digest: digest,
          issued_at: now,
          expires_at: now + 30000,
        };
        const ack: SignedCheckpointAck = { body, signature: signMetadata(this.#signer, body) };
        this.#db.transaction(() => {
          this.#clock();
          const current = this.#active(value.enrollment_ref).c;
          if (current.state_seq !== c.state_seq) fail();
          this.#db
            .query("UPDATE connections SET psk=NULL,noise=?,state_seq=? WHERE connection_id=?")
            .run(ciphertext, value.state_seq, c.connection_id);
          this.#db
            .query(
              "UPDATE enrollments SET ack=?,state_digest=?,capsule=NULL WHERE enrollment_ref=?",
            )
            .run(JSON.stringify(ack), digest, value.enrollment_ref);
        })();
        return ack;
      } finally {
        state?.zeroize();
        identity.zeroize();
      }
    });
  }
  status(user: string, connection: string): Promise<"active" | "revoked" | "unknown"> {
    return this.#run(() => {
      owner(user, connection);
      const row = this.#db
        .query("SELECT user_id,status FROM connections WHERE connection_id=?")
        .get(connection) as Connection | null;
      return !row || row.user_id !== user
        ? "unknown"
        : row.status === "revoked"
          ? "revoked"
          : "active";
    });
  }
  revoke(
    ref: string,
    generation: number,
  ): Promise<{ revoked: true; generation: number; cleanup_pending: boolean }> {
    return this.#run(async () => {
      if (!uuid(ref) || !Number.isSafeInteger(generation)) fail();
      const retired = this.#db
        .query("SELECT * FROM enrollments WHERE enrollment_ref=?")
        .get(ref) as Enrollment | null;
      if (retired?.revoked_generation !== null && retired?.revoked_generation !== undefined) {
        if (retired.generation !== generation) fail();
        return {
          revoked: true,
          generation: retired.revoked_generation,
          cleanup_pending: !!retired.cleanup_cipher,
        };
      }
      const { c, offer } = this.#active(ref);
      if (generation !== c.generation) fail();
      return this.#db.transaction(() => {
        const current = this.#active(ref).c;
        if (current.generation !== generation || current.state_seq !== c.state_seq) fail();
        // Preserve the original encrypted sources without opening them. Corrupt key blobs or
        // issuance-clock metadata must never prevent this atomic terminal fence.
        const cleanup =
          current.noise || current.state_seq > 0
            ? new TextEncoder().encode(
                JSON.stringify({
                  version: 1,
                  purpose: "cleanup_only",
                  user_id: current.user_id,
                  connection_id: current.connection_id,
                  enrollment_ref: ref,
                  receiver_epoch: offer.receiver_epoch,
                  generation,
                  revoked_generation: generation + 1,
                  source_integrity: "unverified",
                  identity: {
                    aad: current.connection_id + ":identity",
                    ciphertext: current.identity ? encode(current.identity) : null,
                  },
                  noise: {
                    aad: current.connection_id + ":noise",
                    ciphertext: current.noise ? encode(current.noise) : null,
                  },
                }),
              )
            : null;
        this.#db
          .query(
            "UPDATE connections SET status='revoked',generation=generation+1,psk=NULL,identity=NULL,noise=NULL WHERE connection_id=?",
          )
          .run(c.connection_id);
        this.#db
          .query("UPDATE discovery_policy SET enabled=0,revision=revision+1 WHERE connection_id=?")
          .run(c.connection_id);
        this.#db
          .query(
            "UPDATE enrollments SET terminal=1,capsule=NULL,revoked_generation=?,cleanup_cipher=? WHERE enrollment_ref=?",
          )
          .run(generation + 1, cleanup, ref);
        return { revoked: true as const, generation: generation + 1, cleanup_pending: !!cleanup };
      })();
    });
  }
  confirmCleanup(ref: string, generation: number): Promise<{ cleanup_pending: false }> {
    return this.#run(async () => {
      if (!uuid(ref) || !Number.isSafeInteger(generation)) fail();
      const row = this.#db
        .query("SELECT * FROM enrollments WHERE enrollment_ref=?")
        .get(ref) as Enrollment | null;
      if (
        !row?.terminal ||
        row.revoked_generation !== generation ||
        !this.options.cleanupAcknowledged ||
        !(await this.options.cleanupAcknowledged({ enrollment_ref: ref, generation }))
      )
        fail();
      this.#db
        .query("UPDATE enrollments SET cleanup_cipher=NULL WHERE enrollment_ref=? AND terminal=1")
        .run(ref);
      return { cleanup_pending: false };
    });
  }
  close() {
    if (this.#closed) return;
    this.#closed = true;
    this.#signer.zeroize();
    this.#db.close();
  }
  toJSON() {
    return "[REDACTED]";
  }
}

async function encrypt(root: CryptoKey, value: SecretBytes, context: string): Promise<Uint8Array> {
  const nonce = crypto.getRandomValues(new Uint8Array(12)),
    copy = value.expose((bytes) => bytes.slice());
  try {
    const encrypted = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: nonce, additionalData: new TextEncoder().encode(context) },
        root,
        copy,
      ),
    );
    return new Uint8Array([...nonce, ...encrypted]);
  } finally {
    copy.fill(0);
  }
}
async function decrypt(root: CryptoKey, value: Uint8Array, context: string): Promise<SecretBytes> {
  const plain = new Uint8Array(
    await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: value.slice(0, 12),
        additionalData: new TextEncoder().encode(context),
      },
      root,
      value.slice(12),
    ),
  );
  try {
    return SecretBytes.fromBytes(plain);
  } finally {
    plain.fill(0);
  }
}
