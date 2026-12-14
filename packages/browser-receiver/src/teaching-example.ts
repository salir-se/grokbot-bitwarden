const limit = 20;
function choice<T extends string>(raw: unknown, allowed: readonly T[]): T {
  const match = allowed.find((value) => value === raw);
  if (!match) throw new Error("INVALID_EXAMPLE");
  return match;
}

function record(raw: unknown, keys: string): Record<string, unknown> {
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    Object.keys(raw).sort().join() !== keys
  )
    throw new Error("INVALID_EXAMPLE");
  return raw as Record<string, unknown>;
}

// Reconstruct the entire record at each boundary. Never persist or render arbitrary input.
function example(raw: Record<string, unknown>, role: unknown) {
  return {
    role: choice(role, ["username", "password", "totp"]),
    kind: choice(raw.kind, ["text", "email", "tel", "password"]),
    form: choice(raw.form, ["post", "non_post", "none"]),
    autocomplete: choice(raw.autocomplete, [
      "username",
      "current-password",
      "one-time-code",
      "email",
      "other",
      "none",
    ]),
  };
}
export type TeachingExample = ReturnType<typeof example>;

export function contentExample(raw: unknown, role: unknown): TeachingExample {
  return example(record(raw, "autocomplete,form,kind"), role);
}

function storedExample(raw: unknown): TeachingExample {
  const value = record(raw, "autocomplete,form,kind,role");
  return example(value, value.role);
}

export function readExamples(raw: string | null): TeachingExample[] {
  try {
    if (!raw || raw.length > 4096) return [];
    const rows = JSON.parse(raw);
    return Array.isArray(rows) && rows.length <= limit ? rows.map(storedExample) : [];
  } catch {
    return [];
  }
}

export function withExample(raw: string | null, confirmed: unknown): TeachingExample[] {
  const row = storedExample(confirmed);
  const recent = readExamples(raw).filter((entry) => JSON.stringify(entry) !== JSON.stringify(row));
  return [row, ...recent.slice(0, limit - 1)];
}
