/** Bounded definite-length CBOR used by the pinned v0 serde/COSE wire types. */
export type CborValue =
  null | boolean | number | string | Uint8Array | CborValue[] | Map<string | number, CborValue>;

export const MAX_PROTOCOL_FRAME_BYTES = 65_535;

export type ProtocolErrorCode =
  | "MALFORMED_FRAME"
  | "INVALID_STATE"
  | "AUTHENTICATION_FAILED"
  | "REPLAY_DETECTED"
  | "MESSAGE_TOO_OLD"
  | "MESSAGE_FROM_FUTURE"
  | "NOISE_DESYNCHRONIZED"
  | "DESTROYED";

export class ProtocolError extends Error {
  constructor(readonly code: ProtocolErrorCode) {
    super(code);
    this.name = "ProtocolError";
  }
}

export function protocolFailure(code: ProtocolErrorCode = "MALFORMED_FRAME"): never {
  throw new ProtocolError(code);
}

/** Maps retain declaration order, matching ciborium's serde struct serialization. */
export function encodeCbor(value: CborValue): Uint8Array {
  const output: number[] = [];
  const push = (...bytes: number[]) => {
    if (output.length + bytes.length > MAX_PROTOCOL_FRAME_BYTES) protocolFailure();
    output.push(...bytes);
  };
  const head = (major: number, length: number) => {
    if (!Number.isSafeInteger(length) || length < 0) protocolFailure();
    if (length < 24) push((major << 5) | length);
    else if (length <= 0xff) push((major << 5) | 24, length);
    else if (length <= 0xffff) push((major << 5) | 25, length >>> 8, length & 255);
    else if (length <= 0xffffffff) {
      push(
        (major << 5) | 26,
        length >>> 24,
        (length >>> 16) & 255,
        (length >>> 8) & 255,
        length & 255,
      );
    } else {
      const bytes = new Uint8Array(8);
      new DataView(bytes.buffer).setBigUint64(0, BigInt(length));
      push((major << 5) | 27, ...bytes);
    }
  };
  const write = (item: CborValue, depth: number) => {
    if (depth > 16) protocolFailure();
    if (item === null) push(0xf6);
    else if (typeof item === "boolean") push(item ? 0xf5 : 0xf4);
    else if (typeof item === "number") {
      if (!Number.isSafeInteger(item)) protocolFailure();
      head(item >= 0 ? 0 : 1, item >= 0 ? item : -1 - item);
    } else if (typeof item === "string") {
      if (!item.isWellFormed() || item.length > MAX_PROTOCOL_FRAME_BYTES) protocolFailure();
      const bytes = new TextEncoder().encode(item);
      head(3, bytes.length);
      for (const byte of bytes) push(byte);
    } else if (item instanceof Uint8Array) {
      head(2, item.length);
      for (const byte of item) push(byte);
    } else if (Array.isArray(item)) {
      head(4, item.length);
      for (const child of item) write(child, depth + 1);
    } else if (item instanceof Map) {
      head(5, item.size);
      for (const [key, child] of item) {
        if (typeof key !== "string" && typeof key !== "number") protocolFailure();
        write(key, depth + 1);
        write(child, depth + 1);
      }
    } else protocolFailure();
  };
  write(value, 0);
  const encoded = Uint8Array.from(output);
  output.fill(0);
  return encoded;
}

/** Rejects unsupported tags/floats/indefinite values, duplicates and trailing bytes. */
export function decodeCbor(input: Uint8Array): CborValue {
  if (
    !(input instanceof Uint8Array) ||
    input.length === 0 ||
    input.length > MAX_PROTOCOL_FRAME_BYTES
  ) {
    protocolFailure();
  }
  let offset = 0;
  const byte = () => {
    if (offset >= input.length) protocolFailure();
    return input[offset++]!;
  };
  const read = (depth: number): CborValue => {
    if (depth > 16) protocolFailure();
    const first = byte();
    const major = first >>> 5;
    const additional = first & 31;
    if (major === 7) {
      if (first === 0xf4) return false;
      if (first === 0xf5) return true;
      if (first === 0xf6) return null;
      protocolFailure();
    }
    if (major > 5 || additional > 27) protocolFailure();
    let length = additional;
    if (additional >= 24) {
      const size = 2 ** (additional - 24);
      let integer = 0n;
      for (let i = 0; i < size; i++) integer = (integer << 8n) | BigInt(byte());
      if (integer > BigInt(Number.MAX_SAFE_INTEGER)) protocolFailure();
      length = Number(integer);
    }
    if (major === 0) return length;
    if (major === 1) {
      if (!Number.isSafeInteger(-1 - length)) protocolFailure();
      return -1 - length;
    }
    // Every remaining member needs at least one byte; reject enormous length claims first.
    if (length > input.length - offset) protocolFailure();
    if (major === 2 || major === 3) {
      const bytes = input.slice(offset, offset + length);
      offset += length;
      if (major === 2) return bytes;
      try {
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        protocolFailure();
      }
    }
    if (major === 4) {
      const result: CborValue[] = [];
      for (let i = 0; i < length; i++) result.push(read(depth + 1));
      return result;
    }
    const result = new Map<string | number, CborValue>();
    if (length * 2 > input.length - offset) protocolFailure();
    for (let i = 0; i < length; i++) {
      const key = read(depth + 1);
      if ((typeof key !== "string" && typeof key !== "number") || result.has(key))
        protocolFailure();
      result.set(key, read(depth + 1));
    }
    return result;
  };
  const value = read(0);
  if (offset !== input.length) protocolFailure();
  return value;
}

export function cborMap(
  value: CborValue,
  keys: (string | number)[],
): Map<string | number, CborValue> {
  if (
    !(value instanceof Map) ||
    value.size !== keys.length ||
    keys.some((key) => !value.has(key))
  ) {
    protocolFailure();
  }
  return value;
}

/** Rust Vec<u8>/[u8;N] use integer arrays; COSE uses actual CBOR byte strings. */
export function cborBytes(value: CborValue | undefined, length?: number): Uint8Array {
  if (
    !Array.isArray(value) ||
    value.some((b) => typeof b !== "number" || !Number.isInteger(b) || b < 0 || b > 255)
  ) {
    protocolFailure();
  }
  if (length !== undefined && value.length !== length) protocolFailure();
  return Uint8Array.from(value as number[]);
}
