/** The trigger stores the original account index. Filtering never renumbers a selection. */
export function appendLoginChooser(row: HTMLElement, names: readonly string[], initial = "") {
  const document = row.ownerDocument;
  const picker = document.createElement("div");
  picker.className = "login-picker";
  const label = document.createElement("label");
  label.textContent = "Choose the login on this device";
  const trigger = document.createElement("button");
  trigger.type = "button";
  label.id = row.id + "-choice-label";
  trigger.id = label.htmlFor = row.id + "-choice";
  trigger.setAttribute("aria-labelledby", label.id + " " + trigger.id);
  trigger.value = initial;
  trigger.textContent = initial ? names[Number(initial)]! : "Choose a login…";
  trigger.ariaExpanded = "false";

  const dropdown = document.createElement("div");
  dropdown.className = "login-dropdown";
  dropdown.id = row.id + "-dropdown";
  dropdown.hidden = true;
  trigger.setAttribute("aria-controls", dropdown.id);
  const search = document.createElement("input");
  search.type = "search";
  search.autocomplete = "off";
  search.spellcheck = false;
  search.autocapitalize = "none";
  search.placeholder = search.ariaLabel = "Search by login name or username";
  search.role = "combobox";
  search.ariaExpanded = "true";
  search.ariaAutoComplete = "list";
  const count = document.createElement("div");
  count.role = "status";
  const list = document.createElement("div");
  list.id = row.id + "-logins";
  list.role = "listbox";
  list.ariaLabel = "Matching logins";
  search.setAttribute("aria-controls", list.id);
  dropdown.append(search, count, list);
  picker.append(label, trigger, dropdown);
  row.appendChild(picker);

  let visible: HTMLElement[] = [];
  let active = -1;
  function highlight(index: number) {
    visible[active]?.classList.remove("highlight");
    active = index;
    const option = visible[active];
    if (option) {
      option.classList.add("highlight");
      search.setAttribute("aria-activedescendant", option.id);
      option.scrollIntoView({ block: "nearest" });
    } else search.removeAttribute("aria-activedescendant");
  }

  function close() {
    dropdown.hidden = true;
    trigger.ariaExpanded = "false";
    search.value = "";
  }

  function choose(value: string) {
    trigger.value = value;
    trigger.textContent = value ? names[Number(value)]! : "Choose a login…";
    trigger.dispatchEvent(new Event("change"));
  }

  function filter() {
    const query = search.value.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = query ? new RegExp(`(${query})`, "iu") : null;
    highlight(-1);
    visible = [];
    names.forEach((name, index) => {
      const parts = match ? name.split(match) : [name];
      if (match && parts.length === 1) return;
      const option = document.createElement("div");
      option.role = "option";
      option.id = list.id + "-" + index;
      // The captured matches retain the original spelling, including in usernames.
      option.textContent = parts[0]!;
      for (let i = 1; i < parts.length; i += 2) {
        const mark = document.createElement("mark");
        mark.textContent = parts[i]!;
        option.append(mark, parts[i + 1]!);
      }
      option.ariaSelected = String(trigger.value === String(index));
      option.addEventListener("mousedown", (event) => event.preventDefault());
      option.addEventListener("click", () => {
        choose(String(index));
        close();
        trigger.focus();
      });
      visible.push(option);
    });
    if (trigger.value && !visible.some((option) => option.ariaSelected === "true")) choose("");
    list.replaceChildren(...visible);
    list.scrollTop = 0;
    count.textContent = visible.length
      ? `${visible.length} of ${names.length} logins`
      : "No matching logins";
  }

  function open() {
    dropdown.hidden = false;
    trigger.ariaExpanded = "true";
    filter();
    search.focus();
  }
  trigger.addEventListener("click", () => (dropdown.hidden ? open() : close()));
  search.addEventListener("input", filter);
  picker.addEventListener("focusout", (event) => {
    if (!picker.contains(event.relatedTarget as Node | null)) close();
  });
  picker.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape" && !dropdown.hidden) {
      event.preventDefault();
      close();
      trigger.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (dropdown.hidden) open();
      if (visible.length)
        highlight(
          event.key === "ArrowDown"
            ? Math.min(active + 1, visible.length - 1)
            : active < 0
              ? visible.length - 1
              : Math.max(active - 1, 0),
        );
    } else if (event.key === "Enter" && event.target === search) {
      event.preventDefault();
      visible[active]?.click();
    }
  });
  return trigger;
}
