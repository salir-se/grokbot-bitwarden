/// <reference lib="dom" />
import {
  type CleanupTicket,
  extractRegistrableDomain,
  isCanonicalUuid,
  normalizeHttpsOrigin,
} from "@salir/gbb-common/browser";

const day = 86_400_000;
const maxSites = 32;
const heartbeat = "gbb-cleanup-retry",
  deadline = "gbb-cleanup-deadline";
const refuse = (): never => {
  throw new Error("CLEANUP_UNAVAILABLE");
};
export interface CleanupEntry {
  website: string;
  expiresAt: number;
  token: string;
  state: "scheduled" | "pending" | "cleared";
}
interface Journal {
  read(): Promise<CleanupEntry[]>;
  write(rows: CleanupEntry[]): Promise<void>;
}
interface Tab {
  id?: number;
  url?: string;
  pendingUrl?: string;
  incognito?: boolean;
}
interface Browser {
  tabs: {
    query(details: object): Promise<Tab[]>;
    remove(ids: number[]): Promise<void>;
  };
  browsingData: {
    remove(
      scope: { origins: string[]; since: number },
      types: Record<string, boolean>,
    ): Promise<void>;
  };
}
interface Chrome extends Browser {
  runtime: {
    id: string;
    getURL(path: string): string;
    onStartup: { addListener(listener: () => void): void };
    onInstalled: { addListener(listener: () => void): void };
    onMessage: {
      addListener(
        listener: (
          message: unknown,
          sender: { id?: string; url?: string; tab?: unknown },
          reply: (value: unknown) => void,
        ) => true | undefined,
      ): void;
    };
  };
  alarms: {
    create(
      name: string,
      options: { periodInMinutes: number } | { when: number },
    ): Promise<void> | void;
    onAlarm: { addListener(listener: (alarm: { name: string }) => void): void };
  };
}
type Notify = (
  token: string,
  action: "register" | "poll" | "request" | "failed" | "cleared",
) => Promise<CleanupEntry["state"] | "unavailable">;

// A single writer in the MV3 worker. Wait for transaction commit before input or receipt.
function journal(): Journal {
  async function access(rows?: CleanupEntry[]): Promise<CleanupEntry[]> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("gbb-website-cleanup", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("journal");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(new Error("CLEANUP_UNAVAILABLE"));
    });
    try {
      return await new Promise<CleanupEntry[]>((resolve, reject) => {
        const tx = db.transaction("journal", rows ? "readwrite" : "readonly", {
          durability: "strict",
        });
        const store = tx.objectStore("journal");
        const read = rows ? undefined : store.get("sites");
        if (rows) store.put(rows, "sites");
        tx.oncomplete = () => resolve(read?.result ?? []);
        tx.onabort = () => reject(new Error("CLEANUP_UNAVAILABLE"));
      });
    } finally {
      db.close();
    }
  }
  return {
    read: () => access(),
    write: async (rows) => {
      await access(rows);
    },
  };
}

/** Only the local, validated fill record selects an origin. Server replies carry no selectors. */
export class WebsiteCleanup {
  #tail: Promise<unknown> = Promise.resolve();
  #active = 0;
  #withdrawal = 0;
  constructor(
    private browser: Browser,
    private serviceOrigin: string,
    private storage: Journal,
    private now: () => number,
    private notify: Notify,
    private schedule?: (time: number) => Promise<void> | void,
  ) {}
  busy() {
    return this.#active > 0;
  }
  #locked<T>(callback: (rows: CleanupEntry[]) => Promise<T>): Promise<T> {
    this.#active++;
    const next = this.#tail
      .then(async () => {
        const rows = await this.storage.read();
        if (!Array.isArray(rows) || rows.length > maxSites) refuse();
        for (const row of rows) {
          this.#domain(row);
          if (!["scheduled", "pending", "cleared"].includes(row.state)) refuse();
        }
        return callback(rows);
      })
      .finally(() => this.#active--);
    this.#tail = next.catch(() => {});
    return next;
  }
  #domain(ticket: CleanupTicket) {
    const checked = normalizeHttpsOrigin(ticket.website);
    if (
      !checked.ok ||
      checked.origin !== ticket.website ||
      checked.registrableDomain ===
        extractRegistrableDomain(new URL(this.serviceOrigin).hostname) ||
      !isCanonicalUuid(ticket.token) ||
      !Number.isSafeInteger(ticket.expiresAt) ||
      ticket.expiresAt <= 0
    )
      return refuse();
    return checked.registrableDomain;
  }
  async #arm(rows: CleanupEntry[]) {
    const next = Math.min(
      ...rows.filter((row) => row.state === "scheduled").map((row) => row.expiresAt),
    );
    if (Number.isFinite(next)) await this.schedule?.(next);
  }
  #blocked(rows: CleanupEntry[], domain: string) {
    return rows.some(
      (row) =>
        this.#domain(row) === domain && (row.state !== "scheduled" || row.expiresAt <= this.now()),
    );
  }
  guardUnmanaged<T>(website: string, effect: () => Promise<T>): Promise<T> {
    return this.#locked(async (rows) => {
      const site = normalizeHttpsOrigin(website);
      if (
        !site.ok ||
        site.origin !== website ||
        rows.some((row) => this.#domain(row) === site.registrableDomain)
      )
        return refuse();
      return effect();
    });
  }
  async guard<T>(
    ticket: CleanupTicket,
    effect: (expiresAt: number, active: () => boolean) => Promise<T>,
  ): Promise<T> {
    const domain = this.#domain(ticket);
    const { website, expiresAt, token } = ticket;
    if (expiresAt <= this.now() || expiresAt > this.now() + day) return refuse();
    const withdrawal = this.#withdrawal;
    const active = () => withdrawal === this.#withdrawal;
    return this.#locked(async (rows) => {
      if (this.#blocked(rows, domain)) return refuse();
      let current = rows.find((row) => row.website === website || row.token === token);
      // Only a live reservation may create a new destructive obligation.
      if (current && (current.website !== website || current.token !== token)) return refuse();
      // Reassert a durable registration if the first acknowledgement was lost.
      const status = await this.notify(token, current ? "register" : "poll");
      if (status !== "scheduled" || !active() || expiresAt <= this.now()) return refuse();
      const first = !current;
      if (!current) {
        if (rows.length >= maxSites) return refuse();
        current = { website, expiresAt, token, state: "scheduled" };
        rows.push(current);
      }
      if (
        current.website !== website ||
        current.token !== token ||
        current.state !== "scheduled" ||
        current.expiresAt <= this.now()
      )
        return refuse();
      current.expiresAt = Math.min(current.expiresAt, expiresAt);
      await this.storage.write(rows);
      await this.#arm(rows);
      if (first && (await this.notify(token, "register")) !== "scheduled") return refuse();
      if (!active() || current.expiresAt <= this.now()) return refuse();
      return effect(current.expiresAt, active);
    });
  }
  list() {
    return this.#locked(async (rows) =>
      rows.map((row) => ({
        website: row.website,
        expiresAt: row.expiresAt,
        state: row.state,
        domain: this.#domain(row),
      })),
    );
  }
  async request(website: string, expiresAt: number) {
    this.#withdrawal++;
    const token = await this.#locked(async (rows) => {
      const row = rows.find((row) => row.website === website && row.expiresAt === expiresAt);
      if (!row || row.state === "cleared") return refuse();
      row.state = "pending";
      await this.storage.write(rows);
      return row.token;
    });
    await this.notify(token, "request");
    await this.#cleanup(token);
  }
  async #tabs(website: string) {
    function matches(url?: string) {
      try {
        return !!url && new URL(url).origin === website;
      } catch {
        return false;
      }
    }
    return (await this.browser.tabs.query({})).filter(
      (tab) => !tab.incognito && (matches(tab.url) || matches(tab.pendingUrl)),
    );
  }
  async #remove(website: string) {
    const tabs = await this.#tabs(website);
    if (tabs.length) await this.browser.tabs.remove(tabs.map((tab) => tab.id ?? refuse()));
    if ((await this.#tabs(website)).length) return refuse();
    await this.browser.browsingData.remove(
      { origins: [website], since: 0 },
      {
        cookies: true,
        cache: true,
        localStorage: true,
        indexedDB: true,
        fileSystems: true,
        serviceWorkers: true,
        cacheStorage: true,
        webSQL: true,
      },
    );
    if ((await this.#tabs(website)).length) return refuse();
  }
  async #cleanup(token: string) {
    this.#withdrawal++;
    const status = await this.#locked(async (rows) => {
      const row = rows.find((item) => item.token === token);
      if (!row) return;
      if (row.state === "cleared") return "cleared";
      row.state = "pending";
      await this.storage.write(rows);
      try {
        await this.#remove(row.website);
      } catch {
        return "failed";
      }
      row.state = "cleared";
      await this.storage.write(rows);
      return "cleared";
    });
    if (!status) return;
    const receipt = await this.notify(token, status);
    if (status === "cleared") {
      await this.#locked(async (rows) => {
        // An offline acknowledgement must never trigger deletion again. Bound it to
        // the detached cleanup ticket's server retention window.
        const remaining = rows.filter(
          (row) =>
            row.token !== token ||
            row.state !== "cleared" ||
            (receipt !== "cleared" && this.now() < row.expiresAt + 2 * day),
        );
        if (remaining.length !== rows.length) await this.storage.write(remaining);
      });
    }
  }
  async sweep() {
    const snapshot = await this.#locked(async (rows) => rows);
    await Promise.all(
      snapshot.map(async (row) => {
        if (
          row.state !== "scheduled" ||
          row.expiresAt <= this.now() ||
          (await this.notify(row.token, "poll")) === "pending"
        )
          await this.#cleanup(row.token);
      }),
    );
    await this.#locked((rows) => this.#arm(rows));
  }
}

export function installHostedCleanup(
  chrome: Chrome,
  serviceOrigin: string,
  storage: Journal = journal(),
  post: (url: string, options: RequestInit) => Promise<Response> = fetch,
) {
  const notify: Notify = async (token, action) => {
    try {
      const response = await post(serviceOrigin + "/pair/receiver-cleanup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, action }),
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) return "unavailable";
      const { state } = await response.json();
      if (state === "pending" || state === "scheduled" || state === "cleared") return state;
    } catch {
      /* Local expiry runs even when disconnected. */
    }
    return "unavailable";
  };
  const manager = new WebsiteCleanup(chrome, serviceOrigin, storage, Date.now, notify, (when) =>
    chrome.alarms.create(deadline, { when }),
  );
  let running = false,
    again = false;
  async function run() {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        await manager.sweep();
      } while (again);
    } finally {
      running = false;
    }
  }
  function wake() {
    void run().catch(() => {});
  }
  chrome.runtime.onStartup.addListener(wake);
  chrome.runtime.onInstalled.addListener(wake);
  chrome.alarms.onAlarm.addListener(({ name }) => {
    if (name === heartbeat || name === deadline) wake();
  });
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (
      sender.id !== chrome.runtime.id ||
      sender.tab !== undefined ||
      sender.url !== chrome.runtime.getURL("popup.html") ||
      !message ||
      typeof message !== "object"
    )
      return;
    const input = message as Record<string, unknown>;
    if (input.channel !== "gbb-cleanup-v1") return;
    const keys = Object.keys(message).sort().join();
    let action: Promise<unknown>;
    if (input.kind === "list" && keys === "channel,kind") action = manager.list();
    else if (
      input.kind === "request" &&
      keys === "channel,expiresAt,kind,website" &&
      typeof input.website === "string" &&
      typeof input.expiresAt === "number"
    )
      action = manager.request(input.website, input.expiresAt).then(() => ({ ok: true }));
    else return;
    void action.then(reply, () => reply(null)).catch(() => {});
    return true;
  });
  const ready = Promise.resolve(chrome.alarms.create(heartbeat, { periodInMinutes: 1 })).then(
    () => true,
    () => false,
  );
  wake();
  return {
    wake,
    busy: () => manager.busy(),
    guardUnmanaged: manager.guardUnmanaged.bind(manager),
    async guard<T>(
      ticket: CleanupTicket,
      effect: (expiresAt: number, active: () => boolean) => Promise<T>,
    ) {
      if (!(await ready)) return refuse();
      return manager.guard(ticket, effect);
    },
  };
}
