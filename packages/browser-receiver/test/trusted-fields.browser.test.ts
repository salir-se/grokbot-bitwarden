import { expect, test } from "bun:test";

import { withTrustedFieldsBrowser } from "./trusted-fields-browser.ts";

test("trusted Chrome field handles bind actual fields and refuse stale or unsafe selections", async () => {
  // Given: actual HTTPS documents and an MV3 extension with normal browser security.
  await withTrustedFieldsBrowser("trusted-fields-content.ts", async (run) => {
    // When: Grok selects discovered role handles in ordinary, open-shadow and nested same-origin documents.
    for (const [scenario, path, depth] of [
      ["normal", "/standard", 1],
      ["cosmetic-focus", "/standard", 1],
      ["cosmetic-input", "/standard", 1],
      ["normal", "/open-shadow-nested", 1],
      ["clobbered-elements", "/standard", 1],
      ["nested", "/standard", 3],
    ] as const) {
      const result = await run(scenario, path);
      // Then: leading-zero TOTP survives, immutable snapshots expose safe metadata and input is one-shot.
      expect(result).toEqual({
        ok: true,
        fields: ["username", "password", "totp"],
        safe_metadata: true,
        frozen: true,
        matched: true,
        replay_refused: true,
        chain_depth: depth,
      });
    }

    // When: the own background worker routes discover, prepare and private input to an actual Chrome document.
    const bridged = await run("bridge");
    // Then: the content bridge returns only role/status metadata while the selected fields receive input.
    expect(bridged).toEqual({
      ok: true,
      fields_filled: ["username", "password"],
      matched: true,
      actual_document: true,
    });
    // And: a code whose counter deadline passed in transit cannot reach a DOM setter.
    expect(await run("bridge-expired")).toEqual({
      ok: false,
      error: "FIELD_REQUEST_REFUSED",
      matched: false,
      actual_document: true,
    });

    // And: actual navigation destroys old document routing and the replacement cannot reuse its operation.
    expect(await run("bridge-navigation")).toEqual({
      old_document_refused: true,
      new_document_refused: true,
      input_count: 0,
    });

    // Given: an identity provider targets the top or parent window on its own page.
    // When: the same POST form is displayed at top level and in a child frame.
    // Then: only targets resolving to that document are selectable, never named windows or popups.
    expect(await run("targets")).toEqual({ results: [1, 1, 0, 0] });
    expect(await run("targets", "/same-frame")).toEqual({ results: [0, 0, 0, 0] });

    // Given: a provider uses nonstandard passkey and identifier markup alongside a zero-size helper.
    // When: Chrome discards the autocomplete list or the list contains a conflicting purpose.
    // Then: only the exact, corroborated identifier gets a login role and markup hint.
    expect(await run("provider-hints")).toEqual({
      results: [
        { roles: [["username"]], marker: true },
        ...Array.from({ length: 3 }, () => ({ roles: [[]], marker: false })),
      ],
    });

    // Given: a mix of login aliases, code fields and unrelated or ambiguous controls.
    // When: a caller tries to select even the fields without hints.
    const recognition = await run("recognition");

    // Then: only compatible login roles can be selected, even by handle.
    const roles = [
      ["username"], // login by name
      ["username"], // user_id by id
      ["username"], // text input with email autocomplete
      ["username"], // numeric username with a WebAuthn hint
      ["totp"], // tel input with otp id
      ["totp"], // authenticator_code
      [], // new-password
      [], // numeric postal code
      [], // payment card security code
      [], // split one-character OTP
      [], // unrelated login_history
      [], // one-time-code on a password control
      ["username"], // identifier with autocomplete off
      [], // conflicting username and code aliases
      [], // masked OTP
      [], // confirmation password
      ["password"], // section-prefixed current password
      [], // unrelated autocomplete overrides a login alias
      ["username"], // user_login
      ["username"], // login_field
      [], // password change
      [], // password change confirmation
      [], // registration password
      [], // registration confirmation
      [], // masked verification code
      [], // masked CVV
      [], // nested Rails confirmation
      [], // nested new password
      [], // SMS label
      [], // payment placeholder contradicts the login hint
      [], // confirmation label
      [], // masked card CVC
      ["password"], // nested current password
      [], // a stand-alone digit cannot receive a username
      [], // a masked digit cannot receive a password
      [], // a PIN conflicts with a generic code purpose
      [], // a nested password alias conflicts with a generic code purpose
      [], // CAS authenticator token
      [], // masked verification token
      [], // token label contradicts a password name
      ["password"], // ZITADEL password token and matching password name
      [], // unrelated masked token
      ["username"], // Duende model-bound field
      [], // a partial model name does not qualify
      [], // a masked one-time password is not an account password
      [], // the associated label can contradict a current-password hint
      [], // a password hint cannot override a model-bound OTP
    ];
    expect(recognition).toEqual({ hints: roles, accepted: roles });

    // Given: an authenticator prompt may share the same autocomplete hint as an alternative method.
    // When: the caller requests even the fields marked for other delivery methods.
    const challenge = await run("mfa");

    // Then: authenticator identifiers and one-time password labels remain candidates.
    // And: numeric input alone and explicit SMS, phone, email and recovery prompts do not qualify.
    // And: masking an alternate code or PIN never makes it an eligible login password.
    // And: an explicit conflicting method on the enclosing group also vetoes the field.
    const codes = [
      ...Array.from({ length: 6 }, () => ["totp"]),
      ...Array.from({ length: 20 }, () => []),
    ];
    expect(challenge).toEqual({ hints: codes, accepted: codes });

    // Given: the password step has been replaced by an authenticator challenge.
    // When: the second step gets fresh handles and a still-current code.
    // Then: it receives the complete code including leading zeroes.
    expect(await run("challenge-current")).toEqual({ fresh: true, matched: true });

    // And: stale method choices and exact counter expiry during focus stop input.
    for (const scenario of ["challenge-reassigned", "challenge-expired", "challenge-switched"]) {
      expect(await run(scenario)).toEqual({ code: "FIELD_REQUEST_REFUSED", touched: false });
    }
    // And: a method change after the first effect leaves the outcome uncertain.
    expect(await run("challenge-changed")).toEqual({ code: "FIELD_INPUT_UNKNOWN", touched: true });

    // Given: Google-style script-owned inputs with a hidden, form-less password step.
    // When: the username is filled and the visible password step is discovered afresh.
    const google = await run("formless-google-steps");
    // Then: each step receives only its selected role, without exposing credential values.
    expect(google).toEqual({
      ok: true,
      fields_filled: ["password"],
      hidden_password_excluded: true,
      webauthn_autocomplete: true,
      new_discovery: true,
      matched: true,
      safe_metadata: true,
    });

    // When: form-less fields share a document or an open shadow root.
    for (const scenario of ["formless-same-root", "formless-shadow"]) {
      // Then: one selection can fill both roles within that root.
      expect(await run(scenario)).toEqual({
        ok: true,
        fields_filled: ["username", "password"],
        matched: true,
      });
    }
    // And: different roots cannot share a selection or an unresolved form association gain eligibility.
    expect(await run("formless-mixed-roots")).toEqual({
      ok: false,
      code: "FIELD_REQUEST_REFUSED",
      input_count: 0,
    });
    expect(await run("formless-orphan")).toEqual({ fields: 0 });

    // When: a prepared form-less input acquires a native form owner before input.
    for (const scenario of [
      "formless-move-get",
      "formless-associate-get",
      "formless-associate-post",
    ]) {
      // Then: both GET and POST ownership changes refuse before password input.
      expect(await run(scenario)).toEqual({
        ok: false,
        code: "FIELD_REQUEST_REFUSED",
        password_input: false,
      });
    }
    // And: ownership changes caused by an input listener report uncertainty without replay.
    expect(await run("formless-on-input")).toEqual({
      ok: false,
      code: "FIELD_INPUT_UNKNOWN",
      password_input: true,
    });

    // When: the selection changes, expires, loses approval, or targets unsupported/ambiguous inputs.
    for (const scenario of [
      "hide-style-focus",
      "replace",
      "mutate-type",
      "cross-action",
      "hidden",
      "covered",
      "expired",
      "input-expired",
      "discovery-expired",
      "foreign-handle",
      "navigation",
      "revoked",
      "ambiguous",
      "number-totp",
      "otp-too-long",
      "password-becomes-code",
      "otp-shrinks-on-focus",
      "clobbered-elements-override",
    ]) {
      const result = await run(scenario);
      // Then: refusal happens before any credential input.
      expect(result.ok).toBe(false);
      expect(result.code).toBe("FIELD_REQUEST_REFUSED");
      expect(result.input_count).toBe(0);
    }
    // And: hiding the selected form during input stops further effects and reports uncertainty.
    expect(await run("hide-style-input")).toMatchObject({ ok: false, code: "FIELD_INPUT_UNKNOWN" });

    // And: synchronous page mutation after the first input stops further effects and reports uncertainty.
    expect(await run("mutate-on-input")).toMatchObject({ ok: false, code: "FIELD_INPUT_UNKNOWN" });
    expect(await run("hide-parent", "/same-frame-shadow")).toMatchObject({
      ok: false,
      code: "FIELD_REQUEST_REFUSED",
      input_count: 0,
    });

    // When: the target has an unsafe ancestor, crosses an origin boundary or uses a GET form.
    for (const path of ["/same-frame-hidden", "/same-frame-covered", "/cross-frame", "/get"]) {
      const result = await run("normal", path);
      // Then: an admitted content script cannot inherit authority through that unsafe parent.
      expect(result.ok).toBe(false);
      expect(result.input_count).toBe(0);
    }
  });
}, 60_000);

test("hosted login aliases and labelled authenticator challenges keep conflicting purposes out", async () => {
  // Given: framework logins and labelled challenges alongside masked codes and unrelated controls.
  await withTrustedFieldsBrowser("trusted-fields-content.ts", async (run) => {
    // When: a caller attempts every credential role, including roles absent from discovery.
    const observed = await run("additional-roles");

    // Then: only complete login aliases and corroborated authenticator prompts qualify.
    const roles = [
      ...Array.from({ length: 6 }, () => ["username"]),
      ...Array.from({ length: 3 }, () => ["totp"]),
      ...Array.from({ length: 24 }, () => []),
      ...Array.from({ length: 2 }, () => ["username"]), // Combined email and username identifiers.
      ...Array.from({ length: 4 }, () => []), // Conflicting token lists, names or types.
    ];
    expect(observed).toEqual({ hints: roles, accepted: roles });

    // When: other forms on the sign-in page also ask for emails or codes.
    const mixed = await run("mixed-forms");

    // Then: only the real login is eligible, even if a newsletter control sits outside its form.
    const scoped = [...Array.from({ length: 8 }, () => []), ["username"], ["password"]];
    expect(mixed).toEqual({ hints: scoped, accepted: scoped });

    // And: losing the only evidence for an authenticator during focus prevents any input.
    expect(await run("challenge-labelled")).toEqual({ fresh: true, matched: true });
    expect(await run("challenge-labelled-lost")).toEqual({
      code: "FIELD_REQUEST_REFUSED",
      touched: false,
    });
  });
}, 30_000);

test("a controlled login receives one text edit per approved field without a second copy of the value", async () => {
  // Given: an application updates its state only for text input events.
  await withTrustedFieldsBrowser("trusted-fields-content.ts", async (run) => {
    // When: the approved username, password and code are entered together.
    const result = await run("controlled");

    // Then: each control updates once, with no credential payload attached to the notification.
    expect(result).toMatchObject({
      ok: true,
      matched: true,
      replay_refused: true,
      editCount: 3,
      accepted: 3,
      changes: 3,
    });
  });
}, 30_000);

test("paired login hints on non-POST forms remain recognizable without permitting input", async () => {
  // Given: public login shapes with mixed autocomplete hints, an overlay or an unnamed account field.
  await withTrustedFieldsBrowser("trusted-fields-content.ts", async (run) => {
    // When: the receiver discovers the rendered login and similar unrelated or ambiguous controls.
    const pairs = await run("blocked-pairs");

    // Then: the paired hints can identify both roles without exposing a selectable field.
    // And: isolated, contradictory or ambiguous evidence cannot supply the missing role.
    // And: switching to POST cannot make weak evidence sufficient for input, even by handle.
    const both = { handles: 0, unavailable: ["username", "password"] };
    const password = { handles: 0, unavailable: ["password"] };
    const neither = { handles: 0, unavailable: [] };
    const explicitPassword = { hints: [[], ["password"]], accepted: [[], ["password"]] };
    expect(pairs).toEqual({
      stripe: both,
      loginId: both,
      loginIdAlone: neither,
      loginIdHidden: neither,
      loginIdMismatch: password,
      loginIdPost: explicitPassword,
      digitalOcean: both,
      steam: both,
      shortLabel: both,
      loneEmail: neither,
      lonePassword: neither,
      loneCombined: neither,
      loneAccount: neither,
      hiddenPassword: neither,
      hiddenEmail: neither,
      transparentPassword: neither,
      wrongName: neither,
      wrongCombinedName: password,
      unknownToken: password,
      registration: neither,
      recovery: neither,
      conflicting: password,
      ambiguous: password,
      stripePost: explicitPassword,
      digitalOceanPost: { hints: [[], []], accepted: [[], []] },
      steamPost: explicitPassword,
    });
  });
}, 30_000);

test("a paired email identifier needs a visible current password through focus", async () => {
  // Given: a login with an unfamiliar identifier, plus unrelated and ambiguous lookalikes.
  await withTrustedFieldsBrowser("trusted-fields-content.ts", async (run) => {
    // When: the receiver selects each account field and retries with the partner hidden or replaced on focus.
    const result = await run("paired-email");

    // Then: only the intact pair allows username selection and only that field receives input.
    expect(result.selections).toEqual([["username"], [], [], [], [], [], [], [], [], []]);
    expect(result.fills).toEqual(["matched", "untouched", "untouched"]);
  });
}, 30_000);

test("account fields need an explicit username label without competing purposes", async () => {
  // Given: native and ARIA-labelled account fields alongside ambiguous identity prompts.
  await withTrustedFieldsBrowser("trusted-fields-content.ts", async (run) => {
    // When: a client attempts every role.
    const observed = await run("account-labels");

    // Then: only corroborated account identifiers can receive a username.
    // And: descriptions, placeholders and conflicting evidence cannot grant any credential role.
    const roles = [
      ["username"],
      ["username"],
      ["username"],
      ...Array.from({ length: 12 }, () => []),
    ];
    expect(observed).toEqual({ hints: roles, accepted: roles });
  });
}, 30_000);

test("the owner can distinguish an unnamed login from similar forms with other submission paths", async () => {
  // Given: Chrome renders identifier-only and paired account steps with no native method.
  await withTrustedFieldsBrowser("trusted-fields-content.ts", async (run) => {
    // When: the owner checks the preview and the browser builds its native form data.
    const results = await run("unnamed-review");

    // Then: only clear account fields on wholly unnamed forms qualify for selection.
    const single = { states: ["selectable"], nativeEntries: 0, accepted: ["username"] };
    const pair = {
      states: ["selectable", "selectable"],
      nativeEntries: 0,
      accepted: ["username", "password"],
    };
    const blocked = { states: ["non_post"], nativeEntries: 0 };
    const named = { states: ["named_control"], nativeEntries: 1 };
    const destination = { states: ["destination"], nativeEntries: 0 };
    expect(results).toEqual({
      email: single,
      username: single,
      passkey: single,
      contradictory: blocked,
      signup: blocked,
      otherLabel: blocked,
      mixedPurpose: blocked,
      hiddenPaired: { states: [], nativeEntries: 0 },
      signedPair: pair,
      pair,
      ambiguous: { states: ["non_post", "non_post"], nativeEntries: 0 },
      weak: { states: ["non_post", "non_post"], nativeEntries: 0 },
      unrelated: blocked,
      unsupported: { states: ["non_post", "non_post"], nativeEntries: 0 },
      other: named,
      external: named,
      image: blocked,
      explicit: { states: ["explicit_get"], nativeEntries: 0 },
      action: destination,
      invalid: blocked,
      fallback: destination,
    });

    // And: identical controls inside a same-origin child cannot receive handles.
    const child = await run("unnamed-review", "/same-frame");
    expect(child.email).toEqual(blocked);
    expect(child.pair).toEqual({ states: ["non_post", "non_post"], nativeEntries: 0 });
  });
}, 30000);

test("unnamed fields require live approval and an unchanged form throughout input", async () => {
  // Given: a recognized account and current password in a top-level login.
  await withTrustedFieldsBrowser("trusted-fields-content.ts", async (run) => {
    // When: approval is withheld or the page changes the destination or controls.
    const results = await run("unnamed-operations");

    // Then: the stable pair can receive both synthetic values without submitting.
    // And: earlier changes prevent input and later changes halt the operation immediately.
    expect(results).toEqual({
      stable: "ok-2",
      "no-approval": "refused-0",
      before: "refused-0",
      focus: "refused-0",
      submitter: "refused-0",
      external: "refused-0",
      swap: "refused-0",
      rename: "uncertain-1",
      change: "uncertain-1",
      after: "uncertain-2",
    });
  });
}, 30000);

test("an email step with two hidden text areas requires a unique linked submit button", async () => {
  // Given: an unnamed email step and lookalikes with competing roles and submission paths.
  await withTrustedFieldsBrowser("trusted-fields-content.ts", async (run) => {
    // When: Chrome offers each credential role in the main document and a child.
    const top = await run("email-step-review");
    const child = await run("email-step-review", "/same-frame");
    // Then: only the intact top-level email step can receive a username.
    expect(top.eligible).toEqual(["username"]);
    expect(top.rejected).toEqual(Array.from({ length: 23 }, () => []));
    expect(child.eligible).toEqual([]);
  });
}, 30000);

test("only the unmodified email step receives input and native form data omits the username", async () => {
  // Given: a current username selection with a linked button and two hidden text areas.
  await withTrustedFieldsBrowser("trusted-fields-content.ts", async (run) => {
    // When: the owner declines or the page changes the selected form during input.
    const results = await run("email-step-operations");
    // Then: the intact approved step receives the synthetic identifier without submission.
    // And: later mutations stop input and report uncertainty after possible delivery.
    expect(results).toEqual({
      stable: "ok-1",
      "no-approval": "refused-0",
      visible: "refused-0",
      replace: "refused-0",
      relink: "refused-0",
      override: "refused-0",
      rename: "refused-0",
      after: "uncertain-1",
      swap: "refused-0",
      "rename-hidden": "refused-0",
      "new-button": "refused-0",
      duplicate: "refused-0",
      restore: "refused-0",
      "restore-visible": "refused-0",
    });
  });
}, 30000);

test("named script logins require an unambiguous top-level form and a stable native submission guard", async () => {
  // Given: a labelled account, a current password and an ordinary login button.
  await withTrustedFieldsBrowser("trusted-fields-content.ts", async (run) => {
    // When: staged sign-ins and multi-field forms have matching or conflicting labels.
    const steps = await run("reviewed-steps");
    // Then: hidden passwords and tenant identifiers never receive handles.
    expect(steps).toEqual({
      selected: {
        Adobe: ["username"],
        Atlassian: ["username"],
        AWS: ["username", "password"],
        Kakao: ["username", "password"],
        "Red Hat": ["username"],
        Stripe: ["username", "password"],
        Zoom: ["username"],
      },
      rejected: [],
    });
    // When: the same login is embedded or mixed with competing submission paths.
    const review = await run("named-review");
    const child = await run("named-review", "/same-frame");
    // Then: only the intact top-level pair receives handles.
    expect(review).toEqual({
      fragments: [["username"], ["username", "password"]],
      covered: [],
      preview: [
        ["username", "covered"],
        ["password", "covered"],
      ],
      eligible: ["username", "password"],
      solo: ["username"],
      withButtons: ["username", "password"],
      required: ["username", "password"],
      explicit: ["username"],
      rejected: [],
    });
    expect(child.eligible).toEqual([]);
    expect(child.fragments).toEqual([[], []]);
    // When: approval is withheld or a handler changes the form before or during input.
    const operations = await run("named-operations");
    // Then: no unapproved changes occur, partial delivery stops and native fallback cannot include credentials.
    expect(operations).toEqual({
      stable: "ok-2",
      denied: "refused-0",
      before: "refused-0",
      focus: "refused-0",
      rename: "uncertain-1",
      replace: "uncertain-1",
      override: "uncertain-1",
      remove: "uncertain-1",
      move: "uncertain-1",
      "guard-css": "refused-0",
      "base-focus": "refused-0",
      "base-enable": "ok-2",
      "base-override": "uncertain-1",
      "dialog-denied": "refused-0",
      "fragment-focus": "refused-0",
      "fragment-input": "uncertain-1",
      "fragment-denied": "refused-0",
      "reveal-focus": "refused-0",
      "reveal-restore": "refused-0",
      "reveal-input": "uncertain-1",
      "swap-next": "refused-0",
      after: "uncertain-2",
    });
  });
}, 30000);

test("developer sign-in steps require corroborated roles and stable submission controls", async () => {
  // Given: signed-out login steps include named fields, script-driven forms and a label over the username.
  await withTrustedFieldsBrowser("trusted-fields-content.ts", async (run) => {
    // When: the same forms are examined in a top-level page and a child frame.
    const top = await run("developer-review");
    const child = await run("developer-review", "/same-frame");
    // Then: only the exact account steps qualify, with no unsafe alternatives or frame access.
    const pair = ["username", "password"],
      account = ["username"];
    expect(top).toEqual({
      selected: {
        Vercel: account,
        Netlify: pair,
        Render: pair,
        Sentry: pair,
        Anaconda: account,
        Grafana: account,
        Anthropic: account,
        Railway: account,
        Aiven: account,
        Mistral: account,
        Linear: account,
        Pulumi: account,
        Redis: pair,
        Elastic: pair,
      },
      rejected: [],
    });
    expect(Object.values(child.selected as Record<string, string[]>).flat()).toEqual([]);
    // And: a uniquely linked label permits input only with an exposed point and unchanged focus.
    expect((await run("floating-review")) as unknown).toEqual([
      "filled",
      "refused",
      "filled",
      "blocked",
      "filled",
      "filled",
      "blocked",
      "filled",
      "blocked",
    ]);
  });
}, 30000);
