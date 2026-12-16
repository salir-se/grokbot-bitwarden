function invalid(): never {
  throw new Error("INVALID_RECEIVER_RELEASE");
}

function parts(value: unknown) {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){0,3}$/.test(value))
    invalid();
  const result = value.split(".").map(Number);
  if (!result.some(Boolean) || result.some((part) => part > 65535)) invalid();
  return result;
}

/** Chrome pads omitted version components with zero. Release labels never determine ordering. */
export function compareReceiverVersions(a: string, b: string): number {
  const left = parts(a),
    right = parts(b);
  for (let i = 0; i < 4; i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}
