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
