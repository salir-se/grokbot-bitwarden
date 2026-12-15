const demos = document.querySelector<HTMLElement>('[data-slot="carousel"]');
if (demos && (location.pathname === "/" || location.pathname === "/index.html")) {
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry?.isIntersecting) return;
    observer.disconnect();
    // Keep the native scroller and ordinary links usable if the extra module is unavailable.
    void import(new URL("/carousel.js", location.origin).href)
      .then(({ mountCarousel }) => mountCarousel(demos))
      .catch(() => {});
  });
  observer.observe(demos);
}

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
