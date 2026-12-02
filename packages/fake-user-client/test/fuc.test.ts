import { describe, expect, test } from "bun:test";

import { createRequestId, SecretBytes } from "@grokbot-bitwarden/common";

import { createCanaryVaultItem, FakeUserClient, type FakeVaultItemInput } from "../src/index.ts";

function decodeSecret(secret: SecretBytes): string {
  return secret.expose((bytes) => new TextDecoder().decode(bytes));
}

describe("FakeUserClient (FUC) credential request modes", () => {
  test("approves a matching domain with fresh human approval and cloned SecretBytes", async () => {
    // Given
    const canary = createCanaryVaultItem({
      internalItemId: "bw-item-001",
      name: "Login Lab Primary",
      hosts: ["login-lab.example.test"],
    });
    const fuc = new FakeUserClient({
      mode: "approve",
      items: [canary],
    });
    const requestId = createRequestId();

    // When
    const response = await fuc.handleCredentialRequest({
      requestId,
      domain: "LOGIN-LAB.EXAMPLE.TEST",
    });

    // Then
    expect(response.status).toBe("approved");
    if (response.status !== "approved") {
      throw new Error("Expected approved response");
    }

    expect(response.requestId).toBe(requestId);
    expect(response.domain).toBe("login-lab.example.test");
    expect(response.internalItemId).toBe("bw-item-001");
    expect(response.freshHumanApproval).toBe(true);
    expect(response.approvalSource).toBe("fresh_human");
    expect(decodeSecret(response.credential.username)).toBe("canary.user@example.test");
    expect(decodeSecret(response.credential.password)).toMatch(/^CNRY-[A-Za-z0-9]{24}$/);
    expect(response.credential.totpSeed).toBeDefined();
    expect(decodeSecret(response.credential.totpSeed!)).toBe("JBSWY3DPEHPK3PXP");

    // Cloned secrets can be zeroized without wiping the FUC vault
    response.credential.password.zeroize();
    expect(response.credential.password.isZeroized).toBe(true);
    expect(fuc.isZeroized).toBe(false);

    fuc.zeroizeAll();
  });

  test("marks cached approvals as non-fresh for SEC-2 rejection testing", async () => {
    // Given
    const fuc = new FakeUserClient({
      mode: "auto_approve_cached",
      items: [
        createCanaryVaultItem({
          internalItemId: "bw-item-cached",
          hosts: ["cached.example.test"],
        }),
      ],
    });
    const requestId = createRequestId();

    // When
    const response = await fuc.handleCredentialRequest({
      requestId,
      domain: "cached.example.test",
    });

    // Then
    expect(response.status).toBe("approved");
    if (response.status !== "approved") {
      throw new Error("Expected approved response");
    }

    expect(response.freshHumanApproval).toBe(false);
    expect(response.approvalSource).toBe("cached");

    response.credential.username.zeroize();
    response.credential.password.zeroize();
    response.credential.totpSeed?.zeroize();
    fuc.zeroizeAll();
  });

  test("returns denied, timeout, locked, ambiguous, and not_found modes deterministically", async () => {
    // Given
    const fuc = new FakeUserClient({
      mode: "deny",
      items: [
        createCanaryVaultItem({
          internalItemId: "bw-item-1",
          hosts: ["app.example.test"],
        }),
      ],
    });
    const requestId = createRequestId();

    // When
    const denied = await fuc.handleCredentialRequest({ requestId, domain: "app.example.test" });

    fuc.setMode("timeout");
    const timedOut = await fuc.handleCredentialRequest({ requestId, domain: "app.example.test" });

    fuc.setMode("locked");
    const locked = await fuc.handleCredentialRequest({ requestId, domain: "app.example.test" });

    fuc.setMode("ambiguous");
    const ambiguous = await fuc.handleCredentialRequest({ requestId, domain: "app.example.test" });

    fuc.setMode("not_found");
    const notFound = await fuc.handleCredentialRequest({ requestId, domain: "app.example.test" });

    // Then
    expect(fuc.getMode()).toBe("not_found");
    expect(denied).toEqual({
      status: "denied",
      requestId,
      errorCode: "APPROVAL_DENIED",
    });
    expect(timedOut).toEqual({
      status: "timeout",
      requestId,
      errorCode: "APPROVAL_TIMEOUT",
    });
    expect(locked).toEqual({
      status: "locked",
      requestId,
      errorCode: "USER_CLIENT_LOCKED",
    });
    expect(ambiguous).toEqual({
      status: "ambiguous",
      requestId,
      errorCode: "CREDENTIAL_AMBIGUOUS",
      matchCount: 2,
    });
    expect(notFound).toEqual({
      status: "not_found",
      requestId,
      errorCode: "CREDENTIAL_NOT_FOUND",
    });

    fuc.zeroizeAll();
  });

  test("returns not_found when no item matches the requested domain", async () => {
    // Given
    const fuc = new FakeUserClient({
      mode: "approve",
      items: [
        createCanaryVaultItem({
          internalItemId: "bw-item-1",
          hosts: ["allowed.example.test"],
        }),
      ],
    });
    const requestId = createRequestId();

    // When
    const response = await fuc.handleCredentialRequest({
      requestId,
      domain: "other.example.test",
    });

    // Then
    expect(response).toEqual({
      status: "not_found",
      requestId,
      errorCode: "CREDENTIAL_NOT_FOUND",
    });

    fuc.zeroizeAll();
  });

  test("returns ambiguous when multiple items match a domain, and resolves when itemId is supplied", async () => {
    // Given
    const itemA: FakeVaultItemInput = {
      internalItemId: "bw-item-a",
      name: "Work Account",
      hosts: ["multi.example.test"],
      username: SecretBytes.fromUtf8("work@example.test"),
      password: SecretBytes.fromUtf8("CNRY-work-password-123456789"),
    };
    const itemB: FakeVaultItemInput = {
      internalItemId: "bw-item-b",
      name: "Personal Account",
      hosts: ["multi.example.test"],
      username: "personal@example.test",
      password: "CNRY-personal-password-12345",
    };
    const fuc = new FakeUserClient({ mode: "approve", items: [itemA] });
    fuc.addItem(itemB);
    const requestId = createRequestId();

    // When
    const ambiguous = await fuc.handleCredentialRequest({
      requestId,
      domain: "multi.example.test",
    });
    const disambiguated = await fuc.handleCredentialRequest({
      requestId,
      domain: "multi.example.test",
      itemId: "bw-item-b",
    });

    // Then
    expect(fuc.itemCount).toBe(2);
    expect(ambiguous).toEqual({
      status: "ambiguous",
      requestId,
      errorCode: "CREDENTIAL_AMBIGUOUS",
      matchCount: 2,
    });
    expect(disambiguated.status).toBe("approved");
    if (disambiguated.status !== "approved") {
      throw new Error("Expected disambiguated approval");
    }

    expect(disambiguated.internalItemId).toBe("bw-item-b");
    expect(decodeSecret(disambiguated.credential.username)).toBe("personal@example.test");
    expect(disambiguated.credential.totpSeed).toBeUndefined();

    disambiguated.credential.username.zeroize();
    disambiguated.credential.password.zeroize();
    fuc.zeroizeAll();
  });

  test("supports optional approvalDelayMs without corrupting response", async () => {
    // Given
    const fuc = new FakeUserClient({
      mode: "approve",
      approvalDelayMs: 5,
      items: [
        createCanaryVaultItem({
          internalItemId: "bw-item-delayed",
          hosts: ["delayed.example.test"],
        }),
      ],
    });
    const requestId = createRequestId();

    // When
    const startedAt = performance.now();
    const response = await fuc.handleCredentialRequest({
      requestId,
      domain: "delayed.example.test",
    });
    const elapsedMs = performance.now() - startedAt;

    // Then
    expect(response.status).toBe("approved");
    expect(elapsedMs).toBeGreaterThanOrEqual(3);

    fuc.zeroizeAll();
  });
});

describe("FakeUserClient (FUC) credential-discover extension (ADR-014 / FR-28 / SEC-20)", () => {
  test("returns only internalItemId, name, and hosts without any secret fields", async () => {
    // Given
    const fuc = new FakeUserClient({
      mode: "approve",
      supportsDiscovery: true,
      items: [
        createCanaryVaultItem({
          internalItemId: "bw-item-corp",
          name: "Acme Corp SSO",
          hosts: ["sso.acme.test", "acme.test"],
        }),
        createCanaryVaultItem({
          internalItemId: "bw-item-bank",
          name: "Test Bank",
          hosts: ["bank.example.test"],
        }),
      ],
    });

    // When
    const result = await fuc.handleDiscoverItems({ query: "acme", limit: 10 });
    const allItems = await fuc.handleDiscoverItems({ query: "" });
    const byHost = await fuc.handleDiscoverItems({ query: "bank.example.test" });

    // Then
    expect(fuc.getSupportsDiscovery()).toBe(true);
    expect(result.status).toBe("ok");
    expect(allItems.status).toBe("ok");
    expect(byHost.status).toBe("ok");
    if (result.status !== "ok" || allItems.status !== "ok" || byHost.status !== "ok") {
      throw new Error("Expected discovery ok");
    }

    expect(result.truncated).toBe(false);
    expect(result.items).toEqual([
      {
        internalItemId: "bw-item-corp",
        name: "Acme Corp SSO",
        hosts: ["sso.acme.test", "acme.test"],
      },
    ]);
    expect(allItems.items).toHaveLength(2);
    expect(byHost.items).toHaveLength(1);
    expect(byHost.items[0]?.internalItemId).toBe("bw-item-bank");

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("canary.user@example.test");
    expect(serialized).not.toContain("CNRY-");
    expect(serialized).not.toContain("JBSWY3DPEHPK3PXP");

    fuc.zeroizeAll();
  });

  test("enforces max 10 item limit and reports truncation", async () => {
    // Given
    const items = Array.from({ length: 12 }, (_, idx) =>
      createCanaryVaultItem({
        internalItemId: `bw-item-${idx}`,
        name: `Service ${idx}`,
        hosts: [`svc-${idx}.example.test`],
      }),
    );
    const fuc = new FakeUserClient({ items, supportsDiscovery: true });

    // When
    const capped = await fuc.handleDiscoverItems({ query: "service", limit: 50 });
    const limited = await fuc.handleDiscoverItems({ query: "service", limit: 3 });

    // Then
    expect(capped.status).toBe("ok");
    expect(limited.status).toBe("ok");
    if (capped.status !== "ok" || limited.status !== "ok") {
      throw new Error("Expected discovery ok");
    }

    expect(capped.items).toHaveLength(10);
    expect(capped.truncated).toBe(true);
    expect(limited.items).toHaveLength(3);
    expect(limited.truncated).toBe(true);

    fuc.zeroizeAll();
  });

  test("falls back to max discovery limit when limit is NaN or non-finite", async () => {
    // Given
    const items = Array.from({ length: 12 }, (_, idx) =>
      createCanaryVaultItem({
        internalItemId: `bw-nonfinite-${idx}`,
        name: `NonFinite ${idx}`,
        hosts: [`nf-${idx}.example.test`],
      }),
    );
    const fuc = new FakeUserClient({ items, supportsDiscovery: true });

    // When
    const nanResult = await fuc.handleDiscoverItems({ query: "nonfinite", limit: Number.NaN });
    const posInfResult = await fuc.handleDiscoverItems({
      query: "nonfinite",
      limit: Number.POSITIVE_INFINITY,
    });
    const negInfResult = await fuc.handleDiscoverItems({
      query: "nonfinite",
      limit: Number.NEGATIVE_INFINITY,
    });

    // Then
    expect(nanResult.status).toBe("ok");
    expect(posInfResult.status).toBe("ok");
    expect(negInfResult.status).toBe("ok");
    if (nanResult.status !== "ok" || posInfResult.status !== "ok" || negInfResult.status !== "ok") {
      throw new Error("Expected discovery ok");
    }

    expect(nanResult.items).toHaveLength(10);
    expect(nanResult.truncated).toBe(true);
    expect(posInfResult.items).toHaveLength(10);
    expect(posInfResult.truncated).toBe(true);
    expect(negInfResult.items).toHaveLength(10);
    expect(negInfResult.truncated).toBe(true);

    fuc.zeroizeAll();
  });

  test("returns FEATURE_UNAVAILABLE when supportsDiscovery is false (stock Protocol v0)", async () => {
    // Given
    const fuc = new FakeUserClient({
      supportsDiscovery: false,
      items: [createCanaryVaultItem()],
    });

    // When
    const result = await fuc.handleDiscoverItems({ query: "", limit: 10 });

    // Then
    expect(fuc.getSupportsDiscovery()).toBe(false);
    expect(result).toEqual({
      status: "unsupported",
      errorCode: "FEATURE_UNAVAILABLE",
    });

    fuc.zeroizeAll();
  });

  test("returns USER_CLIENT_LOCKED during discovery when vault is locked", async () => {
    // Given
    const fuc = new FakeUserClient({
      mode: "locked",
      supportsDiscovery: true,
      items: [createCanaryVaultItem()],
    });

    // When
    const result = await fuc.handleDiscoverItems({ query: "canary", limit: 5 });

    // Then
    expect(result).toEqual({
      status: "locked",
      errorCode: "USER_CLIENT_LOCKED",
    });

    fuc.zeroizeAll();
  });
});

describe("FakeUserClient (FUC) SecretBytes zeroization", () => {
  test("zeroizeAll wipes every held SecretBytes and prevents subsequent exposure", async () => {
    // Given
    const fuc = new FakeUserClient({
      mode: "approve",
      items: [
        createCanaryVaultItem({
          internalItemId: "bw-item-wipe",
          hosts: ["wipe.example.test"],
        }),
      ],
    });
    const requestId = createRequestId();

    // When
    fuc.zeroizeAll();

    // Then
    expect(fuc.isZeroized).toBe(true);
    await expect(
      fuc.handleCredentialRequest({ requestId, domain: "wipe.example.test" }),
    ).rejects.toThrow("already been zeroized");
  });

  test("tracks zeroized state accurately on an empty vault", () => {
    // Given
    const emptyFuc = new FakeUserClient();

    // When
    const beforeWipe = emptyFuc.isZeroized;
    emptyFuc.zeroizeAll();
    const afterWipe = emptyFuc.isZeroized;

    // Then
    expect(beforeWipe).toBe(false);
    expect(afterWipe).toBe(true);
  });

  test("omits totpSeed when createCanaryVaultItem explicitly passes totpSeed: undefined", async () => {
    // Given
    const noTotpItem = createCanaryVaultItem({
      internalItemId: "bw-no-totp",
      hosts: ["nototp.example.test"],
      totpSeed: undefined,
    });
    const fuc = new FakeUserClient({ mode: "approve", items: [noTotpItem] });
    const requestId = createRequestId();

    // When
    const response = await fuc.handleCredentialRequest({
      requestId,
      domain: "nototp.example.test",
    });

    // Then
    expect("totpSeed" in noTotpItem).toBe(false);
    expect(response.status).toBe("approved");
    if (response.status !== "approved") {
      throw new Error("Expected approved response");
    }

    expect(response.credential.totpSeed).toBeUndefined();

    response.credential.username.zeroize();
    response.credential.password.zeroize();
    fuc.zeroizeAll();
  });
});
