import { SecretBytes } from "@salir/gbb-common/browser";

import { installTrustedFieldContent } from "../../src/trusted-field-content.ts";
import { TrustedFields } from "../../src/trusted-fields.ts";
import {
  developerLogins,
  floatingLogin,
  fragmentLogins,
  nextButton,
  reviewedLogins,
  scriptedLogins,
} from "./reviewed-logins.ts";

declare const chrome: any;
installTrustedFieldContent(chrome.runtime, document, "worker.js");

function inputs(): HTMLInputElement[] {
  const found: HTMLInputElement[] = [];
  const walk = (root: Document | ShadowRoot) => {
    found.push(...root.querySelectorAll<HTMLInputElement>("input"));
    for (const element of root.querySelectorAll("*"))
      if (element.shadowRoot) walk(element.shadowRoot);
  };
  walk(document);
  return found;
}

function recognitionScenario(mfa: boolean) {
  // Keep the labels and identifiers in the document. Only roles leave the fixture.
  document.body.innerHTML = mfa
    ? `<form method="post">
    <input name="authenticatorAppCode" inputmode="numeric">
    <input id="app_totp" type="tel" autocomplete="off">
    <input name="totp-token" type="text">
    <input autocomplete="one-time-code">
    <label>One-time password<input name="oneTimePassword" autocomplete="one-time-code"></label>
    <input name="otp" aria-label="Time-based one time password">
    <input name="verification_code" inputmode="numeric">
    <input name="smsCode" autocomplete="one-time-code">
    <input id="email_otp" autocomplete="one-time-code">
    <input name="Input.RecoveryCode" autocomplete="one-time-code">
    <input name="backup-code" autocomplete="one-time-code">
    <input name="otp" aria-label="Code sent by text message">
    <input name="otp" placeholder="E-mail confirmation code">
    <input name="otp" title="Enter your backup code">
    <label>SMS code<input name="totp" autocomplete="one-time-code"></label>
    <label for="alternate">Phone code</label>
    <input id="alternate" autocomplete="one-time-code">
    <span id="method">Recovery key</span>
    <input name="otp" aria-labelledby="method">
    <input name="otp" aria-describedby="method">
    <input name="totp" autocomplete="one-time-code" id="smsChallenge">
    <input name="pin" inputmode="numeric" maxlength="6">
    <input type="password" name="Input.RecoveryCode" autocomplete="off">
    <input type="password" id="smsOTP">
    <input type="password" name="pin" inputmode="numeric">
    <fieldset><legend>Code sent by SMS</legend><input autocomplete="one-time-code"></fieldset>
    <div role="group" aria-label="Recovery code"><input name="otp"></div>
    <div role="group" aria-describedby="method"><input name="totp"></div>
  </form>`
    : `<form method="post">
    <input name="login">
    <input id="user_id">
    <input autocomplete="email">
    <input name="identifier" inputmode="numeric" autocomplete="username webauthn">
    <input id="otp" type="tel" maxlength="6">
    <input name="authenticator_code" inputmode="numeric">
    <input type="password" autocomplete="new-password">
    <input name="postalCode" inputmode="numeric">
    <input name="otp" inputmode="numeric" autocomplete="cc-csc">
    <input name="totp" autocomplete="one-time-code" maxlength="1">
    <input name="login_history">
    <input type="password" autocomplete="one-time-code">
    <input name="identifier" autocomplete="off">
    <input id="loginId" name="totp">
    <input type="password" name="otp">
    <input type="password" name="confirm_password">
    <input type="password" autocomplete="section-login CURRENT-PASSWORD">
    <input name="login" autocomplete="postal-code">
    <input name="user_login">
    <input id="login_field">
    <input type="password" name="new_password1">
    <input type="password" name="new_password2">
    <input type="password" name="password1">
    <input type="password" name="password2">
    <input type="password" name="verificationCode" autocomplete="off">
    <input type="password" name="cvv">
    <input type="password" name="user[password_confirmation]" id="user_password_confirmation">
    <input type="password" name="account[new_password]">
    <input type="password" aria-label="SMS code">
    <input type="password" autocomplete="current-password" placeholder="Card security code">
    <label>Confirm your password<input type="password"></label>
    <input type="password" name="cardCvc">
    <input type="password" name="user[password]" aria-label="Account password">
    <input name="username" maxlength="1">
    <input type="password" maxlength="1">
    <input name="pin" autocomplete="one-time-code">
    <input name="user[password]" autocomplete="one-time-code">
    <input type="password" name="token" autocomplete="off">
    <input type="password" id="verificationToken" autocomplete="current-password">
    <label>Authenticator token<input type="password" name="password"></label>
    <input type="password" name="password" autocomplete="password">
    <input type="password" name="token" autocomplete="password">
    <input name="Input.Username">
    <input name="Input.UsernameHistory">
    <input type="password" autocomplete="off" name="one-time-password">
    <label>One time password<input type="password" autocomplete="current-password"></label>
    <input type="password" name="Input.OneTimePassword" autocomplete="current-password">
  </form>`;
  return tryRoles();
}

function additionalRoles() {
  document.body.innerHTML = `<form method="post">
    <input name="j_username">
    <input name="loginName" autocomplete="off">
    <input name="user[login]">
    <input name="user[email]">
    <input name="Input.Email">
    <input type="tel" autocomplete="username webauthn">
    <label>Authenticator app code<input name="code" autocomplete="off"></label>
    <input name="verification_code" aria-label="Enter your TOTP code">
    <span id="method">Authenticator app</span>
    <input id="code" type="tel" aria-labelledby="method">
    <input name="user[login_history]">
    <input name="Input.EmailConfirmation">
    <input name="j_username_backup">
    <input type="tel" name="user">
    <input type="tel" autocomplete="tel">
    <input name="otp" autocomplete="username">
    <input name="login" autocomplete="one-time-code">
    <input name="code" aria-label="Verification code">
    <input name="code" aria-label="Authenticator app code" placeholder="Recovery code">
    <input name="code" aria-label="Authenticator app code" autocomplete="cc-csc">
    <input name="discount" aria-label="Authenticator app code">
    <input name="code" aria-describedby="method">
    <input name="code" aria-labelledby="method missing">
    <input name="code" aria-label="Authenticator app" maxlength="5">
    <input name="code" type="password" aria-label="Authenticator app">
    <input type="password" name="twoFactorCode">
    <input type="password" name="mfaCode">
    <input type="password" name="accessToken">
    <input type="password" name="transactionPin">
    <input type="password" name="userPin">
    <input type="password" aria-label="Retype password">
    <input type="password" name="newPasswordConfirmation">
    <input type="password" name="verifyPassword">
    <input type="password" name="passwordAgain">
    <input name="identifier" autocomplete="username email">
    <input name="identifier" autocomplete="email username">
    <input name="identifier" autocomplete="username email tel">
    <input name="identifier" autocomplete="email one-time-code">
    <input name="postalCode" autocomplete="username email">
    <input type="tel" name="identifier" autocomplete="username email">
  </form>`;
  return tryRoles();
}

function accountLabels() {
  document.body.innerHTML = `
    <form method="post">
      <label>Username<input name="account"></label>
      <input name="identity" aria-label="Email or username" autocomplete="off">
      <span id="identity-title">Username or email</span>
      <input name="identity" aria-labelledby="identity-title">
      <input name="account">
      <input name="identity" placeholder="Username">
      <input name="account" aria-describedby="identity-title">
      <input name="account" aria-label="Account number">
      <input name="account" aria-label="Username" id="otp">
      <input name="identity" aria-label="Username" autocomplete="one-time-code">
      <input name="account" aria-label="Username" autocomplete="cc-number">
      <input name="identity" aria-label="Username" placeholder="Security code">
      <label>Account number<input name="account" aria-label="Username"></label>
      <input name="account" aria-labelledby="absent" aria-label="Username">
      <input name="account_id" aria-label="Username">
      <input name="identity" aria-label="Username" aria-describedby="purpose">
      <span id="purpose">Recovery code</span>
    </form>`;
  return tryRoles();
}

function mixedForms() {
  document.body.innerHTML = `
    <form method="post" id="newsletter-signup"><input type="email" autocomplete="email"></form>
    <input form="newsletter-signup" name="user[email]">
    <form method="post" role="search"><input name="user"></form>
    <form method="post" aria-label="Mailing list"><input name="email"></form>
    <form method="post">
      <input autocomplete="one-time-code" name="promoCode">
      <input name="otp" aria-label="Coupon code">
      <input name="otp" placeholder="Discount code">
      <input name="otp" inputmode="email">
    </form>
    <form method="post" id="sign-in">
      <input name="user[email]"><input type="password">
    </form>`;
  return tryRoles();
}

function blockedPairs() {
  const stripe =
    '<label>Email<input type="email" name="email" id="email" autocomplete="username email"></label>';
  const current = '<input type="password" name="password" autocomplete="current-password">';
  const ocean =
    '<label>Email address<input type="email" name="email" id="email" autocomplete="none"></label>';
  const masked =
    '<label>Password<input type="password" name="password" autocomplete="none"></label>';
  const account = '<label>Sign in with account name<input type="text"></label>';
  const identifier =
    '<input name="loginId" id="loginId-1" autocomplete="webauthn" placeholder="Email or phone number">';
  const partner = '<input type="password" name="password" autocomplete="off">';
  const password = '<label>Password<input type="password"></label>';
  const receiver = new TrustedFields(document);
  // An explicit GET keeps these forms refused. Without a method, named pairs with enough
  // role evidence now qualify under the native navigation guard (scripted-review).
  const inspect = (controls: string, covered = false) => {
    document.body.innerHTML = `<form method="get" style="transform:translateY(8px)">${controls}</form>
      ${covered ? '<div style="position:fixed;inset:0;background:white;z-index:10"></div>' : ""}`;
    const frame = receiver.discover().frames[0]!;
    return { handles: frame.fields.length, unavailable: frame.unavailable_roles ?? [] };
  };
  const selectable = (controls: string) => {
    document.body.innerHTML = `<form method="post">${controls}</form>`;
    return tryRoles();
  };
  return {
    stripe: inspect(stripe + current),
    loginId: inspect(identifier + partner),
    loginIdAlone: inspect(identifier),
    loginIdHidden: inspect(identifier + partner.replace("<input", "<input hidden")),
    loginIdMismatch: inspect(identifier.replace("loginId-1", "other") + partner),
    loginIdPost: selectable(identifier + partner),
    digitalOcean: inspect(ocean + masked, true),
    steam: inspect(account + password),
    shortLabel: inspect("<label>Account name<input></label>" + password),
    loneEmail: inspect(ocean),
    lonePassword: inspect(masked),
    loneCombined: inspect(stripe),
    loneAccount: inspect(account),
    hiddenPassword: inspect(account + password.replace("<input", "<input hidden")),
    hiddenEmail: inspect(ocean.replace("<input", '<input style="display:none"') + masked),
    transparentPassword: inspect(stripe + current.replace("<input", '<input style="opacity:0"')),
    wrongName: inspect(ocean.replace('name="email"', 'name="contact"') + masked),
    wrongCombinedName: inspect(stripe.replace('name="email"', 'name="contact"') + current),
    unknownToken: inspect(stripe.replace("username email", "username email tel") + current),
    registration: inspect(ocean + masked + '<input type="password" autocomplete="new-password">'),
    recovery: inspect(ocean + masked.replace("Password", "Recovery code")),
    conflicting: inspect(
      account.replace("<input", '<input aria-label="Account number"') + password,
    ),
    ambiguous: inspect(account + password + password),
    stripePost: selectable(stripe + current),
    digitalOceanPost: selectable(ocean + masked),
    steamPost: selectable(account + password),
  };
}

function emailStepFixture() {
  const account = '<label>Enter your email<input type="text" autocomplete="username"></label>';
  const auxiliary =
    '<textarea name="first" style="display:none"></textarea><textarea name="second" style="display:none"></textarea>';
  const submit = '<button form="login" type="submit">Continue with email</button>';
  function render(body = account + auxiliary, other = submit, attributes = "") {
    document.body.innerHTML =
      '<div><form id="login" ' + attributes + ">" + body + "</form>" + other + "</div>";
    return document.forms[0]!;
  }
  return { render, account, auxiliary, submit };
}

function emailStepReview() {
  const { render, account, auxiliary, submit } = emailStepFixture();
  function accepted(...args: Parameters<typeof render>) {
    render(...args);
    return tryRoles().accepted.flat();
  }
  const eligible = accepted();
  const rejected = [
    accepted(account.replace("input ", 'input name="user" ') + auxiliary),
    accepted(account.replace("username", "email") + auxiliary),
    accepted(account.replace("input ", 'input placeholder="Recovery code" ') + auxiliary),
    accepted(account + auxiliary, submit.replace("button ", "button hidden ")),
    accepted(account + auxiliary, submit.replace("button ", 'button formmethod="get" ')),
    accepted(account + auxiliary.replace("textarea ", 'textarea form="login" ')),
    accepted(account.replace("Enter your email", "Reset password") + auxiliary),
    accepted(account.replace("input ", 'input aria-label="Coupon code" ') + auxiliary),
    accepted(account + auxiliary + '<input type="password">'),
    accepted(account + auxiliary + '<input type="hidden" name="extra">'),
    accepted(account + auxiliary.replace("display:none", "display:block")),
    accepted(account + auxiliary.replace("second", "first")),
    accepted(account + auxiliary.replace("textarea ", 'textarea dirname="dir" ')),
    accepted(account + auxiliary, submit + '<input form="login">'),
    accepted(account + auxiliary, submit + '<input form="login" type="image">'),
    accepted(account + auxiliary, submit + submit),
    accepted(account + auxiliary, submit + '<div id="login"></div>'),
    accepted(account + auxiliary, submit.replace("button ", 'button name="other" ')),
    accepted(account + auxiliary, submit.replace("button ", 'button formaction="/other" ')),
    accepted(account + auxiliary, submit.replace("Continue with email", "Create account")),
    accepted(account + auxiliary, submit, 'method="get"'),
    accepted(account + auxiliary, submit, 'action=""'),
    accepted(account + auxiliary, submit + '<base href="/">'),
  ];
  document.querySelector("base")?.remove();
  return { eligible, rejected };
}

function emailStepOperations() {
  const cases = [
    "stable",
    "no-approval",
    "visible",
    "replace",
    "relink",
    "override",
    "rename",
    "after",
    "swap",
    "rename-hidden",
    "new-button",
    "duplicate",
    "restore",
    "restore-visible",
  ];
  return Object.fromEntries(
    cases.map((scenario) => {
      const form = emailStepFixture().render();
      const account = document.querySelector("input")!;
      const area = document.querySelector("textarea")!;
      const button = document.querySelector("button")!;
      const fields = new TrustedFields(document);
      const discovery = fields.discover();
      const frame = discovery.frames[0]!;
      const operation = crypto.randomUUID();
      let submitted = false;
      const prevent = (e: Event) => {
        submitted = true;
        e.preventDefault();
      };
      form.onsubmit = prevent;
      button.onclick = prevent;
      if (scenario === "visible") area.style.display = "block";
      account.onfocus = () => {
        if (scenario === "restore") {
          button.formAction = "/other";
          button.removeAttribute("formaction");
        }
        if (scenario === "restore-visible") {
          area.style.display = "block";
          area.style.display = "none";
        }
        if (scenario === "replace") button.replaceWith(button.cloneNode(true));
        if (scenario === "relink") button.removeAttribute("form");
        if (scenario === "override") button.formMethod = "get";
        if (scenario === "rename") account.name = "user";
        if (scenario === "swap") area.replaceWith(area.cloneNode(true));
        if (scenario === "rename-hidden") area.name = "other";
        if (scenario === "new-button") button.after(button.cloneNode(true));
        if (scenario === "duplicate")
          button.insertAdjacentHTML("afterend", '<div id="login"></div>');
      };
      account.oninput = () => {
        if (scenario === "after") area.style.display = "block";
      };
      let result = "ok";
      try {
        fields.prepare(
          {
            discovery_id: discovery.discovery_id,
            frame_handle: frame.frame_handle,
            fields: [{ role: "username", field_handle: frame.fields[0]!.field_handle }],
          },
          operation,
          Date.now() + 5000,
        );
        fields.fill(
          operation,
          SecretBytes.fromUtf8('{"username":"fixture@example.test"}'),
          () => scenario !== "no-approval",
        );
      } catch (error) {
        result =
          error instanceof Error && error.message === "FIELD_INPUT_UNKNOWN"
            ? "uncertain"
            : "refused";
      }
      if (scenario === "stable") {
        const native = Array.from(new FormData(form, button).entries());
        if (
          JSON.stringify(native) !==
          JSON.stringify([
            ["first", ""],
            ["second", ""],
          ])
        )
          result = "unexpected-native-data";
      }
      return [
        scenario,
        submitted ? "submitted" : result + "-" + Number(account.value === "fixture@example.test"),
      ];
    }),
  );
}

const namedPair =
  '<form id="login"><label>Email<input type="email" name="user" autocomplete="username"></label><label>Password<input type="password" name="pass" autocomplete="current-password"></label><button>Sign in</button></form>';
function reviewedSteps() {
  const inspect = (markup: string, extra = "") => {
    document.body.innerHTML = "<form>" + markup + "</form>" + extra;
    return new TrustedFields(document).discover().frames[0]!.fields.map((f) => f.role_hints[0]);
  };
  const { Adobe, Atlassian, AWS, Kakao, Stripe, Zoom } = reviewedLogins;
  const redHat = reviewedLogins["Red Hat"];
  const selected = Object.fromEntries(
    Object.entries(reviewedLogins).map(([site, html]) => [
      site,
      inspect(html, site === "Zoom" ? nextButton : ""),
    ]),
  );
  const rejected = [
    Adobe.replace("passwd", "otp"),
    Atlassian.replace("current-password", "new-password"),
    AWS.replace("IAM username", "Account ID"),
    AWS.replace("Account ID or alias", "Username"),
    AWS.replace('name="account"', 'name="username"'),
    AWS.replace('type="password"', 'type="text"'),
    AWS.replace("Sign in", "Register"),
    Kakao.replace("KakaoMail ID, email, phone number", "Verification code"),
    Kakao.replace('autocomplete="off"', 'autocomplete="new-password"'),
    Stripe.replace("password input", "new password"),
    Stripe.replace("required", "disabled required"),
    Stripe.replace("Sign in", "Sign up"),
  ].flatMap((html) => inspect(html));
  // Lookalikes the exact layouts refuse but the general rule for a form without
  // method or action accepts on the same role evidence as a POST form. Each
  // fill still happens behind the native navigation guard.
  const generalized = [
    Adobe.replace("visibility:hidden", "opacity:0"),
    Adobe.replace("Email address", "Billing address"),
    Atlassian.replace("Email*", "Card number*"),
    Atlassian.replace("visibility:hidden", "visibility:visible"),
    Atlassian.replace("current-password", 'current-password" value="occupied'),
    Kakao.replace("Enter Account Information", "Payment ID"),
    Kakao.replace("Log In", "Reset"),
    redHat.replace("required", ""),
    redHat.replace("Red Hat login", "Account ID"),
    redHat.replace("Next", "Recover"),
    redHat.replace("required", 'required placeholder="Billing address"'),
    Stripe.replace("required", 'required aria-disabled="true"'),
    Stripe.replace("required", 'required placeholder="Cardholder name"'),
    Stripe.replace(">Email<", ">Billing email<"),
    Stripe.replace('type="button"', 'type="submit"'),
    Zoom,
  ].map((html) => inspect(html));
  generalized.push(
    inspect(Zoom, nextButton + nextButton),
    inspect(Zoom.replace("display:none", "opacity:0"), nextButton),
    inspect(
      Zoom.replace("Enter email, Zoom Mail or phone number", "Enter phone number"),
      nextButton,
    ),
  );
  return { selected, rejected, generalized };
}

function developerReview() {
  const inspect = (markup: string) => {
    document.body.innerHTML = markup;
    return new TrustedFields(document).discover().frames[0]!.fields.map((f) => f.role_hints[0]);
  };
  const selected = Object.fromEntries(
    Object.entries(developerLogins).map(([name, html]) => [name, inspect(html)]),
  );
  const {
    Netlify,
    Render,
    Sentry,
    Vercel,
    Linear,
    Redis,
    Pulumi,
    Railway,
    Anthropic,
    Anaconda,
    Elastic,
    Mistral,
    Aiven,
    Grafana,
  } = developerLogins;
  const rejected = [
    ...Object.values(developerLogins).flatMap((html) => [
      html.replace(/<form[^>]*>/, '<form method="get">'),
      html.replace("<form", '<form target="_blank"'),
      html.replace("</form>", '<button formmethod="get">Other</button></form>'),
      html.replace("</form>", '<input name="other" type="email"></form>'),
      html.replace("<input", "<input readonly"),
    ]),
    Netlify.replace("Enter your password", "Enter your new password"),
    Render.replace("current-password", "new-password"),
    "<dialog open>" + Render + "</dialog>",
    Render.replace('method="dialog"', 'method="get"'),
    Vercel.replace("Continue with Email", "Sign up"),
    Linear.replace('type="hidden"', 'type="text"'),
    Railway.replace('name="extra"', 'name="method"'),
    Grafana.replace('aria-label="Email or username"', 'aria-label="Account number"'),
    Pulumi.replace('href="/"', 'href="https://other.example.test/"'),
    Grafana.replace('id="submit"', 'id="method"'),
    Grafana.replace('id="submit"', 'name="submit"'),
    Mistral.replace("Forgot password?", "Create account"),
    Redis.replace('href="./"', 'href="//other.example.test/"'),
    Redis.replace('action="#"', 'action="/other"'),
    Elastic.replace('href="/"', 'target="_blank"'),
    Vercel.replace("<button>", '<button id="submit">'),
    Elastic.replace('<button type="button">Show</button>', "<fieldset></fieldset>"),
    Render.replace('method="dialog"', 'method="DIALOG"'),
    Anthropic.replace('action=""', 'action="#"'),
  ].flatMap(inspect);
  // Refused by the exact layouts, accepted by the general rule on role evidence alone.
  const generalized = [
    Sentry.replace('aria-label="Email"', 'aria-label="Billing"'),
    Vercel.replace('name="email"', 'name="delivery"'),
    Aiven.replace("Remember me", "Receive updates"),
    Anaconda.replace("<fieldset>", "<fieldset><legend>Recovery</legend>"),
    Mistral.replace("Email", "Billing address"),
    Linear.replace('<input type="email"', '<input aria-labelledby="unknown" type="email"'),
  ].map(inspect);
  return { selected, rejected, generalized };
}

function floatingReview() {
  const inspect = (markup: string, change = false) => {
    document.body.innerHTML = markup;
    const receiver = new TrustedFields(document);
    const discovery = receiver.discover();
    const frame = discovery.frames[0]!;
    if (!frame.fields.length) return "blocked";
    const input = document.querySelector("input")!;
    const op = crypto.randomUUID();
    let filled = false;
    if (change)
      input.onfocus = () => {
        document.querySelector("label")!.htmlFor = "other";
      };
    try {
      receiver.prepare(
        {
          discovery_id: discovery.discovery_id,
          frame_handle: frame.frame_handle,
          fields: [{ field_handle: frame.fields[0]!.field_handle, role: "username" }],
        },
        op,
        Date.now() + 5000,
      );
      receiver.fill(
        op,
        SecretBytes.fromUtf8(JSON.stringify({ username: crypto.randomUUID() + "@example.test" })),
        () => true,
      );
      filled = true;
    } catch {}
    if (
      frame.fields.length !== 1 ||
      document.querySelector<HTMLInputElement>('input[type="password"]')!.value
    )
      return "unsafe";
    return filled && input.value && document.activeElement === input
      ? "filled"
      : input.value
        ? "unsafe"
        : "refused";
  };
  return [
    inspect(floatingLogin),
    inspect(floatingLogin, true),
    // Intended Bitwarden parity: a field fully covered by its own label is now accepted; the old
    // rule's second hit point directly on the input is dropped. Foreign covers still block (below).
    inspect(floatingLogin.replace("40%", "0")),
    inspect(floatingLogin.replace('for="username"', 'for="other"')),
    inspect(floatingLogin.replace("</form>", '<label for="username">Other</label></form>')),
    // A wrapping label is one of the field's own labels, even when it covers the centre.
    inspect(
      floatingLogin
        .replace('<label for="username"', "<label")
        .replace("</label>", "")
        .replace("<input", "<span><input")
        .replace(
          'style="width:100%;height:40px">',
          'style="width:100%;height:40px"></span></label>',
        ),
    ),
    // A foreign element over the centre still covers the field, even beside a genuine label.
    inspect(
      floatingLogin
        .replace("inset:0 40% 0 0", "inset:0 90% 0 0")
        .replace(
          "<input",
          '<div style="position:absolute;inset:0 40% 0 0;background:white;z-index:2"></div><input',
        ),
    ),
    // A field cut off at the viewport edge stays selectable while its centre is inside.
    inspect(floatingLogin.replace("position:relative;", "position:relative;margin-left:-100px;")),
    // A field whose centre lies outside the viewport is still refused.
    inspect(floatingLogin.replace("position:relative;", "position:relative;margin-left:-400px;")),
  ];
}

function namedReview() {
  const inspect = (markup: string) => {
    document.body.innerHTML = markup;
    return new TrustedFields(document).discover().frames[0]!.fields.map((f) => f.role_hints[0]);
  };
  const fragment = (markup: string) => '<form action="#">' + markup + "</form>";
  const soloFragment = fragment(fragmentLogins.JetBrains),
    pairFragment = fragment(fragmentLogins.DigitalOcean);
  const fragments = [inspect(soloFragment), inspect(pairFragment)];
  const covered = inspect(
    pairFragment + '<div style="position:fixed;inset:0;background:white;z-index:10"></div>',
  );
  const preview = TrustedFields.preview(document).map((f) => [f.role, f.state]);
  const eligible = inspect(namedPair);
  const emailStep =
    '<form><label>Email<input type="email" name="user" autocomplete="username"></label></form>';
  const solo = inspect(emailStep);
  const requiredPair = namedPair
    .replace(
      "Email<input",
      'Email or phone number *<input aria-label="Email or phone number" required',
    )
    .replace("Password<input", 'Password *<input aria-label="Password" required');
  const required = inspect(requiredPair);
  const explicitStep =
    '<form><label>Enter your email address<input name="email" type="email" autocomplete="on"></label><button>Sign in with email</button></form>';
  const explicit = inspect(explicitStep);
  const withButtons = inspect(
    namedPair
      .replace("<button>", '<button type="button">Help</button><button>')
      .replace("</form>", '<button type="button">Options</button></form>'),
  );
  const variants = [
    ...[soloFragment, pairFragment].flatMap((html) => [
      ...["", "#other", " #", "/login", "https://other.example/"].map((action) =>
        html.replace('action="#"', 'action="' + action + '"'),
      ),
      html.replace("<form", '<form method="get"'),
      html.replace("<button", '<button formaction="/other"'),
      html.replace("<button", '<button formmethod="get"'),
      html.replace("<button", '<button aria-disabled="true"'),
      html.replace("<button", '<input type="hidden" name="extra"><button'),
      html.replace('id="email"', 'id="contact"'),
      html.replace('name="email"', 'name="other"'),
      html.replace("<button>", "<button>Register</button><button>"),
      html + '<base href="/">',
    ]),
    namedPair.replace("<form", '<form action="#"'),
    soloFragment.replace('aria-label="Email"', 'aria-label="Billing"'),
    soloFragment.replace('autocomplete="username"', 'autocomplete="email"'),
    soloFragment.replace("Continue", "Recover"),
    soloFragment.replace("<label>", "<label>Recovery address"),
    pairFragment.replace("Password*", "Recovery code*"),
    pairFragment.replace("Log In", "Create account"),
    pairFragment.replace("required", ""),
    pairFragment.replace("none", "new-password"),
    pairFragment.replace('type="password"', 'hidden type="password"'),
    pairFragment.replace("Enter your password", "Enter your PIN"),
    namedPair.replace("<button>", '<button type="button" formmethod="get">Other</button><button>'),
    ...[
      'method="get"',
      'method="dialog"',
      'method=""',
      'action="/other"',
      'target="_blank"',
      'enctype="text/plain"',
      'role="search"',
    ].map((attr) => namedPair.replace("<form", "<form " + attr)),
    ...[
      'formaction="/alt"',
      'formmethod="get"',
      'formtarget="_blank"',
      'formenctype="text/plain"',
      'name="other"',
    ].map((attr) => namedPair.replace("<button", "<button " + attr)),
    ...[
      '<input name="also" autocomplete="username">',
      '<input type="hidden" name="hidden">',
      '<textarea name="extra"></textarea>',
      "<button>Continue</button>",
    ].map((extra) => namedPair.replace("</form>", extra + "</form>")),
    namedPair.replace('name="pass"', 'name="user"'),
    namedPair.replace('name="pass"', 'name="otp"'),
    namedPair.replace('name="user"', 'name="method"'),
    namedPair.replace("current-password", "new-password"),
    namedPair.replace("Sign in", "Register"),
    namedPair.replace('name="pass"', 'name="pass" dirname="other"'),
    namedPair.replace('name="user"', 'name="user" form="login"'),
    namedPair + '<input form="login" type="image">',
    namedPair + '<button form="login">Continue</button>',
    "<dialog open>" + namedPair + "</dialog>",
    namedPair + '<base href="/">',
  ];
  // Refused by the exact layouts, accepted by the general rule on role evidence alone.
  const generalized = [
    emailStep.replace('autocomplete="username"', 'autocomplete="email"'),
    requiredPair.replace("required", ""),
    requiredPair.replace("Email or phone number *", "Card number *"),
    requiredPair.replace("Password *", "Billing address *"),
    explicitStep.replace("Sign in with email", "Continue"),
    explicitStep.replace('name="email"', 'name="delivery"'),
    explicitStep.replace("Enter your email address", "Recovery address"),
    namedPair.replace("<button>Sign in</button>", ""),
    namedPair.replace("Email", "Billing address"),
  ].map(inspect);
  return {
    generalized,
    fragments,
    covered,
    preview,
    eligible,
    solo,
    withButtons,
    required,
    explicit,
    rejected: variants.flatMap(inspect),
  };
}
function namedOperations() {
  return Object.fromEntries(
    [
      "stable",
      "denied",
      "before",
      "focus",
      "rename",
      "replace",
      "override",
      "remove",
      "after",
      "move",
      "guard-css",
      "base-focus",
      "base-enable",
      "base-override",
      "dialog-denied",
      "fragment-focus",
      "fragment-input",
      "fragment-denied",
      "reveal-focus",
      "reveal-restore",
      "reveal-input",
      "swap-next",
    ].map((scenario) => {
      document.body.innerHTML = scenario.startsWith("reveal")
        ? "<form>" + reviewedLogins.Adobe + "</form>"
        : scenario === "swap-next"
          ? "<form>" + reviewedLogins.Zoom + "</form>" + nextButton
          : namedPair;
      if (scenario.startsWith("base-")) document.body.innerHTML = developerLogins.Redis;
      const preset = scenario === "dialog-denied";
      if (preset) document.body.innerHTML = developerLogins.Render;
      if (scenario.startsWith("fragment-"))
        document.body.innerHTML = '<form action="#">' + fragmentLogins.DigitalOcean + "</form>";
      if (scenario === "guard-css")
        document.body.insertAdjacentHTML("beforeend", "<style>form[method]{display:none}</style>");
      const form = document.forms[0]!;
      const account = form.querySelector("input")!;
      const pass = form.querySelector<HTMLInputElement>("input[type=password]")!;
      const button = form.querySelector("button")!;
      const fields = new TrustedFields(document);
      const discovery = fields.discover(),
        frame = discovery.frames[0]!;
      const operation = crypto.randomUUID();
      let result = "ok",
        events = 0,
        unsafe = false;
      form.onsubmit = (event) => {
        event.preventDefault();
        unsafe = true;
      };
      if (scenario === "before") button.formMethod = "get";
      account.onfocus = () => {
        if (scenario === "reveal-restore") {
          pass.style.visibility = "visible";
          pass.style.visibility = "hidden";
        }
        if (scenario === "base-focus") {
          const base = document.querySelector("base")!;
          base.href = "https://other.example.test/";
          base.setAttribute("href", "./");
        }
        if (scenario === "fragment-focus") {
          form.setAttribute("action", "/other");
          form.setAttribute("action", "#");
        }
        if (scenario === "reveal-focus") pass.style.visibility = "visible";
        if (scenario === "swap-next")
          document.body.lastElementChild!.replaceWith(
            document.body.lastElementChild!.cloneNode(true),
          );
        if (scenario === "focus") button.formAction = "/other";
      };
      form.oninput = () => {
        events++;
        if (form.method !== "dialog") unsafe = true;
        if (scenario === "base-enable" || scenario === "base-override") button.disabled = false;
        if (scenario === "base-override") button.formMethod = "get";
        if (scenario === "fragment-input") form.setAttribute("action", "/other");
        if (scenario === "reveal-input") pass.style.visibility = "visible";
        if (scenario === "rename") pass.name = "changed";
        if (scenario === "replace") button.replaceWith(button.cloneNode(true));
        if (scenario === "override") button.formMethod = "get";
        if (scenario === "remove") form.removeAttribute("method");
        if (scenario === "move") {
          const other = document.body.appendChild(document.createElement("form"));
          other.append(account);
          if (new FormData(other).has("user")) unsafe = true;
        }
      };
      pass.onchange = () => {
        if (scenario === "after") form.method = "get";
      };
      try {
        fields.prepare(
          {
            discovery_id: discovery.discovery_id,
            frame_handle: frame.frame_handle,
            fields: frame.fields.map((f) => ({
              field_handle: f.field_handle,
              role: f.role_hints[0]!,
            })),
          },
          operation,
          Date.now() + 5000,
        );
        if (form.hasAttribute("method") !== preset) unsafe = true;
        fields.fill(
          operation,
          SecretBytes.fromUtf8(
            JSON.stringify({
              username: crypto.randomUUID() + "@example.test",
              ...(frame.fields.length === 2 ? { password: crypto.randomUUID() } : {}),
            }),
          ),
          () => !preset && scenario !== "denied" && scenario !== "fragment-denied",
        );
      } catch (error) {
        result =
          error instanceof Error && error.message === "FIELD_INPUT_UNKNOWN"
            ? "uncertain"
            : "refused";
      }
      const data = new FormData(form);
      if (["override", "remove", "after"].includes(scenario) && Array.from(data.keys()).length)
        unsafe = true;
      if (
        scenario === "stable" &&
        (data.get("user") !== account.value || data.get("pass") !== pass.value)
      )
        unsafe = true;
      if (
        !events &&
        (form.getAttribute("method") !== (preset ? "dialog" : null) || account.value || pass.value)
      )
        unsafe = true;
      if (events === 1 && pass.value) unsafe = true;
      return [scenario, unsafe ? "unsafe" : result + "-" + events];
    }),
  );
}

// Only roles, preview states, the guard attribute and entry counts leave the page.
function scriptedReview() {
  const inspect = (markup: string, extra = "") => {
    document.body.innerHTML = markup + extra;
    return {
      states: TrustedFields.preview(document).map(({ role, state }) => role + ":" + state),
      accepted: tryRoles().accepted,
    };
  };
  const shapes = Object.fromEntries(
    Object.entries(scriptedLogins).map(([site, html]) => [site, inspect(html)]),
  );
  const { Postman, Vultr } = scriptedLogins;
  const rejected = {
    registration: inspect(
      Vultr.replace(
        "</button></form>",
        '</button><label>Confirm password<input type="password" name="confirm"></label></form>',
      ),
    ),
    newPassword: inspect(Vultr.replace("current-password", "new-password")),
    signUp: inspect(Vultr.replace(">Continue<", ">Sign up<")),
    explicitGet: inspect(Postman.replace("<form", '<form method="get"')),
    otherOrigin: inspect(Postman.replace("<form", '<form action="https://other.example.test/"')),
    external: inspect(Postman, '<input type="hidden" name="extra" form="sign-in-form">'),
    associated: inspect(Postman.replace('name="state"', 'name="state" form="sign-in-form"')),
    formaction: inspect(Postman.replace('type="submit"', 'type="submit" formaction="/other"')),
    image: inspect(Postman, '<input type="image" form="sign-in-form" alt="Go">'),
    baseTarget: inspect(Postman, '<base target="_blank">'),
    dialog: inspect("<dialog open>" + Postman + "</dialog>"),
    secondAccount: inspect(
      Vultr.replace("<label>Password", '<input name="phone" type="tel"><label>Password'),
    ),
    duplicateName: inspect(Postman.replace('name="state"', 'name="remember"')),
    shadowing: inspect(Postman.replace('name="state"', 'name="action"')),
    namedButton: inspect(Postman.replace('type="submit"', 'type="submit" name="go"')),
    twoSubmitters: inspect(Postman.replace("</form>", "<button>Other</button></form>")),
    textarea: inspect(Postman.replace("</form>", '<textarea name="note"></textarea></form>')),
  };
  return { shapes, rejected };
}

// After approval: is the guard installed, and can a later page change make native
// submission carry any entry? new FormData(form) dispatches the same formdata event.
function scriptedOperations() {
  const cases = ["stable", "method", "action", "override"] as const;
  return Object.fromEntries(
    Object.entries(scriptedLogins).map(([site, html]) => [
      site,
      Object.fromEntries(
        cases.map((scenario) => {
          document.body.innerHTML = html;
          const form = document.forms[0]!;
          const receiver = new TrustedFields(document);
          const discovery = receiver.discover();
          const frame = discovery.frames[0]!;
          const operation = crypto.randomUUID();
          let result = "filled";
          try {
            receiver.prepare(
              {
                discovery_id: discovery.discovery_id,
                frame_handle: frame.frame_handle,
                fields: frame.fields.map((f) => ({
                  field_handle: f.field_handle,
                  role: f.role_hints[0]!,
                })),
              },
              operation,
              Date.now() + 5000,
            );
            receiver.fill(
              operation,
              SecretBytes.fromUtf8(
                JSON.stringify({
                  username: crypto.randomUUID() + "@example.test",
                  ...(frame.fields.length === 2 ? { password: crypto.randomUUID() } : {}),
                }),
              ),
              () => true,
            );
          } catch {
            result = "refused";
          }
          const guard = form.getAttribute("method");
          if (scenario === "method") form.method = "get";
          if (scenario === "action") {
            form.method = "post";
            form.action = "https://other.example.test/collect";
          }
          if (scenario === "override")
            form.querySelector("button")!.setAttribute("formmethod", "get");
          // A script can still read the intact form while the guard holds.
          const entries = Array.from(new FormData(form).keys()).length;
          return [
            scenario,
            { result, guard, entries: scenario === "stable" ? entries > 0 : entries },
          ];
        }),
      ),
    ]),
  );
}

function unnamedReview() {
  const account = '<label>Email<input type="email" id="email"></label>';
  const password = '<label>Password<input type="password" autocomplete="current-password"></label>';
  const submit = "<button>Continue</button>";
  function inspect(body: string, attrs = "", extra = "") {
    document.body.innerHTML = '<form id="login" ' + attrs + ">" + body + submit + "</form>" + extra;
    const nativeEntries = Array.from(new FormData(document.forms[0]!).keys()).length;
    const accepted = tryRoles().accepted.flat();
    return {
      states: TrustedFields.preview(document).map(({ state }) => state),
      nativeEntries,
      ...(accepted.length ? { accepted } : {}),
    };
  }
  return {
    email: inspect(account),
    signedPair: inspect(
      '<label>Sign in with account name<input></label><label>Password<input type="password"></label><button>Sign in</button>',
    ),
    username: inspect('<label>Username<input id="username"></label>'),
    passkey: inspect(
      '<label>Email or username<input id="login-username" autocomplete="username webauthn" aria-label="Email or username"></label>',
    ),
    contradictory: inspect(
      '<label>Recovery code<input autocomplete="username webauthn" aria-label="Username"></label>',
    ),
    signup: inspect(account + '<input type="password" autocomplete="new-password">'),
    otherLabel: inspect(
      '<label>Postal address<input type="email" autocomplete="username" aria-label="Username"></label>',
    ),
    mixedPurpose: inspect(
      '<label>Username<input id="username" autocomplete="email" placeholder="Invitation code"></label>',
    ),
    hiddenPaired: inspect(
      '<label>Sign in with account name<input></label><label>Password<input hidden type="password"></label><button>Sign in</button>',
    ),
    pair: inspect(account + password),
    ambiguous: inspect(account + account),
    weak: inspect("<label>Account name<input></label>" + password),
    unrelated: inspect('<label>Recovery code<input type="email" id="email"></label>'),
    unsupported: inspect(account + '<input autocomplete="one-time-code">'),
    other: inspect(account + '<input type="hidden" name="other">'),
    external: inspect(account, "", '<input type="hidden" name="extra" form="login">'),
    image: inspect(account, "", '<input type="image" form="login">'),
    explicit: inspect(account, 'method="get"'),
    action: inspect(account, 'action=""'),
    invalid: inspect(account, 'method=""'),
    fallback: inspect(account, "", '<base target="_blank">'),
  };
}

function unnamedOperations() {
  const cases = [
    "stable",
    "no-approval",
    "before",
    "focus",
    "submitter",
    "external",
    "swap",
    "rename",
    "change",
    "after",
  ];
  return Object.fromEntries(
    cases.map((scenario) => {
      document.body.innerHTML =
        '<form id="login"><label>Email<input type="email" autocomplete="username"></label><label>Password<input type="password" autocomplete="current-password"></label><button>Sign in</button></form>';
      const form = document.forms[0]!;
      const account = document.querySelector("input")!;
      const password = document.querySelector<HTMLInputElement>("input[type=password]")!;
      const fields = new TrustedFields(document);
      const discovery = fields.discover();
      const frame = discovery.frames[0]!;
      const operation = crypto.randomUUID();
      let submitted = false;
      form.onsubmit = (event) => {
        submitted = true;
        event.preventDefault();
      };
      if (scenario === "before") form.method = "get";
      account.onfocus = () => {
        if (scenario === "focus") account.name = "new";
        if (scenario === "submitter") form.querySelector("button")!.formAction = "/other";
        if (scenario === "external")
          document.body.insertAdjacentHTML(
            "beforeend",
            '<input type="hidden" form="login" name="extra">',
          );
        if (scenario === "swap") password.replaceWith(password.cloneNode());
      };
      account.oninput = () => {
        if (scenario === "rename") account.name = "other";
        if (scenario === "change") form.action = "/other";
      };
      password.onchange = () => {
        if (scenario === "after") form.method = "post";
      };
      let result = "ok";
      try {
        fields.prepare(
          {
            discovery_id: discovery.discovery_id,
            frame_handle: frame.frame_handle,
            fields: (["username", "password"] as const).map((role, i) => ({
              role,
              field_handle: frame.fields[i]!.field_handle,
            })),
          },
          operation,
          Date.now() + 5000,
        );
        fields.fill(
          operation,
          SecretBytes.fromUtf8('{"username":"fixture@example.test","password":"synthetic"}'),
          () => scenario !== "no-approval",
        );
      } catch (error) {
        result =
          error instanceof Error && error.message === "FIELD_INPUT_UNKNOWN"
            ? "uncertain"
            : "refused";
      }
      const effects = [account, password].filter((e) => e.value !== "").length;
      return [scenario, submitted ? "submitted" : result + "-" + effects];
    }),
  );
}

function pairedEmail() {
  const user = '<input name="tid" placeholder="Email address">';
  const password = '<input type="password" name="tpasswd" placeholder="Password">';
  const setup = (contents: string) => {
    document.body.innerHTML = '<form method="post"><fieldset>' + contents + "</fieldset></form>";
  };
  const cases = [
    user + password,
    user,
    user + password + password,
    user + password.replace("tpasswd", "another"),
    user + password.replace("<input", "<input hidden"),
    user + password.replace("<input", "<input readonly"),
    user + password.replace("<input", '<input autocomplete="new-password"'),
    user.replace("Email address", "Recovery email") + password,
    user.replace("tid", "transaction") + password,
    user.replace("<input", '<input aria-label="Card number"') + password,
  ];
  const selections = cases.map((html) => {
    setup(html);
    return tryRoles().accepted[0];
  });
  const fills = ["stable", "hide", "replace"].map((change) => {
    setup(user + "<span>" + password + "</span>");
    const [account, partner] = inputs();
    const fields = new TrustedFields(document);
    const discovery = fields.discover();
    const frame = discovery.frames[0]!;
    const operation = crypto.randomUUID();
    account!.onfocus = () => {
      if (change === "hide") partner!.hidden = true;
      if (change === "replace") partner!.replaceWith(partner!.cloneNode(true));
    };
    try {
      fields.prepare(
        {
          discovery_id: discovery.discovery_id,
          frame_handle: frame.frame_handle,
          fields: [{ role: "username", field_handle: frame.fields[0]!.field_handle }],
        },
        operation,
        Date.now() + 5000,
      );
      fields.fill(operation, SecretBytes.fromUtf8('{"username":"synthetic-user"}'), () => true);
      return account!.value === "synthetic-user" && !partner!.value ? "matched" : "unexpected";
    } catch {
      return account!.value || partner!.value ? "unexpected" : "untouched";
    }
  });
  return { selections, fills };
}

function tryRoles() {
  const fields = new TrustedFields(document);
  const discovery = fields.discover();
  const frame = discovery.frames[0]!;
  const roles = ["username", "password", "totp"] as const;
  const accepted = frame.fields.map((field) =>
    roles.filter((role) => {
      try {
        const operation = crypto.randomUUID();
        fields.prepare(
          {
            discovery_id: discovery.discovery_id,
            frame_handle: frame.frame_handle,
            fields: [{ field_handle: field.field_handle, role }],
          },
          operation,
          Date.now() + 5000,
        );
        fields.cancel(operation);
        return true;
      } catch {
        return false;
      }
    }),
  );
  return { hints: frame.fields.map((field) => field.role_hints), accepted };
}

function challengeScenario(scenario: string) {
  document.body.innerHTML = '<form method="post"><input type="password"></form>';
  let now = Date.now();
  const receiver = new TrustedFields(document, () => now);
  const credentials = receiver.discover();
  const original = credentials.frames[0]!;
  const passwordOperation = crypto.randomUUID();
  receiver.prepare(
    {
      discovery_id: credentials.discovery_id,
      frame_handle: original.frame_handle,
      fields: [{ role: "password", field_handle: original.fields[0]!.field_handle }],
    },
    passwordOperation,
    now + 5000,
  );
  receiver.fill(
    passwordOperation,
    SecretBytes.fromUtf8(JSON.stringify({ password: crypto.randomUUID() })),
    () => true,
  );

  history.pushState({}, "", "/challenge");
  document.body.innerHTML =
    '<form method="post"><label for="code">Authenticator app</label><input id="code" name="totp" autocomplete="one-time-code"></form>';
  const label = document.querySelector("label")!;
  const input = document.querySelector("input")!;
  if (scenario.startsWith("challenge-labelled")) {
    input.name = "code";
    input.autocomplete = "off";
  }
  if (scenario === "challenge-reassigned") label.textContent = "Recovery code";
  const discovery = receiver.discover();
  const frame = discovery.frames[0]!;
  if (scenario === "challenge-reassigned") label.textContent = "Authenticator app";
  const operation = crypto.randomUUID();
  const deadline = now + 1000;
  try {
    receiver.prepare(
      {
        discovery_id: discovery.discovery_id,
        frame_handle: frame.frame_handle,
        fields: [{ role: "totp", field_handle: frame.fields[0]!.field_handle }],
      },
      operation,
      now + 5000,
    );
    if (scenario === "challenge-expired")
      input.onfocus = () => {
        now = deadline;
      };
    if (scenario === "challenge-labelled-lost")
      input.onfocus = () => {
        label.firstChild!.textContent = "Recovery code";
      };
    if (scenario === "challenge-switched")
      input.onfocus = () => {
        label.firstChild!.textContent = "Recovery code";
      };
    if (scenario === "challenge-changed")
      input.oninput = () => {
        input.placeholder = "Backup code";
      };
    receiver.fill(operation, SecretBytes.fromUtf8('{"totp":"001234"}'), () => true, deadline);
    return {
      fresh: credentials.discovery_id !== discovery.discovery_id,
      matched: input.value === "001234",
    };
  } catch (error) {
    return {
      code: error instanceof Error ? error.message : "unknown",
      touched: input.value !== "",
    };
  }
}

function formlessScenario(scenario: string) {
  // Google desktop preloads a hidden password step without native form owners.
  document.body.innerHTML = `<main><section id="identifier-step"><input name="identifier" autocomplete="username webauthn"></section><section id="password-step" hidden><input name="Passwd" type="password" autocomplete="current-password"></section><button type="button">Next</button></main>`;
  const username = document.querySelector<HTMLInputElement>("input")!;
  const password = document.querySelector<HTMLInputElement>('input[type="password"]')!;
  const fields = new TrustedFields(document);
  const select = (...roles: Array<"username" | "password">) => {
    const discovery = fields.discover();
    const frame = discovery.frames[0]!;
    const selected = roles.map((role) => {
      const field = frame.fields.find((entry) => entry.role_hints.includes(role));
      if (!field) throw new Error("FIELD_MISSING");
      return { field_handle: field.field_handle, role };
    });
    const operation = crypto.randomUUID();
    fields.prepare(
      {
        discovery_id: discovery.discovery_id,
        frame_handle: frame.frame_handle,
        fields: selected,
      },
      operation,
      Date.now() + 5_000,
    );
    return { operation, discovery };
  };
  if (scenario === "formless-orphan") {
    username.setAttribute("form", "missing-form");
    return { fields: fields.discover().frames[0]!.fields.length };
  }
  if (["formless-same-root", "formless-shadow", "formless-mixed-roots"].includes(scenario)) {
    password.parentElement!.hidden = false;
    if (scenario !== "formless-same-root") {
      const host = document.createElement("div");
      document.body.append(host);
      const root = host.attachShadow({ mode: "open" });
      root.append(password);
      if (scenario === "formless-shadow") root.prepend(username);
    }
    try {
      const selected = select("username", "password");
      const filled = fields.fill(
        selected.operation,
        SecretBytes.fromUtf8('{"username":"synthetic-user","password":"synthetic-password"}'),
        () => true,
      );
      return { ok: true, fields_filled: filled, matched: password.value === "synthetic-password" };
    } catch (error) {
      return {
        ok: false,
        code: error instanceof Error ? error.message : "FIELD_REQUEST_REFUSED",
        input_count: Number(username.value !== "") + Number(password.value !== ""),
      };
    }
  }
  const first = select("username");
  const hiddenPasswordExcluded = first.discovery.frames[0]!.fields.length === 1;
  fields.fill(first.operation, SecretBytes.fromUtf8('{"username":"synthetic-user"}'), () => true);

  document.querySelector<HTMLElement>("#identifier-step")!.hidden = true;
  document.querySelector<HTMLElement>("#password-step")!.hidden = false;
  history.pushState({}, "", "/google-password-step");
  let form: HTMLFormElement | undefined;
  if (scenario !== "formless-google-steps") {
    form = document.createElement("form");
    form.method = scenario === "formless-associate-post" ? "post" : "get";
    form.id = "new-form";
    document.body.append(form);
  }
  const selected = select("password");
  const safeMetadata = !JSON.stringify(selected.discovery).includes("synthetic-user");
  if (form) {
    const owner = form;
    if (scenario === "formless-associate-get") password.setAttribute("form", form.id);
    else if (scenario === "formless-on-input")
      password.addEventListener("input", () => owner.append(password), { once: true });
    else form.append(password);
  }
  try {
    const filled = fields.fill(
      selected.operation,
      SecretBytes.fromUtf8('{"password":"synthetic-password"}'),
      () => true,
    );
    return {
      ok: true,
      fields_filled: filled,
      hidden_password_excluded: hiddenPasswordExcluded,
      webauthn_autocomplete: first.discovery.frames[0]!.webauthn_autocomplete === true,
      new_discovery: selected.discovery.discovery_id !== first.discovery.discovery_id,
      matched: username.value === "synthetic-user" && password.value === "synthetic-password",
      safe_metadata: safeMetadata,
    };
  } catch (error) {
    return {
      ok: false,
      code: error instanceof Error ? error.message : "FIELD_REQUEST_REFUSED",
      password_input: password.value !== "",
    };
  }
}

chrome.runtime.onMessage.addListener(
  (message: any, sender: any, reply: (value: unknown) => void) => {
    if (
      sender.id !== chrome.runtime.id ||
      sender.tab ||
      message?.channel !== "fixture-trusted-fields"
    )
      return;
    if (message.kind === "nested") {
      document.body.innerHTML =
        '<iframe src="/same-frame-shadow" style="width:700px;height:400px;border:0"></iframe>';
      reply({ ok: true });
      return;
    }
    if (message.kind === "ready") {
      reply({ ready: true });
      return;
    }
    if (message.scenario === "provider-hints") {
      const results = [];
      for (const [name, tokens] of [
        ["login_id", "webauthn username email"],
        ["login_id", "webauthn username one-time-code"],
        ["login_id", "webauthn username cc-number"],
        ["postalCode", "webauthn username email"],
      ] as const) {
        document.body.innerHTML = `<form method="post"><input id="loginId" name="${name}" autocomplete="${tokens}"><input type="password" autocomplete="current-password" style="width:0;height:0"></form>`;
        const frame = new TrustedFields(document).discover().frames[0]!;
        results.push({
          roles: frame.fields.map((f) => f.role_hints),
          marker: !!frame.webauthn_autocomplete,
        });
      }
      reply({ results });
      return;
    }
    if (message.scenario === "targets") {
      const results = [];
      for (const target of ["_top", "_parent", "_blank", "other"]) {
        document.body.innerHTML =
          '<form method="post"><input autocomplete="username webauthn"></form>';
        document.querySelector("form")!.target = target;
        results.push(new TrustedFields(document).discover().frames[0]!.fields.length);
      }
      reply({ results });
      return;
    }
    if (message.scenario === "email-step-review") return reply(emailStepReview());
    if (message.scenario === "email-step-operations") return reply(emailStepOperations());
    if (message.scenario === "reviewed-steps") return reply(reviewedSteps());
    if (message.scenario === "named-operations") return reply(namedOperations());
    if (message.scenario === "developer-review") return reply(developerReview());
    if (message.scenario === "floating-review") return reply(floatingReview());
    if (message.scenario === "named-review") return reply(namedReview());
    if (message.scenario === "unnamed-operations") return reply(unnamedOperations());
    if (message.scenario === "unnamed-review") return reply(unnamedReview());
    if (message.scenario === "scripted-review") return reply(scriptedReview());
    if (message.scenario === "scripted-operations") return reply(scriptedOperations());
    if (message.scenario === "paired-email") return reply(pairedEmail());
    if (message.scenario === "account-labels") return reply(accountLabels());
    if (message.scenario === "mixed-forms") return reply(mixedForms());
    if (message.scenario === "blocked-pairs") return reply(blockedPairs());
    if (message.scenario === "additional-roles") return reply(additionalRoles());
    if (message.scenario === "recognition" || message.scenario === "mfa") {
      reply(recognitionScenario(message.scenario === "mfa"));
      return;
    }
    if (message.scenario?.startsWith("challenge-")) {
      reply(challengeScenario(message.scenario));
      return;
    }
    if (message.scenario?.startsWith("formless-")) {
      try {
        reply(formlessScenario(message.scenario));
      } catch {
        reply({ ok: false, code: "FIELD_MISSING" });
      }
      return;
    }
    const existing = inputs();
    const form = existing.find((field) => field.type === "password")?.form;
    if (!form) {
      reply({ ok: false });
      return;
    }
    if (message.kind === "verify") {
      reply({
        matched: inputs().some(
          (field) => field.type === "password" && field.value === "synthetic-password",
        ),
        input_count: inputs().filter((field) => field.value !== "").length,
      });
      return;
    }
    const otp = document.createElement("input");
    otp.type = message.scenario === "number-totp" ? "number" : "text";
    otp.autocomplete = "one-time-code";
    if (message.scenario === "otp-too-long") otp.maxLength = 6;
    form.append(otp);
    if (message.kind === "setup") {
      reply({ ok: true });
      return;
    }
    let now = Date.now();
    const fields = new TrustedFields(document, () => now);
    const item = SecretBytes.fromUtf8(
      JSON.stringify({
        username: "synthetic-user",
        password: "synthetic-password",
        totp: message.scenario === "otp-too-long" ? "00123456" : "001234",
      }),
    );
    let phase = "discover";
    try {
      if (message.scenario.startsWith("clobbered-elements")) {
        const clobber = document.createElement("input");
        clobber.type = "hidden";
        clobber.name = "elements";
        form.append(clobber);
        if (message.scenario === "clobbered-elements-override")
          form
            .querySelector("button")!
            .setAttribute("formaction", "https://other.example.test/receive");
      }
      if (message.scenario === "ambiguous") {
        const second = existing
          .find((field) => field.type === "password")!
          .cloneNode() as HTMLInputElement;
        second.name = "another-password";
        form.append(second);
      }
      // Poison arbitrary page attributes; safe discovery must never copy them.
      for (const field of inputs()) field.setAttribute("aria-label", "secret-attribute-canary");
      const discovery = fields.discover();
      const frame = discovery.frames[0]!;
      const selected = ["username", "password", "totp"].map((role) => ({
        role: role as "username" | "password" | "totp",
        field_handle:
          frame.fields.find((field) => field.role_hints.includes(role as any))?.field_handle ??
          crypto.randomUUID(),
      }));
      if (message.scenario === "ambiguous") {
        const passwords = frame.fields.filter((field) => field.kind === "password");
        selected.push({ role: "password", field_handle: passwords[1]!.field_handle });
      }
      const selection = {
        discovery_id: discovery.discovery_id,
        frame_handle: frame.frame_handle,
        fields: selected,
      };
      const operation = crypto.randomUUID();
      if (message.scenario === "discovery-expired") now += 30_001;
      if (message.scenario === "foreign-handle") selected[0]!.field_handle = crypto.randomUUID();
      phase = "prepare";
      const prepared = fields.prepare(selection, operation, now + 5_000);
      if (message.scenario === "password-becomes-code")
        form.addEventListener(
          "focus",
          () =>
            inputs()
              .find((field) => field.type === "password")!
              .setAttribute("aria-label", "SMS verification code"),
          { capture: true, once: true },
        );
      if (message.scenario === "otp-shrinks-on-focus")
        form.addEventListener("focus", () => (otp.maxLength = 1), { capture: true, once: true });
      if (message.scenario === "replace") {
        const password = inputs().find((field) => field.type === "password")!;
        password.replaceWith(password.cloneNode());
      }
      if (message.scenario === "mutate-type")
        inputs().find((field) => field.type === "password")!.type = "text";
      if (message.scenario === "cross-action") form.action = "https://other.example.test/receive";
      if (message.scenario === "hidden") form.hidden = true;
      if (message.scenario === "hide-parent") (window.frameElement as HTMLElement).hidden = true;
      if (message.scenario === "covered") {
        const cover = document.createElement("div");
        cover.style.cssText = "position:fixed;inset:0;z-index:9999;background:white";
        document.body.append(cover);
      }
      if (message.scenario === "expired") now += 30_001;
      if (message.scenario === "navigation") history.pushState({}, "", "/different-page");
      if (message.scenario === "mutate-on-input")
        form.addEventListener(
          "input",
          () => {
            form.action = "https://other.example.test/receive";
          },
          { once: true },
        );
      if (message.scenario === "cosmetic-focus" || message.scenario === "cosmetic-input")
        form.addEventListener(
          message.scenario === "cosmetic-focus" ? "focus" : "input",
          () => {
            form.classList.toggle("active");
            form.style.backgroundColor = "white";
          },
          true,
        );
      if (message.scenario === "hide-style-focus" || message.scenario === "hide-style-input")
        form.addEventListener(
          message.scenario === "hide-style-focus" ? "focus" : "input",
          () => {
            form.style.display = "none";
          },
          { once: true, capture: true },
        );
      // Model a controlled form whose app state only updates on text-edit events.
      const edits = new Set<EventTarget>();
      let editCount = 0;
      let changes = 0;
      if (message.scenario === "controlled") {
        form.addEventListener("input", (event) => {
          editCount++;
          if (
            event instanceof InputEvent &&
            event.target &&
            event.bubbles &&
            event.composed &&
            event.data === null &&
            event.dataTransfer === null &&
            !event.isTrusted
          )
            edits.add(event.target);
        });
        form.addEventListener("change", () => changes++);
      }
      phase = "fill";
      const filled = fields.fill(
        operation,
        item,
        () => message.scenario !== "revoked",
        message.scenario === "input-expired" ? now - 1 : undefined,
      );
      let replay = false;
      try {
        fields.fill(operation, item, () => true);
      } catch {
        replay = true;
      }
      reply({
        ok: true,
        fields: filled,
        ...(message.scenario === "controlled" ? { editCount, accepted: edits.size, changes } : {}),
        safe_metadata: !JSON.stringify(discovery).includes("secret-attribute-canary"),
        frozen: Object.isFrozen(prepared) && Object.isFrozen(prepared.fields),
        matched:
          inputs().some(
            (field) => field.type === "password" && field.value === "synthetic-password",
          ) && otp.value === "001234",
        replay_refused: replay,
        chain_depth: frame.origin_chain.length,
      });
    } catch (error) {
      reply({
        ok: false,
        phase,
        code: error instanceof Error ? error.message : "FIELD_REQUEST_REFUSED",
        input_count: inputs().filter((field) => field.value !== "").length,
      });
    } finally {
      item.zeroize();
    }
  },
);
