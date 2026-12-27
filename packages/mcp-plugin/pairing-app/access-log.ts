/** Tab-local observations only; never give this journal authority over a vault or a fill. */
export const MAX_ACCESS_LOG_EVENTS = 1000;
const MAX_STORED_BYTES = 800_000;
const ROLES = ["username", "password", "totp"] as const;
const STATES = {
  observation: ["started", "history_unavailable", "outcome_unconfirmed"],
  connection: ["opened", "unlocked", "awaiting_confirmation", "active", "suspended", "revoked"],
  transport: ["online", "offline"],
  allowance: ["ask_every_time", "allow_all_timed", "allow_all_until_disconnect"],
  request: ["pending", "approved", "auto_approved", "denied", "expired"],
  fill: [
    "pending",
    "ready",
    "preparing",
    "releasing",
    "delivering",
    "filled",
    "refused",
    "input_unknown",
    "denied",
    "expired",
    "unavailable",
    "needs_fields",
    "needs_account",
    "conflict",
  ],
  disconnect: ["requested", "observed"],
} as const;
type Event = keyof typeof STATES;
type Role = (typeof ROLES)[number];
interface Entry {
  sequence: number;
  observed_at: string;
  event: Event;
  state: string;
  request_ref: number | null;
  origin: string | null;
  fields_requested: Role[];
  fields_filled: Role[];
  approval: "manual" | "allowance" | null;
  expires_at: string | null;
}
interface RecordEntry {
  source: string;
  entry: Entry;
}
const object = (value: unknown): Record<string, any> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, any>)
    : null;
const timestamp = (value: unknown): string | null =>
  typeof value === "number" &&
  Number.isSafeInteger(value) &&
  value >= 0 &&
  value <= 8_640_000_000_000_000
    ? new Date(value).toISOString()
    : null;
function origin(value: unknown): string | null {
  try {
    if (typeof value !== "string" || value.length > 4096) return null;
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.length <= 253 && !url.username && !url.password
      ? url.origin
      : null;
  } catch {
    return null;
  }
}
const fieldRoles = (value: unknown): Role[] =>
  Array.isArray(value) ? ROLES.filter((role) => value.includes(role)) : [];
const sourceValid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^(page|connection|transport|allowance|disconnect|[0-9]{1,16}:r\.[A-Za-z0-9_-]{22}:(request|fill|observation))$/.test(
    value,
  );
function validEntry(value: unknown): value is Entry {
  const entry = object(value);
  if (
    !entry ||
    Object.keys(entry).sort().join() !==
      "approval,event,expires_at,fields_filled,fields_requested,observed_at,origin,request_ref,sequence,state"
  )
    return false;
  const validDate = (date: unknown) =>
    typeof date === "string" && date.length <= 27 && timestamp(Date.parse(date)) === date;
  const validRoles = (roles: unknown) =>
    Array.isArray(roles) &&
    roles.length <= 3 &&
    JSON.stringify(fieldRoles(roles)) === JSON.stringify(roles);
  return (
    Number.isSafeInteger(entry.sequence) &&
    entry.sequence > 0 &&
    validDate(entry.observed_at) &&
    Object.hasOwn(STATES, entry.event) &&
    (STATES[entry.event as Event] as readonly string[]).includes(entry.state) &&
    (entry.request_ref === null ||
      (Number.isSafeInteger(entry.request_ref) && entry.request_ref > 0)) &&
    (entry.origin === null || origin(entry.origin) === entry.origin) &&
    validRoles(entry.fields_requested) &&
    validRoles(entry.fields_filled) &&
    [null, "manual", "allowance"].includes(entry.approval) &&
    (entry.expires_at === null || validDate(entry.expires_at))
  );
}

function resultText(entry: Entry): string | undefined {
  if (entry.state === "filled") {
    const fields = entry.fields_filled
      .map((role) => (role === "totp" ? "verification code" : role))
      .join(", ");
    return fields ? fields[0]!.toUpperCase() + fields.slice(1) + " filled" : "Fill reported";
  }
  switch (entry.state) {
    case "approved":
      return "Approved";
    case "auto_approved":
      return "Automatically approved";
    case "expired":
      return "Request expired";
    case "denied":
      return "Denied";
    case "refused":
      return "Fill refused";
    case "unavailable":
      return "Fill unavailable";
    case "conflict":
      return "Request changed";
    case "input_unknown":
    case "outcome_unconfirmed":
      return "Input unconfirmed";
  }
}

export function createAccessLog(
  storage: Storage | undefined,
  room: string,
  now = Date.now,
  changed = () => {},
) {
  const storageKey = `gbb-access-log:${room}`;
  let records: RecordEntry[] = [],
    sequence = 0,
    dropped = 0,
    persistent = !!storage;
  let historyUnavailable = false;
  try {
    const raw = storage?.getItem(storageKey);
    if (raw) {
      if (raw.length > MAX_STORED_BYTES) throw new Error("INVALID_LOG");
      const saved = object(JSON.parse(raw));
      if (
        !saved ||
        Object.keys(saved).sort().join() !== "dropped,records,sequence,version" ||
        saved.version !== 1 ||
        !Number.isSafeInteger(saved.sequence) ||
        saved.sequence < 0 ||
        !Number.isSafeInteger(saved.dropped) ||
        saved.dropped < 0 ||
        !Array.isArray(saved.records) ||
        saved.records.length > MAX_ACCESS_LOG_EVENTS
      )
        throw new Error("INVALID_LOG");
      let previous = 0;
      for (const rawRecord of saved.records) {
        const record = object(rawRecord);
        if (
          !record ||
          Object.keys(record).sort().join() !== "entry,source" ||
          !sourceValid(record.source) ||
          !validEntry(record.entry) ||
          record.entry.sequence <= previous ||
          record.entry.sequence > saved.sequence
        )
          throw new Error("INVALID_LOG");
        previous = record.entry.sequence;
      }
      records = saved.records;
      sequence = saved.sequence;
      dropped = saved.dropped;
    }
  } catch {
    historyUnavailable = true;
  }

  function save() {
    try {
      if (!storage) throw new Error("STORAGE_UNAVAILABLE");
      storage.setItem(storageKey, JSON.stringify({ version: 1, sequence, dropped, records }));
      persistent = true;
    } catch {
      persistent = false;
    }
    changed();
  }
  function last(source: string): Entry | undefined {
    return records.findLast((record) => record.source === source)?.entry;
  }
  function append(
    source: string,
    event: Event,
    state: string,
    data: Partial<Entry> = {},
    deduplicate = true,
  ) {
    const entry: Entry = {
      sequence: sequence + 1,
      observed_at: timestamp(now())!,
      event,
      state,
      request_ref: null,
      origin: null,
      fields_requested: [],
      fields_filled: [],
      approval: null,
      expires_at: null,
      ...data,
    };
    if (!sourceValid(source) || !validEntry(entry)) return;
    const previous = last(source);
    if (
      deduplicate &&
      previous &&
      JSON.stringify({ ...previous, sequence: 0, observed_at: "" }) ===
        JSON.stringify({ ...entry, sequence: 0, observed_at: "" })
    )
      return;
    sequence++;
    records.push({ source, entry });
    if (records.length > MAX_ACCESS_LOG_EVENTS) {
      records.shift();
      dropped++;
    }
    save();
  }
  function requestSource(revision: unknown, id: unknown): string | null {
    return Number.isSafeInteger(revision) &&
      Number(revision) >= 0 &&
      typeof id === "string" &&
      /^r\.[A-Za-z0-9_-]{22}$/.test(id)
      ? `${revision}:${id}`
      : null;
  }
  function details(base: string): Partial<Entry> {
    const previous =
      last(base + ":fill") ??
      records.findLast((record) => record.source.startsWith(base + ":"))?.entry;
    return previous
      ? {
          request_ref: previous.request_ref,
          origin: previous.origin,
          fields_requested: previous.fields_requested,
          approval: previous.approval,
        }
      : { request_ref: sequence + 1 };
  }
  function unconfirmed() {
    const seen = new Set<string>();
    for (const record of [...records].reverse()) {
      if (!record.source.endsWith(":fill") || seen.has(record.source)) continue;
      seen.add(record.source);
      if (["preparing", "releasing", "delivering"].includes(record.entry.state)) {
        const base = record.source.slice(0, -5);
        append(base + ":observation", "observation", "outcome_unconfirmed", details(base));
      }
    }
  }
  unconfirmed();
  if (historyUnavailable) append("page", "observation", "history_unavailable");
  append("page", "observation", "started", {}, false);

  return {
    recent() {
      const byRequest = new Map<number, Entry>();
      for (const { entry } of records) {
        const id = entry.request_ref;
        if (!id) continue;
        // A decision update cannot supersede the browser's evidence of input.
        if (entry.event === "request" && byRequest.get(id)?.event === "fill") continue;
        byRequest.delete(id);
        byRequest.set(id, entry);
      }
      return [...byRequest.values()].reverse().flatMap((entry) => {
        const summary = resultText(entry);
        return summary ? [{ origin: entry.origin, observedAt: entry.observed_at, summary }] : [];
      });
    },
    get persistent() {
      return persistent;
    },
    state(raw: unknown) {
      const value = object(raw);
      if (!value) return;
      const revision = value.accountRevision ?? 0;
      if (value.state === "suspended" || value.state === "revoked") unconfirmed();
      append("connection", "connection", value.state);
      const allowance = object(object(value.policy)?.allowance);
      if ((STATES.allowance as readonly unknown[]).includes(value.mode))
        append("allowance", "allowance", value.mode, {
          expires_at: value.mode === "allow_all_timed" ? timestamp(allowance?.expiresAtMs) : null,
        });
      if (!Array.isArray(value.requests)) return;
      for (const rawRequest of value.requests.slice(0, 100)) {
        const request = object(rawRequest),
          base = requestSource(revision, request?.id);
        const site = origin(request?.website);
        if (!request || !base || !site) continue;
        append(base + ":request", "request", request.state, {
          ...details(base),
          origin: site,
          approval:
            request.state === "auto_approved"
              ? "allowance"
              : request.state === "approved"
                ? "manual"
                : null,
        });
      }
    },
    hosted(raw: unknown) {
      const frame = object(raw);
      if (frame?.kind !== "context") return;
      for (const rawRequest of Array.isArray(frame.requests) ? frame.requests.slice(0, 20) : []) {
        const request = object(rawRequest),
          base = requestSource(frame.accountRevision, request?.request_id);
        const site = origin(request?.website);
        if (
          !request ||
          !base ||
          !site ||
          !Number.isInteger(request.fields) ||
          request.fields < 1 ||
          request.fields > 7
        )
          continue;
        append(base + ":fill", "fill", request.state, {
          ...details(base),
          origin: site,
          fields_requested: ROLES.filter((_, index) => request.fields & (1 << index)),
          fields_filled: fieldRoles(request.fields_filled),
          approval: Number.isSafeInteger(request.allowance_revision)
            ? "allowance"
            : ["ready", "preparing", "releasing", "delivering"].includes(request.state)
              ? "manual"
              : null,
        });
      }
      for (const rawReceipt of Array.isArray(frame.receipts) ? frame.receipts.slice(0, 20) : []) {
        const receipt = object(rawReceipt),
          base = requestSource(frame.accountRevision, receipt?.request_id);
        if (!receipt || !base) continue;
        append(base + ":fill", "fill", receipt.state, {
          ...details(base),
          fields_filled: fieldRoles(receipt.fields_filled),
        });
      }
    },
    command(raw: unknown) {
      const command = object(raw);
      if (command?.type === "account.disconnect") {
        unconfirmed();
        append("disconnect", "disconnect", "requested", {}, false);
      }
    },
    accountReset() {
      unconfirmed();
      append("disconnect", "disconnect", "observed", {}, false);
    },
    transport(online: boolean) {
      if (!online) unconfirmed();
      append("transport", "transport", online ? "online" : "offline");
    },
    jsonl() {
      const header = {
        type: "access_log",
        version: 1,
        scope: "this_tab",
        exported_at: timestamp(now()),
        continuity: "observations_only_gaps_possible",
        dropped_events: dropped,
        refresh_retention: persistent ? "session_storage" : "unavailable",
        evidence:
          "Approvals do not prove input. Filled means reported field input, not submission or sign-in. Disconnect cannot recall prior input or website sessions.",
      };
      return (
        [header, ...records.map((record) => record.entry)]
          .map((entry) => JSON.stringify(entry))
          .join("\n") + "\n"
      );
    },
  };
}

export function wireAccessLog(browser: Window, storage: Storage | undefined, room: string) {
  const status = browser.document.getElementById("access-log-status");
  const recent = browser.document.querySelector?.("#recent-list");
  const history = browser.document.querySelector?.("#history-list");
  let log: ReturnType<typeof createAccessLog>;
  const refresh = () => {
    if (recent && history && log) {
      const all = history.closest("dialog")?.open;
      const items = log.recent();
      const rows = (all ? items : items.slice(0, 3)).map((item) => {
        const row = browser.document.createElement("li");
        const website = browser.document.createElement("strong");
        website.textContent = item.origin?.replace(/^https:\/\//, "") ?? "Website unavailable";
        const result = browser.document.createElement("span");
        result.textContent = item.summary;
        const time = browser.document.createElement("time");
        time.dateTime = item.observedAt;
        time.textContent = new Date(item.observedAt).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        });
        row.append(website, result, time);
        return row;
      });
      if (all) history.replaceChildren(...rows);
      else recent.replaceChildren(...rows);
    }
    if (status && log)
      status.textContent = log.persistent
        ? "History survives refresh and Disconnect in this tab. Download it before closing the tab."
        : "Browser storage is unavailable. Download now: this history will be lost on refresh or tab close.";
  };
  log = createAccessLog(storage, room, Date.now, refresh);
  history?.closest("dialog")?.addEventListener("toggle", refresh);
  refresh();
  const button = browser.document.getElementById("download-access-log") as HTMLButtonElement | null;
  button?.addEventListener("click", () => {
    let url: string | null = null;
    let link: HTMLAnchorElement | null = null;
    try {
      url = URL.createObjectURL(
        new Blob([log.jsonl()], { type: "application/x-ndjson;charset=utf-8" }),
      );
      link = browser.document.createElement("a");
      link.href = url;
      link.download = `gbb-access-log-${new Date().toISOString().replaceAll(":", "-")}.jsonl`;
      browser.document.body.appendChild(link);
      link.click();
      refresh();
    } catch {
      if (status)
        status.textContent =
          "Download could not start. Try again in this tab; your retained history has not been cleared.";
    } finally {
      link?.remove();
      if (url) browser.setTimeout(() => URL.revokeObjectURL(url!), 1000);
    }
  });
  if (button) button.disabled = false;
  return log;
}
