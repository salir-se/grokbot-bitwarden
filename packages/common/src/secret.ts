/**
 * Non-serializable secret byte buffer for Bun/TypeScript (ADR-010, INV-3, SEC-1).
 * Always stores secret material in an ES private Uint8Array and wipes with .fill(0) on zeroize().
 */

const INSPECT_CUSTOM = Symbol.for("nodejs.util.inspect.custom");

export class SecretBytes {
  #buffer: Uint8Array;
  #wiped = false;

  private constructor(bytes: Uint8Array) {
    this.#buffer = bytes;
  }

  static fromBytes(bytes: Uint8Array): SecretBytes {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return new SecretBytes(copy);
  }

  static fromUtf8(value: string): SecretBytes {
    return new SecretBytes(new TextEncoder().encode(value));
  }

  get isZeroized(): boolean {
    return this.#wiped;
  }

  get byteLength(): number {
    return this.#wiped ? 0 : this.#buffer.byteLength;
  }

  expose<T>(fn: (bytes: Uint8Array) => T): T {
    if (this.#wiped) {
      throw new Error("SecretBytes has already been zeroized");
    }
    return fn(this.#buffer);
  }

  zeroize(): void {
    if (!this.#wiped) {
      this.#buffer.fill(0);
      this.#wiped = true;
    }
  }

  toString(): string {
    return "[REDACTED]";
  }

  toJSON(): string {
    return "[REDACTED]";
  }

  [INSPECT_CUSTOM](): string {
    return "[REDACTED]";
  }
}
