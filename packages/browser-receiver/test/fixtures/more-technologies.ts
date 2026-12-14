// Reduced controls only. See docs/analysis/more-auth-technologies.md for versions and scope.
const post = (body: string) => `<form method="post">${body}</form>`;
const kanidmPassword =
  '<input type="password" id="password" name="password" autocomplete="current-password">';
const kanidmTotp =
  '<input type="text" id="totp" name="totp" inputmode="numeric" autocomplete="one-time-code">';
// Kanidm hides individual helper inputs with Bootstrap's d-none utility.
const hidden = (input: string) => input.replace("<input ", '<input style="display:none" ');
const nextcloud = (allowed: boolean) =>
  post(
    `<input type="text" id="user" name="user" maxlength="255" autocomplete="${allowed ? "username" : "off"}">` +
      `<input type="password" id="password" name="password" autocomplete="${allowed ? "current-password" : "off"}">`,
  );

export const moreTechnologies = {
  giteaLogin: post(
    '<input type="text" id="user_name" name="user_name" required><input type="password" id="password" name="password" autocomplete="current-password" required>',
  ),
  giteaTotp: post(
    '<input type="text" id="passcode" name="passcode" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]*" required>',
  ),
  giteaScratch: post('<input type="text" id="token" name="token" autocomplete="off" required>'),
  kanidmLogin: post(
    '<input type="text" id="username" name="username" autocomplete="username">' +
      hidden(kanidmPassword) +
      hidden(kanidmTotp),
  ),
  kanidmPassword: post(kanidmPassword),
  kanidmTotp: post(
    hidden(kanidmPassword) +
      '<label for="totp">Two-factor authentication code</label>' +
      kanidmTotp,
  ),
  kanidmBackup: post('<input type="password" id="backupcode" name="backupcode">'),
  nextcloudLogin: nextcloud(true),
  nextcloudOff: nextcloud(false),
  logtoIdentifier:
    '<form><input type="text" name="identifier" autocomplete="username email"></form>',
  logtoConditional:
    '<form><input type="text" name="identifier" autocomplete="username webauthn"></form>',
  logtoPassword:
    '<form><input hidden readonly name="identifier" autocomplete="username"><input type="password" name="password" autocomplete="current-password"></form>',
  shibbolethLogin: post(
    '<input type="text" id="username" name="j_username"><input type="password" id="password" name="j_password">',
  ),
  tomcatLogin:
    '<form method="post" action="j_security_check"><input type="text" name="j_username"><input type="password" name="j_password"></form>',
};
