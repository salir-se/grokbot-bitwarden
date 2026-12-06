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
