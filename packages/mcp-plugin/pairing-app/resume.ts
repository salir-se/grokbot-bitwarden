/** The neutral PWA start page accepts explicit invitations, never direct session addresses. */
export function resumeDestination(value: string, origin: string): string | null {
  try {
    const url = new URL(value.trim());
    return url.origin === origin &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      /^\/pair\/(?:b\.[A-Za-z0-9_-]{22}|join\/[A-Za-z0-9_-]{22})$/.test(url.pathname)
      ? url.pathname
      : null;
  } catch {
    return null;
  }
}

export function wireResumePage(browser: Window = window): void {
  const form = browser.document.getElementById("resume-form");
  const input = browser.document.getElementById("resume-link") as HTMLInputElement | null;
  const status = browser.document.getElementById("resume-status");
  const paste = browser.document.getElementById("resume-paste") as HTMLButtonElement | null;
  const message = (text: string) => {
    if (status) status.textContent = text;
  };
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    const path = resumeDestination(input?.value ?? "", browser.location.origin);
    if (path === null) {
      message("Paste a current pairing or invitation link from this site.");
      return;
    }
    if (input) input.value = "";
    browser.location.assign(path);
  });
  if (paste) {
    paste.hidden = !browser.navigator.clipboard?.readText;
    paste.addEventListener("click", () => {
      void browser.navigator.clipboard
        .readText()
        .then((text) => {
          if (resumeDestination(text, browser.location.origin) === null) {
            message(
              "The clipboard does not contain a current pairing or invitation link from this site.",
            );
            return;
          }
          if (input) input.value = text.trim();
          message("Link pasted. Choose Open link to continue.");
        })
        .catch(() => message("Clipboard access was unavailable. Paste your link into the field."));
    });
  }
}
