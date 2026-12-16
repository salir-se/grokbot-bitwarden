# Grok Bot Bitwarden Receiver privacy policy

Last updated December 16, 2026

This policy covers the Chrome extension published by the [salir-se project](https://github.com/salir-se/grokbot-bitwarden) and the [hosted access service](https://gbb.salir.one/) it uses. Their purpose is to let you authorize Bitwarden login fills in Grok Bot’s browser and control the resulting website sessions.

**Use a dedicated browser profile you trust.** The destination page, scripts on it and the operator of Grok Bot’s browser can access values after they reach the form. Consider who controls that browser before you approve a fill. A website may keep you signed in even after you disconnect Bitwarden.

## What we handle and why

- **Pairing and authentication.** You unlock Bitwarden on your own device. The access page uses the service to relay sign-in and encrypted vault synchronization requests to your selected Bitwarden region. These requests can include your email address, authentication proofs, access tokens and encrypted vault data. The vault relay does not save these request or response bodies. The master password and vault decryption keys stay on your device.
- **Authorized fills.** You can approve each request or enable a matching fill allowance while your source remains unlocked. The access page encrypts selected fields for the paired receiver. The service forwards the encrypted delivery. The receiver decrypts the requested username or email address, password or one-time password secret in memory. It uses the secret to generate a current code locally and fills only that code in the verification field. The receiver does not save a copy of your vault or store these credentials in its own persistent storage.
- **Website and form information.** The extension runs on HTTPS pages and their frames. It checks tab and frame URLs, navigation, focus, form structure, field labels and visibility to find the requested fields and reject a changed destination. For a requested operation, the service processes the website origin, field categories, temporary references, request status and your decisions. An origin is the scheme, host and port. The extension does not upload a general browsing history.
- **Grok Bot.** The connector can return requested website and field information, temporary account references, available field types, optional account labels and operation results. Keep secrets out of labels. Tool responses exclude plaintext credentials. This does not prevent the agent from seeing filled data in its browser.
- **Infrastructure.** Cloudflare hosts the service and processes network information such as IP addresses to route requests and limit abuse. The service uses encrypted HTTPS and WebSocket connections. If you enable notifications on the access page, the service stores a push subscription and sends an encrypted notification through the browser’s push provider. You can turn notifications off on that device.

## What stays on your devices and for how long

Your access page uses a browser admission cookie, local pairing information and a tab-specific log of up to 1,000 activity records. Disconnecting does not erase the tab log. Closing the tab ends its normal storage lifetime. Clear site data on your own device to remove locally remembered settings. The receiver’s temporary pairing authority ends when its worker restarts.

The service stores connection identifiers, pairing verification data, approval settings, request and cleanup records to coordinate access and retries. Unfinished setup expires after ten minutes. With no access page open, ordinary sessions expire after 24 hours of inactivity. Revoked sessions have a 15-minute idle retention period. Cleanup records follow the separate schedule below.

**Field highlighting stays in your browser.** When you choose Highlight fields, the extension briefly marks recognized fields on the current page and shows their roles and any blocking reasons in the popup. The website may notice the overlay. This check does not fill the form, save examples or send its results to Grok Bot or our service.

**Field suggestions are optional.** You can save up to 20 examples of field categories locally and clear them in the popup. Separately, if you choose to share a pattern on the access page, the receiver sends categories describing the field’s label and the shape of its name and ID to improve recognition. Shared patterns omit values, raw labels, website addresses and account identifiers. The service removes them at UTC midnight on day 30.

## How to clear website sessions

Enable cleanup on the access page before a fill. The first managed fill sets a 24-hour deadline. Later fills do not extend it. You can use **Clean up now** in the receiver or request cleanup of one or all managed websites from your access page. **Emergency stop and disconnect** revokes credential access immediately and requests cleanup. A separate single sign-on application may need to be added while it is open.

The receiver stores the origin, deadline, status and a cleanup-only identifier locally. It closes matching tabs and asks Chrome to delete cookies, caches and website storage without reading cookie values. Chrome can clear cookies across the domain and its subdomains, signing out other accounts. This cannot invalidate session copies elsewhere. Use the website’s own session controls if you suspect theft.

A closed browser must run again to clear data. Remote requests need connectivity. Failed deletions are retried. After local deletion, the receiver removes its entry on acknowledgement or retires the pending receipt 48 hours after the original deadline. Once a connection is retired, the service schedules remaining cleanup records for removal at that same cutoff. Uninstalling the extension can prevent pending cleanup. Clear managed sites before uninstalling.

## Limited Use

We use extension data only to provide, secure and improve the features described here. We comply with the Chrome Web Store User Data Policy, including its [Limited Use requirements](https://developer.chrome.com/docs/webstore/program-policies/limited-use). We do not sell user data or use it for advertising, unrelated profiling, credit decisions or lending. We restrict transfers to the services needed for these features, security and legal obligations. Human review of personal data is limited to cases permitted by that policy, such as specific consent, security investigations or legal requirements.

## Contact and deletion requests

For privacy questions or requests to access, correct or delete information, contact [legal@salir.se](mailto:legal@salir.se). Never send passwords, one-time codes, access links or vault contents. Websites, Bitwarden and the operator of your agent browser control their own copies of data. Contact them directly about those copies.
