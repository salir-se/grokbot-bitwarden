import type { SessionChallenge } from "./view-model.ts";

interface CachedConfirmation {
  code: string;
  id: string;
  revision: number;
  expiresAt: number;
  cachedUntil: number;
}

const key = (room: string) => `gbb-confirmation:${room}`;

function read(storage: Storage | undefined, room: string): CachedConfirmation | null {
  try {
    const raw = storage?.getItem(key(room));
    if (!raw || raw.length > 512) return null;
    const value = JSON.parse(raw);
    if (
      !value ||
      Object.keys(value).sort().join() !== "cachedUntil,code,expiresAt,id,revision" ||
      typeof value.code !== "string" ||
      !/^[0-9]{6}$/.test(value.code) ||
      typeof value.id !== "string" ||
      !/^[A-Za-z0-9_-]{22}$/.test(value.id) ||
      !Number.isSafeInteger(value.revision) ||
      value.revision < 0 ||
      !Number.isSafeInteger(value.expiresAt) ||
      value.expiresAt <= 0 ||
      !Number.isSafeInteger(value.cachedUntil) ||
      value.cachedUntil <= 0
    )
      return null;
    return value;
  } catch {
    return null;
  }
}

/** Only this tab's short-lived confirmation is retained; no vault material enters storage. */
export function saveConfirmation(
  storage: Storage | undefined,
  room: string,
  challenge: SessionChallenge,
  revision: number,
  now = Date.now(),
): void {
  if (
    !challenge.id ||
    !/^[A-Za-z0-9_-]{22}$/.test(challenge.id) ||
    typeof challenge.code !== "string" ||
    !/^[0-9]{6}$/.test(challenge.code) ||
    typeof challenge.expiresAt !== "number" ||
    !Number.isSafeInteger(challenge.expiresAt) ||
    challenge.expiresAt <= 0 ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !Number.isFinite(challenge.expiresInMs) ||
    challenge.expiresInMs <= 0
  )
    return;
  const previous = read(storage, room);
  const until = Math.floor(now + Math.min(120_000, challenge.expiresInMs));
  const same =
    previous?.id === challenge.id &&
    previous.revision === revision &&
    previous.expiresAt === challenge.expiresAt;
  try {
    storage?.setItem(
      key(room),
      JSON.stringify({
        code: challenge.code,
        id: challenge.id,
        revision,
        expiresAt: challenge.expiresAt,
        cachedUntil: same ? Math.min(previous.cachedUntil, until) : until,
      }),
    );
  } catch {
    // Storage refusal leaves the current live code usable without persisting it.
  }
}

export function restoreConfirmation(
  storage: Storage | undefined,
  room: string,
  challenge: SessionChallenge,
  revision: number,
  now = Date.now(),
): { code: string; expiresInMs: number } | null {
  const cached = read(storage, room);
  if (
    cached &&
    cached.id === challenge.id &&
    cached.revision === revision &&
    cached.expiresAt === challenge.expiresAt &&
    Number.isFinite(challenge.expiresInMs) &&
    challenge.expiresInMs > 0 &&
    now < cached.cachedUntil
  )
    return {
      code: cached.code,
      expiresInMs: Math.min(challenge.expiresInMs, cached.cachedUntil - now),
    };
  clearConfirmation(storage, room);
  return null;
}

export function clearConfirmation(storage: Storage | undefined, room: string): void {
  try {
    storage?.removeItem(key(room));
  } catch {
    // No browser storage permission is required for the manual pairing flow.
  }
}
