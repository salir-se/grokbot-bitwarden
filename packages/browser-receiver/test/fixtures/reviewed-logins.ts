// Synthetic structures only. No provider scripts, destinations or account data.
export const reviewedLogins = {
  Adobe: `<input type="email" name="username" autocomplete="email webauthn" aria-label="Email address">
    <input type="password" name="passwd" autocomplete="current-password" aria-hidden="true" tabindex="-1" style="visibility:hidden" placeholder="Password">
    <button>Continue</button>`,
  Atlassian: `<label id="prompt">Email*<input name="username" type="email" required autocomplete="username" aria-labelledby="prompt" placeholder="Enter your email"></label>
    <div style="visibility:hidden"><span id="secret">Password</span><input type="password" name="password" autocomplete="current-password" aria-labelledby="secret"><button type="button"></button></div>
    <label>Remember me<input type="checkbox" name="remember"></label><button type="button">Help</button><button>Continue</button><button type="button">Other</button>`,
  AWS: `<button type="button">Help</button><label>Account ID or alias(Don't have?)<input name="account" id="account" autocomplete="on"></label>
    <input type="checkbox" aria-label="Remember this account">
    <label>IAM username<input name="username" id="username" autocomplete="on"></label>
    <label>Password<input name="password" id="password" autocomplete="on" type="password"></label>
    <input type="checkbox" aria-label="Show Password"><button type="button">Options</button><button>Sign in</button><button type="button">Other</button>`,
  Kakao: `<label>Enter Account Information<input name="loginId" id="loginId-1" autocomplete="webauthn" placeholder="KakaoMail ID, email, phone number"></label>
    <label>Enter Password<input name="password" type="password" autocomplete="off" placeholder="Password"></label>
    <label>Save Login Information<input name="save" type="checkbox"></label><button type="button">Help</button><button>Log In</button><button type="button">Other</button>`,
  "Red Hat": '<label>Red Hat login<input name="username" required></label><button>Next</button>',
  Stripe: `<label for="email">Email</label><label for="email" id="mail-label">email input</label>
    <input id="email" name="email" type="email" autocomplete="username email" aria-labelledby="mail-label" aria-label="email input" required>
    <label for="pass">Password<a>Forgot your password?</a></label><label for="pass" id="pass-label">password input</label>
    <input id="pass" name="password" type="password" autocomplete="current-password" aria-labelledby="pass-label" aria-label="password input">
    <label>Remember me on this device<input type="checkbox" checked></label><button type="button" aria-disabled="true">Sign in</button>`,
  Zoom: `<input name="account" id="email" autocomplete="off" aria-label="Enter email, Zoom Mail or phone number">
    <div aria-hidden="true" style="display:none"><input name="password" type="password" autocomplete="off" tabindex="-1"><button type="button" aria-label="Show password"></button></div>`,
};
export const nextButton = '<button type="button">Next</button>';

// Both pages explicitly point at the document fragment and omit method.
export const fragmentLogins = {
  JetBrains: `<label><input id="email" name="email" autocomplete="username" placeholder="Email" aria-label="Email"></label><button>Continue</button>`,
  DigitalOcean: `<label>email*<input required type="email" id="email" name="email" autocomplete="none" placeholder="Enter your email address"></label>
    <label>Password*<input required type="password" id="password" name="password" autocomplete="none" placeholder="Enter your password"></label><button>Log In</button>`,
};

// Structural replicas of public developer sign-ins. The form controls and
// their relationships matter. No site code, values or external URLs.
export const developerLogins = {
  Vercel:
    '<form><input type="email" name="email" autocomplete="email" placeholder="Email Address" aria-label="Email Address" required><button>Continue with Email</button></form>',
  Netlify:
    '<form><label>Enter your email address<input name="email" autocomplete="email" type="email" placeholder="Email" required></label><label>Enter your password<input name="password" type="password" autocomplete="current-password" placeholder="Password" required></label><button>Log in</button></form>',
  Render:
    '<form method="dialog"><label>Email<input type="email" name="email" autocomplete="email" placeholder="you@example.com"></label><label>Password<input type="password" name="password" autocomplete="current-password"></label><button type="button" aria-label="Show password"></button><button>Sign in</button></form>',
  Sentry:
    '<form><input type="email" name="email" autocomplete="email" placeholder="Email" aria-label="Email" required><input type="password" name="password" autocomplete="current-password" placeholder="Password" aria-label="Password" required><button type="button">Show</button><button hidden>Log in to Sentry</button></form>',
  Anaconda:
    '<form><fieldset><input type="text" name="email" autocomplete="username"></fieldset><button>Sign In</button></form>',
  Grafana:
    '<form><input name="login" placeholder="Email or username" aria-label="Email or username"><button id="submit" aria-label="Sign In">Sign In</button></form>',
  Anthropic:
    '<form method="dialog" action=""><input type="email" id="email" autocomplete="email" placeholder="Enter your email" aria-label="Email" required><button>Continue with email</button><button type="button" hidden>Other</button></form>',
  Railway:
    '<form><input type="hidden" name="extra"><label>Email<input type="email" name="email" placeholder="hello@example.test"></label><button disabled>Continue</button></form>',
  Aiven:
    '<form><label>Email<input type="email" name="email" autocomplete="on" placeholder="name@example.test"></label><label>Remember me<input type="checkbox"></label><button disabled>Log in</button></form>',
  Mistral:
    '<form><label>Email<a href="/recovery">Forgot password?</a><input type="text" name="email" autocomplete="username" placeholder="you@example.com"></label><button hidden></button></form>',
  Linear:
    '<form><input type="email" autocomplete="off" placeholder="Enter your email address…"><input type="hidden" name="extra"><button>Continue with email</button></form>',
  Pulumi:
    '<base href="/"><form><input name="emailOrUsername" autocomplete="username webauthn" aria-label="Email or username" placeholder="Email or username"></form>',
  Redis:
    '<base href="./"><form action="#"><label>Email:<input type="email" name="email" autocomplete="email"></label><label>Password:<input type="password" name="password" autocomplete="password"></label><button disabled>Login</button></form>',
  Elastic:
    '<base href="/"><form><input name="email" aria-label="Email" placeholder="Email"><input type="password" name="password" aria-label="Password" placeholder="Password"><button type="button">Show</button><button disabled>Log in</button><button type="button">Provider</button><button type="button">Provider</button><button type="button">Provider</button></form>',
};
export const floatingLogin =
  '<form method="post"><div style="position:relative;width:300px"><label for="username" style="position:absolute;inset:0 40% 0 0;background:white">Username or email address *</label><input id="username" name="username" autocomplete="email" required style="width:100%;height:40px"></div><input type="password" hidden aria-hidden="true"><button>Continue</button></form>';

// Ordinary script-driven sign-ins with neither method nor action. Structure
// only, reduced from private diagnostics of signed-out public pages.
export const scriptedLogins = {
  Postman:
    '<form id="sign-in-form"><label for="username">Email or username</label><input type="text" name="username" id="username" autocomplete="off"><label for="password">Password</label><input type="password" name="password" id="password"><input type="hidden" name="state"><label><input type="checkbox" name="remember">Stay signed in</label><button type="button" aria-label="Show password"></button><button type="submit">Sign In</button></form>',
  X: '<div role="dialog"><form><label>Email or username<span>Email or username</span><input type="text" name="username_or_email" autocomplete="username webauthn"></label><input type="password" name="password" inert style="opacity:0"><button type="button">Next</button><button type="button">Forgot password?</button></form></div>',
  Vultr:
    '<form><label for=":r0:-form-item">Email address</label><input type="email" name="email" id=":r0:-form-item" autocomplete="username" placeholder="Enter email address"><label>Password<input type="password" name="password" autocomplete="current-password" maxlength="72"></label><button type="button" aria-label="Show password"></button><button type="submit">Continue</button></form>',
  "Mistral AI":
    '<form><label>Email<input type="text" name="email" autocomplete="username" placeholder="you@example.com"></label><button type="submit"><svg width="16" height="16" aria-hidden="true"></svg></button></form>',
};
