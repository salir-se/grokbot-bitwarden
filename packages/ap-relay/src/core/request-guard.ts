/**
 * Durable-Object-backed approval-fatigue, request deduplication, idempotency,
 * loop-guard, post-denial exponential backoff, fail-closed quiet-hours, and
 * owner kill-switch enforcement for PresenceBindingDurableObject (M3b / GCI-09).
 */

export const MAX_REQUEST_HISTORY = 1024;
export const MAX_IDEMPOTENCY_HISTORY = 1024;
export const LOOP_WINDOW_MS = 60_000;
export const MAX_ATTEMPTS_PER_SCOPE = 5;
export const MAX_ATTEMPTS_PER_CONNECTION = 10;
export const BACKOFF_BASE_MS = 15_000;
export const BACKOFF_MAX_MS = 600_000;

export const GUARD_ERROR_CODES = [
  "KILL_SWITCH_ACTIVE",
  "QUIET_HOURS_ACTIVE",
  "IDEMPOTENCY_CONFLICT",
  "LOOP_GUARD_TRIGGERED",
  "RATE_LIMITED",
  "FORBIDDEN",
  "APPROVAL_DENIED",
  "SUBMISSION_UNKNOWN",
  "GRANT_GONE",
  "HOST_MISMATCH",
  "INVALID_ARGUMENT",
  "LEAKED_TOKEN_REJECTED",
  "INTERNAL",
  "RELAY_UNAVAILABLE",
  "USER_CLIENT_OFFLINE",
  "USER_CLIENT_LOCKED",
  "SOURCE_UNAVAILABLE",
] as const;

export type GuardErrorCode = (typeof GUARD_ERROR_CODES)[number];

const RETRY_SAFE_ERROR_CODES = new Set<string>([
  "RATE_LIMITED",
  "RELAY_UNAVAILABLE",
  "USER_CLIENT_OFFLINE",
  "USER_CLIENT_LOCKED",
  "SOURCE_UNAVAILABLE",
]);

export function isSafeToRetryForError(code: string): boolean {
  return RETRY_SAFE_ERROR_CODES.has(code);
}

export interface GuardErrorEnvelope {
  readonly code: GuardErrorCode;
  readonly message: string;
  readonly isSafeToRetry: boolean;
  readonly retry_after_s?: number;
}

export function buildGuardErrorEnvelope(params: {
  code: GuardErrorCode;
  message: string;
  retry_after_s?: number;
}): GuardErrorEnvelope {
  return {
    code: params.code,
    message: params.message,
    isSafeToRetry: isSafeToRetryForError(params.code),
    ...(params.retry_after_s !== undefined ? { retry_after_s: params.retry_after_s } : {}),
  };
}

export interface GuardStorage {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete?(key: string): Promise<boolean | void>;
}

export interface RequestIntent {
  readonly user_id: string;
  readonly connection_id: string;
  readonly conversation_id: string;
  readonly agent_id: string;
  readonly browser_id: string;
  readonly operation: string;
  readonly target_origin: string;
  readonly item_ref_or_query_hash: string;
}

export interface KillSwitchState {
  readonly active: boolean;
  readonly reason: string | null;
  readonly activatedAt: number | null;
  readonly activatedBy: string | null;
}

export interface QuietHoursConfig {
  readonly enabled: boolean;
  readonly startMinutesUtc: number;
  readonly endMinutesUtc: number;
}

export interface DropCounters {
  kill_switch: number;
  quiet_hours: number;
  idempotency_mismatch: number;
  loop_guard: number;
  post_denial_backoff: number;
  duplicate_request: number;
}

export interface LoopWindowState {
  byConnection: number[];
  byScope: Record<string, number[]>;
}

export interface DenialBackoffState {
  readonly consecutiveDenials: number;
  readonly backoffUntil: number;
  readonly lastDeniedAt: number;
}

export type RequestOutcomeStatus = "pending" | "approved" | "denied" | "dropped";

export interface StoredOutcome {
  readonly ok: boolean;
  readonly status: RequestOutcomeStatus;
  readonly code?: GuardErrorCode;
  readonly message?: string;
  readonly isSafeToRetry: boolean;
  readonly retry_after_s?: number;
  readonly request_id: string;
  readonly fingerprint: string;
  readonly recordedAt: number;
}

export interface StoredRequestRecord {
  readonly request_id: string;
  readonly idempotency_key?: string;
  readonly fingerprint: string;
  readonly scope: string;
  readonly status: RequestOutcomeStatus;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly outcome: StoredOutcome;
}

export interface StoredIdempotencyRecord {
  readonly idempotency_key: string;
  readonly fingerprint: string;
  readonly request_id: string;
  readonly scope: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly outcome: StoredOutcome;
}

export interface GuardCheckInput {
  readonly request_id: string;
  readonly idempotency_key?: string;
  readonly scope?: string;
  readonly intent: RequestIntent;
}

export interface GuardCheckResult {
  readonly ok: boolean;
  readonly allowed: boolean;
  readonly code?: GuardErrorCode;
  readonly message?: string;
  readonly retry_after_s?: number;
  readonly isSafeToRetry: boolean;
  readonly cached?: boolean;
  readonly cachedOutcome?: StoredOutcome;
  readonly request_id?: string;
  readonly fingerprint?: string;
  readonly dropCounters: DropCounters;
}

export interface GuardOutcomeInput {
  readonly request_id: string;
  readonly outcome: "approved" | "denied" | "dropped";
  readonly scope?: string;
  readonly idempotency_key?: string;
  readonly error_code?: GuardErrorCode;
  readonly message?: string;
  readonly retry_after_s?: number;
}

export interface GuardOutcomeResult {
  readonly ok: boolean;
  readonly request_id: string;
  readonly status: "approved" | "denied" | "dropped";
  readonly backoff?: DenialBackoffState | null;
  readonly dropCounters: DropCounters;
}

export interface GuardPolicyInput {
  readonly user_id?: string;
  readonly killSwitch?: { readonly active: boolean; readonly reason?: string | null };
  readonly quietHours?: QuietHoursConfig;
}

export interface GuardPolicyResult {
  readonly ok: boolean;
  readonly killSwitch: KillSwitchState;
  readonly quietHours: QuietHoursConfig;
}

export interface ActiveBackoffDiagnostic extends DenialBackoffState {
  readonly retry_after_s: number;
}

export interface GuardDiagnosticsResult {
  readonly ok: true;
  readonly killSwitch: KillSwitchState;
  readonly quietHours: QuietHoursConfig;
  readonly dropCounters: DropCounters;
  readonly activeBackoff: Record<string, ActiveBackoffDiagnostic>;
}

const KEY_KILL_SWITCH = "killSwitch";
const KEY_QUIET_HOURS = "quietHours";
const KEY_DROP_COUNTERS = "dropCounters";
const KEY_LOOP_WINDOW = "loopWindow";
const KEY_REQ_INDEX = "reqIndex";
const KEY_IDEM_INDEX = "idemIndex";
const KEY_BACKOFF_SCOPES = "backoffScopes";

const REQUEST_ID_RE = /^[a-zA-Z0-9_.:-]{1,128}$/;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function defaultKillSwitch(): KillSwitchState {
  return { active: false, reason: null, activatedAt: null, activatedBy: null };
}

function defaultQuietHours(): QuietHoursConfig {
  return { enabled: false, startMinutesUtc: 0, endMinutesUtc: 0 };
}

function defaultDropCounters(): DropCounters {
  return {
    kill_switch: 0,
    quiet_hours: 0,
    idempotency_mismatch: 0,
    loop_guard: 0,
    post_denial_backoff: 0,
    duplicate_request: 0,
  };
}

async function deleteKey(storage: GuardStorage, key: string): Promise<void> {
  if (typeof storage.delete === "function") {
    await storage.delete(key);
  } else {
    await storage.put(key, undefined);
  }
}

export function canonicalizeJsonValue(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : canonicalizeJsonValue(item))).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const entries: string[] = [];
  for (const key of keys) {
    const val = obj[key];
    if (val !== undefined) {
      entries.push(`${JSON.stringify(key)}:${canonicalizeJsonValue(val)}`);
    }
  }
  return `{${entries.join(",")}}`;
}

export async function canonicalRequestFingerprint(intent: RequestIntent): Promise<string> {
  const canonicalPayload = {
    user_id: intent.user_id,
    connection_id: intent.connection_id,
    conversation_id: intent.conversation_id,
    agent_id: intent.agent_id,
    browser_id: intent.browser_id,
    operation: intent.operation,
    target_origin: intent.target_origin,
    item_ref_or_query_hash: intent.item_ref_or_query_hash,
  };
  const encoded = new TextEncoder().encode(canonicalizeJsonValue(canonicalPayload));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoded));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function isValidRequestIntent(raw: unknown): raw is RequestIntent {
  if (!isPlainRecord(raw)) return false;
  const requiredFields = [
    "user_id",
    "connection_id",
    "conversation_id",
    "agent_id",
    "browser_id",
    "operation",
    "target_origin",
    "item_ref_or_query_hash",
  ] as const;
  const keys = Object.keys(raw);
  if (
    keys.length !== requiredFields.length ||
    keys.some((k) => !requiredFields.includes(k as (typeof requiredFields)[number]))
  ) {
    return false;
  }
  for (const field of requiredFields) {
    const val = raw[field];
    if (typeof val !== "string" || val.trim().length === 0 || val.length > 512) {
      return false;
    }
  }
  return true;
}

export function validateQuietHoursConfig(raw: unknown): QuietHoursConfig | null {
  if (!isPlainRecord(raw)) return null;
  const allowedKeys = ["enabled", "startMinutesUtc", "endMinutesUtc"];
  if (Object.keys(raw).some((k) => !allowedKeys.includes(k))) return null;
  if (
    typeof raw.enabled !== "boolean" ||
    typeof raw.startMinutesUtc !== "number" ||
    typeof raw.endMinutesUtc !== "number" ||
    !Number.isSafeInteger(raw.startMinutesUtc) ||
    !Number.isSafeInteger(raw.endMinutesUtc) ||
    raw.startMinutesUtc < 0 ||
    raw.startMinutesUtc > 1439 ||
    raw.endMinutesUtc < 0 ||
    raw.endMinutesUtc > 1439
  ) {
    return null;
  }
  if (raw.enabled && raw.startMinutesUtc === raw.endMinutesUtc) {
    return null;
  }
  return {
    enabled: raw.enabled,
    startMinutesUtc: raw.startMinutesUtc,
    endMinutesUtc: raw.endMinutesUtc,
  };
}

export function evaluateQuietHours(
  raw: unknown,
  nowMs: number,
): {
  readonly active: boolean;
  readonly corrupt: boolean;
  readonly config: QuietHoursConfig | null;
} {
  if (raw === undefined) {
    return { active: false, corrupt: false, config: defaultQuietHours() };
  }
  const config = validateQuietHoursConfig(raw);
  if (!config) {
    return { active: true, corrupt: true, config: null };
  }
  if (!config.enabled) {
    return { active: false, corrupt: false, config };
  }
  const date = new Date(nowMs);
  const minuteOfDay = date.getUTCHours() * 60 + date.getUTCMinutes();
  const active =
    config.startMinutesUtc < config.endMinutesUtc
      ? config.startMinutesUtc <= minuteOfDay && minuteOfDay < config.endMinutesUtc
      : minuteOfDay >= config.startMinutesUtc || minuteOfDay < config.endMinutesUtc;
  return { active, corrupt: false, config };
}

function readKillSwitch(raw: unknown): {
  readonly state: KillSwitchState;
  readonly corrupt: boolean;
} {
  if (raw === undefined) {
    return { state: defaultKillSwitch(), corrupt: false };
  }
  if (!isPlainRecord(raw) || typeof raw.active !== "boolean") {
    return {
      state: {
        active: true,
        reason: "corrupt_kill_switch_state",
        activatedAt: null,
        activatedBy: null,
      },
      corrupt: true,
    };
  }
  return {
    state: {
      active: raw.active,
      reason: typeof raw.reason === "string" ? raw.reason : null,
      activatedAt: typeof raw.activatedAt === "number" ? raw.activatedAt : null,
      activatedBy: typeof raw.activatedBy === "string" ? raw.activatedBy : null,
    },
    corrupt: false,
  };
}

async function readDropCounters(storage: GuardStorage): Promise<DropCounters> {
  const stored = await storage.get<Partial<DropCounters>>(KEY_DROP_COUNTERS);
  const base = defaultDropCounters();
  if (!isPlainRecord(stored)) return base;
  for (const key of Object.keys(base) as Array<keyof DropCounters>) {
    const val = stored[key];
    if (typeof val === "number" && Number.isSafeInteger(val) && val >= 0) {
      base[key] = val;
    }
  }
  return base;
}

async function persistRequestRecord(
  storage: GuardStorage,
  record: StoredRequestRecord,
): Promise<void> {
  const index = (await storage.get<string[]>(KEY_REQ_INDEX)) ?? [];
  const nextIndex = index.filter((id) => id !== record.request_id);
  nextIndex.push(record.request_id);
  while (nextIndex.length > MAX_REQUEST_HISTORY) {
    const evicted = nextIndex.shift();
    if (evicted) {
      await deleteKey(storage, `req:${evicted}`);
    }
  }
  await storage.put(`req:${record.request_id}`, record);
  await storage.put(KEY_REQ_INDEX, nextIndex);
}

async function persistIdempotencyRecord(
  storage: GuardStorage,
  record: StoredIdempotencyRecord,
): Promise<void> {
  const index = (await storage.get<string[]>(KEY_IDEM_INDEX)) ?? [];
  const nextIndex = index.filter((key) => key !== record.idempotency_key);
  nextIndex.push(record.idempotency_key);
  while (nextIndex.length > MAX_IDEMPOTENCY_HISTORY) {
    const evicted = nextIndex.shift();
    if (evicted) {
      await deleteKey(storage, `idem:${evicted}`);
    }
  }
  await storage.put(`idem:${record.idempotency_key}`, record);
  await storage.put(KEY_IDEM_INDEX, nextIndex);
}

export function deriveGuardScope(intent: RequestIntent, explicitScope?: string): string {
  if (typeof explicitScope === "string" && explicitScope.trim().length > 0) {
    return explicitScope.trim();
  }
  return intent.target_origin;
}

export function isValidGuardCheckInput(raw: unknown): raw is GuardCheckInput {
  if (!isPlainRecord(raw)) return false;
  const allowed = ["request_id", "idempotency_key", "scope", "intent"];
  if (Object.keys(raw).some((k) => !allowed.includes(k))) return false;
  if (typeof raw.request_id !== "string" || !REQUEST_ID_RE.test(raw.request_id)) return false;
  if (
    raw.idempotency_key !== undefined &&
    (typeof raw.idempotency_key !== "string" || !REQUEST_ID_RE.test(raw.idempotency_key))
  ) {
    return false;
  }
  if (
    raw.scope !== undefined &&
    (typeof raw.scope !== "string" || raw.scope.trim().length === 0 || raw.scope.length > 256)
  ) {
    return false;
  }
  return isValidRequestIntent(raw.intent);
}

export function isValidGuardOutcomeInput(raw: unknown): raw is GuardOutcomeInput {
  if (!isPlainRecord(raw)) return false;
  const allowed = [
    "request_id",
    "outcome",
    "scope",
    "idempotency_key",
    "error_code",
    "message",
    "retry_after_s",
  ];
  if (Object.keys(raw).some((k) => !allowed.includes(k))) return false;
  if (typeof raw.request_id !== "string" || !REQUEST_ID_RE.test(raw.request_id)) return false;
  if (raw.outcome !== "approved" && raw.outcome !== "denied" && raw.outcome !== "dropped") {
    return false;
  }
  if (
    raw.scope !== undefined &&
    (typeof raw.scope !== "string" || raw.scope.trim().length === 0 || raw.scope.length > 256)
  ) {
    return false;
  }
  if (
    raw.idempotency_key !== undefined &&
    (typeof raw.idempotency_key !== "string" || !REQUEST_ID_RE.test(raw.idempotency_key))
  ) {
    return false;
  }
  if (
    raw.error_code !== undefined &&
    (typeof raw.error_code !== "string" ||
      !GUARD_ERROR_CODES.includes(raw.error_code as GuardErrorCode))
  ) {
    return false;
  }
  if (raw.message !== undefined && (typeof raw.message !== "string" || raw.message.length > 512)) {
    return false;
  }
  if (
    raw.retry_after_s !== undefined &&
    (typeof raw.retry_after_s !== "number" ||
      !Number.isSafeInteger(raw.retry_after_s) ||
      raw.retry_after_s < 1)
  ) {
    return false;
  }
  return true;
}

export function isValidGuardPolicyInput(raw: unknown): raw is GuardPolicyInput {
  if (!isPlainRecord(raw)) return false;
  const allowed = ["user_id", "killSwitch", "quietHours"];
  if (Object.keys(raw).some((k) => !allowed.includes(k))) return false;
  if (raw.killSwitch === undefined && raw.quietHours === undefined) return false;
  if (raw.user_id !== undefined && (typeof raw.user_id !== "string" || raw.user_id.length > 256)) {
    return false;
  }
  if (raw.killSwitch !== undefined) {
    if (!isPlainRecord(raw.killSwitch)) return false;
    const ksKeys = ["active", "reason"];
    if (Object.keys(raw.killSwitch).some((k) => !ksKeys.includes(k))) return false;
    if (typeof raw.killSwitch.active !== "boolean") return false;
    if (
      raw.killSwitch.reason !== undefined &&
      raw.killSwitch.reason !== null &&
      (typeof raw.killSwitch.reason !== "string" || raw.killSwitch.reason.length > 256)
    ) {
      return false;
    }
  }
  if (raw.quietHours !== undefined && !validateQuietHoursConfig(raw.quietHours)) {
    return false;
  }
  return true;
}

export async function evaluateGuardCheck(
  storage: GuardStorage,
  input: GuardCheckInput,
  nowMs: number,
): Promise<GuardCheckResult> {
  const scope = deriveGuardScope(input.intent, input.scope);
  const fingerprint = await canonicalRequestFingerprint(input.intent);
  const dropCounters = await readDropCounters(storage);

  // 1. Owner kill switch
  const { state: killSwitch } = readKillSwitch(await storage.get(KEY_KILL_SWITCH));
  if (killSwitch.active) {
    dropCounters.kill_switch += 1;
    await storage.put(KEY_DROP_COUNTERS, dropCounters);
    const message = killSwitch.reason
      ? `Kill switch is active: ${killSwitch.reason}`
      : "Kill switch is active";
    const outcome: StoredOutcome = {
      ok: false,
      status: "dropped",
      code: "KILL_SWITCH_ACTIVE",
      message,
      isSafeToRetry: false,
      request_id: input.request_id,
      fingerprint,
      recordedAt: nowMs,
    };
    await persistRequestRecord(storage, {
      request_id: input.request_id,
      ...(input.idempotency_key ? { idempotency_key: input.idempotency_key } : {}),
      fingerprint,
      scope,
      status: "dropped",
      createdAt: nowMs,
      updatedAt: nowMs,
      outcome,
    });
    return {
      ok: false,
      allowed: false,
      code: "KILL_SWITCH_ACTIVE",
      message,
      isSafeToRetry: false,
      request_id: input.request_id,
      fingerprint,
      dropCounters,
    };
  }

  // 2. Fail-closed quiet hours
  const quiet = evaluateQuietHours(await storage.get(KEY_QUIET_HOURS), nowMs);
  if (quiet.active) {
    dropCounters.quiet_hours += 1;
    await storage.put(KEY_DROP_COUNTERS, dropCounters);
    const message = quiet.corrupt
      ? "Quiet hours configuration is invalid; failing closed"
      : "Quiet hours are currently active";
    const outcome: StoredOutcome = {
      ok: false,
      status: "dropped",
      code: "QUIET_HOURS_ACTIVE",
      message,
      isSafeToRetry: false,
      request_id: input.request_id,
      fingerprint,
      recordedAt: nowMs,
    };
    await persistRequestRecord(storage, {
      request_id: input.request_id,
      ...(input.idempotency_key ? { idempotency_key: input.idempotency_key } : {}),
      fingerprint,
      scope,
      status: "dropped",
      createdAt: nowMs,
      updatedAt: nowMs,
      outcome,
    });
    return {
      ok: false,
      allowed: false,
      code: "QUIET_HOURS_ACTIVE",
      message,
      isSafeToRetry: false,
      request_id: input.request_id,
      fingerprint,
      dropCounters,
    };
  }

  // 3. Optional caller idempotency_key + canonical SHA-256 fingerprint
  if (input.idempotency_key) {
    const existingIdem = await storage.get<StoredIdempotencyRecord>(
      `idem:${input.idempotency_key}`,
    );
    if (existingIdem) {
      if (existingIdem.fingerprint !== fingerprint) {
        dropCounters.idempotency_mismatch += 1;
        await storage.put(KEY_DROP_COUNTERS, dropCounters);
        const message = "idempotency_key was previously used with a different request intent";
        const outcome: StoredOutcome = {
          ok: false,
          status: "dropped",
          code: "IDEMPOTENCY_CONFLICT",
          message,
          isSafeToRetry: false,
          request_id: input.request_id,
          fingerprint,
          recordedAt: nowMs,
        };
        await persistRequestRecord(storage, {
          request_id: input.request_id,
          idempotency_key: input.idempotency_key,
          fingerprint,
          scope,
          status: "dropped",
          createdAt: nowMs,
          updatedAt: nowMs,
          outcome,
        });
        return {
          ok: false,
          allowed: false,
          code: "IDEMPOTENCY_CONFLICT",
          message,
          isSafeToRetry: false,
          request_id: input.request_id,
          fingerprint,
          dropCounters,
        };
      }
      return {
        ok: existingIdem.outcome.ok,
        allowed: false,
        ...(existingIdem.outcome.code ? { code: existingIdem.outcome.code } : {}),
        ...(existingIdem.outcome.message ? { message: existingIdem.outcome.message } : {}),
        ...(existingIdem.outcome.retry_after_s !== undefined
          ? { retry_after_s: existingIdem.outcome.retry_after_s }
          : {}),
        isSafeToRetry: existingIdem.outcome.isSafeToRetry,
        cached: true,
        cachedOutcome: existingIdem.outcome,
        request_id: existingIdem.request_id,
        fingerprint,
        dropCounters,
      };
    }
  }

  // 4. Persisted request_id deduplication (approved + denied + dropped)
  const existingReq = await storage.get<StoredRequestRecord>(`req:${input.request_id}`);
  if (existingReq) {
    if (existingReq.fingerprint !== fingerprint) {
      dropCounters.idempotency_mismatch += 1;
      await storage.put(KEY_DROP_COUNTERS, dropCounters);
      return {
        ok: false,
        allowed: false,
        code: "IDEMPOTENCY_CONFLICT",
        message: "request_id was previously used with a different request intent",
        isSafeToRetry: false,
        request_id: input.request_id,
        fingerprint,
        dropCounters,
      };
    }
    dropCounters.duplicate_request += 1;
    await storage.put(KEY_DROP_COUNTERS, dropCounters);
    return {
      ok: existingReq.outcome.ok,
      allowed: false,
      ...(existingReq.outcome.code ? { code: existingReq.outcome.code } : {}),
      ...(existingReq.outcome.message ? { message: existingReq.outcome.message } : {}),
      ...(existingReq.outcome.retry_after_s !== undefined
        ? { retry_after_s: existingReq.outcome.retry_after_s }
        : {}),
      isSafeToRetry: existingReq.outcome.isSafeToRetry,
      cached: true,
      cachedOutcome: existingReq.outcome,
      request_id: input.request_id,
      fingerprint,
      dropCounters,
    };
  }

  // 5. Sliding-window loop guard (5/60s per scope, 10/60s per connection)
  const rawLoop = await storage.get<LoopWindowState>(KEY_LOOP_WINDOW);
  const cutoff = nowMs - LOOP_WINDOW_MS;
  const byConnection = (rawLoop?.byConnection ?? []).filter((ts) => ts > cutoff);
  const prunedByScope: Record<string, number[]> = {};
  if (rawLoop?.byScope) {
    for (const [k, list] of Object.entries(rawLoop.byScope)) {
      const kept = list.filter((ts) => ts > cutoff);
      if (kept.length > 0) {
        prunedByScope[k] = kept;
      }
    }
  }
  const scopeAttempts = prunedByScope[scope] ?? [];
  if (
    scopeAttempts.length >= MAX_ATTEMPTS_PER_SCOPE ||
    byConnection.length >= MAX_ATTEMPTS_PER_CONNECTION
  ) {
    dropCounters.loop_guard += 1;
    await storage.put(KEY_DROP_COUNTERS, dropCounters);
    await storage.put(KEY_LOOP_WINDOW, { byConnection, byScope: prunedByScope });
    const message =
      scopeAttempts.length >= MAX_ATTEMPTS_PER_SCOPE
        ? "Loop guard triggered: exceeded 5 attempts per 60s for target scope"
        : "Loop guard triggered: exceeded 10 attempts per 60s for connection";
    const outcome: StoredOutcome = {
      ok: false,
      status: "dropped",
      code: "LOOP_GUARD_TRIGGERED",
      message,
      isSafeToRetry: false,
      request_id: input.request_id,
      fingerprint,
      recordedAt: nowMs,
    };
    await persistRequestRecord(storage, {
      request_id: input.request_id,
      ...(input.idempotency_key ? { idempotency_key: input.idempotency_key } : {}),
      fingerprint,
      scope,
      status: "dropped",
      createdAt: nowMs,
      updatedAt: nowMs,
      outcome,
    });
    return {
      ok: false,
      allowed: false,
      code: "LOOP_GUARD_TRIGGERED",
      message,
      isSafeToRetry: false,
      request_id: input.request_id,
      fingerprint,
      dropCounters,
    };
  }

  byConnection.push(nowMs);
  prunedByScope[scope] = [...scopeAttempts, nowMs];
  await storage.put(KEY_LOOP_WINDOW, { byConnection, byScope: prunedByScope });

  // 6. Post-denial exponential backoff
  const backoff = await storage.get<DenialBackoffState>(`denialBackoff:${scope}`);
  if (backoff && nowMs < backoff.backoffUntil) {
    const retry_after_s = Math.max(1, Math.ceil((backoff.backoffUntil - nowMs) / 1000));
    dropCounters.post_denial_backoff += 1;
    await storage.put(KEY_DROP_COUNTERS, dropCounters);
    const message = "Post-denial backoff active for target scope";
    const outcome: StoredOutcome = {
      ok: false,
      status: "dropped",
      code: "RATE_LIMITED",
      message,
      isSafeToRetry: true,
      retry_after_s,
      request_id: input.request_id,
      fingerprint,
      recordedAt: nowMs,
    };
    await persistRequestRecord(storage, {
      request_id: input.request_id,
      ...(input.idempotency_key ? { idempotency_key: input.idempotency_key } : {}),
      fingerprint,
      scope,
      status: "dropped",
      createdAt: nowMs,
      updatedAt: nowMs,
      outcome,
    });
    return {
      ok: false,
      allowed: false,
      code: "RATE_LIMITED",
      message,
      retry_after_s,
      isSafeToRetry: true,
      request_id: input.request_id,
      fingerprint,
      dropCounters,
    };
  }

  // Admitted: persist pending request & optional idempotency record
  const pendingOutcome: StoredOutcome = {
    ok: true,
    status: "pending",
    isSafeToRetry: false,
    request_id: input.request_id,
    fingerprint,
    recordedAt: nowMs,
  };
  await persistRequestRecord(storage, {
    request_id: input.request_id,
    ...(input.idempotency_key ? { idempotency_key: input.idempotency_key } : {}),
    fingerprint,
    scope,
    status: "pending",
    createdAt: nowMs,
    updatedAt: nowMs,
    outcome: pendingOutcome,
  });
  if (input.idempotency_key) {
    await persistIdempotencyRecord(storage, {
      idempotency_key: input.idempotency_key,
      fingerprint,
      request_id: input.request_id,
      scope,
      createdAt: nowMs,
      updatedAt: nowMs,
      outcome: pendingOutcome,
    });
  }

  return {
    ok: true,
    allowed: true,
    isSafeToRetry: false,
    request_id: input.request_id,
    fingerprint,
    dropCounters,
  };
}

export async function recordGuardOutcome(
  storage: GuardStorage,
  input: GuardOutcomeInput,
  nowMs: number,
): Promise<GuardOutcomeResult> {
  const existingReq = await storage.get<StoredRequestRecord>(`req:${input.request_id}`);
  const scope = input.scope?.trim() || existingReq?.scope || "default";
  const fingerprint =
    existingReq?.fingerprint ??
    (await canonicalRequestFingerprint({
      user_id: "unknown",
      connection_id: "unknown",
      conversation_id: "unknown",
      agent_id: "unknown",
      browser_id: "unknown",
      operation: "unknown",
      target_origin: scope,
      item_ref_or_query_hash: input.request_id,
    }));
  const idempotencyKey = input.idempotency_key ?? existingReq?.idempotency_key;
  const code: GuardErrorCode | undefined =
    input.outcome === "approved"
      ? undefined
      : (input.error_code ?? (input.outcome === "denied" ? "APPROVAL_DENIED" : "INTERNAL"));
  const isSafeToRetry = code ? isSafeToRetryForError(code) : false;
  const storedOutcome: StoredOutcome = {
    ok: input.outcome === "approved",
    status: input.outcome,
    ...(code ? { code } : {}),
    ...(input.message ? { message: input.message } : {}),
    isSafeToRetry,
    ...(input.retry_after_s !== undefined ? { retry_after_s: input.retry_after_s } : {}),
    request_id: input.request_id,
    fingerprint,
    recordedAt: nowMs,
  };

  await persistRequestRecord(storage, {
    request_id: input.request_id,
    ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
    fingerprint,
    scope,
    status: input.outcome,
    createdAt: existingReq?.createdAt ?? nowMs,
    updatedAt: nowMs,
    outcome: storedOutcome,
  });

  if (idempotencyKey) {
    const existingIdem = await storage.get<StoredIdempotencyRecord>(`idem:${idempotencyKey}`);
    await persistIdempotencyRecord(storage, {
      idempotency_key: idempotencyKey,
      fingerprint: existingIdem?.fingerprint ?? fingerprint,
      request_id: input.request_id,
      scope,
      createdAt: existingIdem?.createdAt ?? nowMs,
      updatedAt: nowMs,
      outcome: storedOutcome,
    });
  }

  let backoff: DenialBackoffState | null = null;
  if (input.outcome === "denied") {
    const prev = await storage.get<DenialBackoffState>(`denialBackoff:${scope}`);
    const consecutiveDenials = (prev?.consecutiveDenials ?? 0) + 1;
    const delayMs = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (consecutiveDenials - 1));
    backoff = {
      consecutiveDenials,
      backoffUntil: nowMs + delayMs,
      lastDeniedAt: nowMs,
    };
    await storage.put(`denialBackoff:${scope}`, backoff);
    const scopes = (await storage.get<string[]>(KEY_BACKOFF_SCOPES)) ?? [];
    if (!scopes.includes(scope)) {
      await storage.put(KEY_BACKOFF_SCOPES, [...scopes, scope]);
    }
  } else if (input.outcome === "approved") {
    await deleteKey(storage, `denialBackoff:${scope}`);
    const scopes = (await storage.get<string[]>(KEY_BACKOFF_SCOPES)) ?? [];
    if (scopes.includes(scope)) {
      await storage.put(
        KEY_BACKOFF_SCOPES,
        scopes.filter((s) => s !== scope),
      );
    }
  } else {
    backoff = (await storage.get<DenialBackoffState>(`denialBackoff:${scope}`)) ?? null;
  }

  const dropCounters = await readDropCounters(storage);
  return {
    ok: true,
    request_id: input.request_id,
    status: input.outcome,
    backoff,
    dropCounters,
  };
}

export async function updateGuardPolicy(
  storage: GuardStorage,
  input: GuardPolicyInput,
  nowMs: number,
): Promise<GuardPolicyResult> {
  let killSwitch = readKillSwitch(await storage.get(KEY_KILL_SWITCH)).state;
  if (input.killSwitch !== undefined) {
    killSwitch = input.killSwitch.active
      ? {
          active: true,
          reason: input.killSwitch.reason ?? null,
          activatedAt: nowMs,
          activatedBy: input.user_id ?? "owner",
        }
      : defaultKillSwitch();
    await storage.put(KEY_KILL_SWITCH, killSwitch);
  }

  const storedQuiet = await storage.get(KEY_QUIET_HOURS);
  let quietHours =
    storedQuiet === undefined
      ? defaultQuietHours()
      : (validateQuietHoursConfig(storedQuiet) ?? {
          enabled: true,
          startMinutesUtc: 0,
          endMinutesUtc: 1439,
        });
  if (input.quietHours !== undefined) {
    const validated = validateQuietHoursConfig(input.quietHours);
    if (!validated) {
      throw new Error("Invalid quietHours policy");
    }
    quietHours = validated;
    await storage.put(KEY_QUIET_HOURS, quietHours);
  }

  return { ok: true, killSwitch, quietHours };
}

export async function getGuardDiagnostics(
  storage: GuardStorage,
  nowMs: number,
): Promise<GuardDiagnosticsResult> {
  const { state: killSwitch } = readKillSwitch(await storage.get(KEY_KILL_SWITCH));
  const rawQuiet = await storage.get(KEY_QUIET_HOURS);
  const quietHours =
    rawQuiet === undefined
      ? defaultQuietHours()
      : (validateQuietHoursConfig(rawQuiet) ?? {
          enabled: true,
          startMinutesUtc: 0,
          endMinutesUtc: 1439,
        });
  const dropCounters = await readDropCounters(storage);
  const scopes = (await storage.get<string[]>(KEY_BACKOFF_SCOPES)) ?? [];
  const activeBackoff: Record<string, ActiveBackoffDiagnostic> = {};
  for (const scope of scopes) {
    const state = await storage.get<DenialBackoffState>(`denialBackoff:${scope}`);
    if (state && state.consecutiveDenials > 0 && nowMs < state.backoffUntil) {
      activeBackoff[scope] = {
        ...state,
        retry_after_s: Math.max(1, Math.ceil((state.backoffUntil - nowMs) / 1000)),
      };
    }
  }
  return {
    ok: true,
    killSwitch,
    quietHours,
    dropCounters,
    activeBackoff,
  };
}
