const tools = document.querySelector<HTMLElement>("#filters")!;
const search = tools.querySelector("input")!;
const filters = Array.from(tools.querySelectorAll<HTMLButtonElement>("[data-filter]"));
const entries = Array.from(document.querySelectorAll<HTMLDetailsElement>("[data-site]"));
const counter = document.querySelector<HTMLElement>("#result-count")!;
const empty = document.querySelector<HTMLElement>("#no-results")!;
let selected = "all";

function filter() {
  const query = search.value.trim().toLowerCase();
  let total = 0;
  for (const row of entries) {
    row.hidden =
      !(selected === "all" || row.dataset.state === selected) ||
      !(row.dataset.site + " " + (row.dataset.badge ?? "")).toLowerCase().includes(query);
    if (row.hidden) row.open = false;
    else total++;
  }
  for (const button of filters)
    button.setAttribute("aria-pressed", String(button.dataset.filter === selected));
  empty.hidden = total !== 0;
  document.querySelector<HTMLElement>("#directory")!.hidden = !total;
  counter.textContent = total + " of " + entries.length + " sites";
  document.querySelector<HTMLElement>("#empty-message")!.textContent =
    selected === "verified" && !query ? "No verified sign-ins yet" : "No matching sites";
}

for (const button of filters)
  button.addEventListener("click", () => {
    selected = button.dataset.filter!;
    filter();
  });
search.addEventListener("input", filter);
document.querySelector("#clear-filters")!.addEventListener("click", () => {
  selected = "all";
  search.value = "";
  filter();
  search.focus();
});
tools.hidden = false;
filter();
