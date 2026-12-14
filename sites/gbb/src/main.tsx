const preview = document.querySelector<HTMLAnchorElement>(".demo-player");
preview?.addEventListener("click", (event) => {
  if (location.pathname !== "/" && location.pathname !== "/index.html") return;
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();

  const player = document.createElement("iframe");
  player.className = "demo-player";
  player.title = "Did I pay that invoice? Grok Bot Bitwarden sign-in demo";
  player.allow = "autoplay; fullscreen; picture-in-picture";
  player.referrerPolicy = "origin";
  player.src = `https://www.youtube-nocookie.com/embed/${preview.dataset.video}?autoplay=1&playsinline=1`;
  preview.replaceWith(player);
  player.focus({ preventScroll: true });
});

for (const button of document.querySelectorAll<HTMLButtonElement>(".copy button")) {
  const preview = button.closest(".copy")!.querySelector<HTMLPreElement>("pre")!;
  const label = button.querySelector<HTMLElement>("[data-copy-label]")!;
  const mark = button.querySelector<HTMLElement>("[aria-hidden]")!;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(preview.textContent ?? "");
      label.textContent = "Copied";
      mark.textContent = "✓";
    } catch {
      label.textContent = "Copy failed. Select the text to copy.";
      mark.textContent = "";
      preview.focus();
    }
  });
}
