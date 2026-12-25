import type { CleanupState, CleanupTicket } from "@salir/gbb-common";

import type { LearningSql } from "./field-learning.ts";

const DAY = 86_400_000;
type Scope = { connection: string; revision: number };
type Site = Scope &
  CleanupTicket & {
    id: string;
    epoch: string;
    claimBy: number;
    state: "scheduled" | "pending" | "failed" | "cleared";
  };
export type BrowserAction =
  | { action: "routine.connect"; id: string; url: string; key: string }
  | { action: "routine.remove"; id: string }
  | { action: "enable" | "all" | "emergency" | "refresh" }
  | { action: "clear"; id: string }
  | { action: "manage"; website: string };

/**
 * Synchronous SQLite writes in the pairing Durable Object fence delivery before any
 * network await. A ticket authorizes polling and acknowledging just one deletion.
 * It carries no authority to enroll, request input, select a site or extend expiry.
 */
export class BrowserSessions {
  constructor(
    private sql: LearningSql,
    private now: () => number,
  ) {
    sql.exec(`CREATE TABLE IF NOT EXISTS browser_cleanup_policy_v1(
 connection TEXT PRIMARY KEY,revision INTEGER NOT NULL)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS browser_cleanup_v1(
 token TEXT PRIMARY KEY,id TEXT UNIQUE NOT NULL,connection TEXT NOT NULL,revision INTEGER NOT NULL,
 website TEXT NOT NULL,epoch TEXT NOT NULL,expiresAt INTEGER NOT NULL,state TEXT NOT NULL,
 claimBy INTEGER NOT NULL, retireAt INTEGER)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS browser_cleanup_requests_v1(
      connection TEXT NOT NULL,requestKey TEXT NOT NULL,revision INTEGER NOT NULL,
      website TEXT NOT NULL,siteId TEXT NOT NULL,PRIMARY KEY(connection, requestKey))`);
    sql.exec(
      "CREATE INDEX IF NOT EXISTS browser_cleanup_scope_v1 ON browser_cleanup_v1(connection,revision,website)",
    );
  }
  #rows(query: string, ...values: (string | number)[]) {
    return Array.from(this.sql.exec(query, ...values)) as Site[];
  }
  #site(scope: Scope, website: string, includeReservation = false) {
    return this.#rows(
      `SELECT * FROM browser_cleanup_v1 WHERE connection=? AND revision=? AND website=? AND (claimBy=0 OR claimBy>?) ORDER BY rowid DESC LIMIT 1`,
      scope.connection,
      scope.revision,
      website,
      includeReservation ? this.now() : Number.MAX_SAFE_INTEGER,
    )[0];
  }
  #state(site: Site) {
    return site.state === "scheduled" && this.now() >= site.expiresAt ? "pending" : site.state;
  }
  enabled(scope: Scope) {
    return (
      this.#rows(
        "SELECT 1 FROM browser_cleanup_policy_v1 WHERE connection=? AND revision=?",
        scope.connection,
        scope.revision,
      ).length === 1
    );
  }
  enable(scope: Scope) {
    this.sql.exec(
      "INSERT OR REPLACE INTO browser_cleanup_policy_v1 VALUES (?,?)",
      scope.connection,
      scope.revision,
    );
  }
  view(scope: Scope) {
    const sites = this.#rows(
      `SELECT * FROM browser_cleanup_v1 WHERE rowid IN
 (SELECT MAX(rowid) FROM browser_cleanup_v1 WHERE connection=? AND revision=? AND claimBy=0 GROUP BY website) ORDER BY state='cleared',rowid DESC LIMIT 20`,
      scope.connection,
      scope.revision,
    );
    return {
      enabled: this.enabled(scope),
      sites: sites.map((site) => ({
        website: site.website,
        expiresAt: site.expiresAt,
        id: site.id,
        state: this.#state(site),
      })),
    };
  }
  access(scope: Scope, website: string) {
    const site = this.#site(scope, website);
    if (!site) return "allowed";
    const state = this.#state(site);
    return state === "scheduled" ? "allowed" : state === "cleared" ? "manual" : "blocked";
  }
  issue(
    scope: Scope,
    website: string,
    epoch: string,
    claimBy = 0,
    maxExpiry = Infinity,
  ): CleanupTicket | undefined {
    if (!this.enabled(scope)) return;
    const prev = this.#site(scope, website, true);
    if (prev && prev.state !== "cleared") {
      if (this.#state(prev) !== "scheduled" || prev.epoch !== epoch)
        throw Error("CLEANUP_REQUIRED");
      return { website, token: prev.token, expiresAt: prev.expiresAt };
    }
    if (
      this.#rows(
        "SELECT 1 FROM browser_cleanup_v1 WHERE connection=? AND revision=? AND state!='cleared' AND (claimBy=0 OR claimBy>?) LIMIT 1 OFFSET 19",
        scope.connection,
        scope.revision,
        this.now(),
      ).length
    )
      throw Error("CLEANUP_CAPACITY");
    const ticket = {
      website,
      token: crypto.randomUUID(),
      expiresAt: Math.min(this.now() + DAY, maxExpiry),
    };
    this.sql.exec(
      `INSERT INTO browser_cleanup_v1(token,id,connection,revision,website,epoch,expiresAt,state,claimBy)
 VALUES(?,?,?,?,?,?,?,'scheduled',?)`,
      ticket.token,
      crypto.randomUUID(),
      scope.connection,
      scope.revision,
      website,
      epoch,
      ticket.expiresAt,
      claimBy,
    );
    return ticket;
  }
  request(scope: Scope, id?: string) {
    if (id && !this.view(scope).sites.some((site) => site.id === id && site.state !== "cleared"))
      return false;
    this.sql.exec(
      `UPDATE browser_cleanup_v1 SET state='pending' WHERE connection=? AND revision=? AND state!='cleared'${id ? " AND id=?" : ""}`,
      scope.connection,
      scope.revision,
      ...(id ? [id] : []),
    );
    return true;
  }
  agent(scope: Scope, website: string, key: string): CleanupState {
    // A replay, even across a new account revision, must never select a later login.
    const [prior] = this.sql.exec(
      "SELECT * FROM browser_cleanup_requests_v1 WHERE connection=? AND requestKey=?",
      scope.connection,
      key,
    ) as Iterable<{ revision: number; website: string; siteId: string }>;
    if (prior && (prior.revision !== scope.revision || prior.website !== website))
      return "unavailable";
    if (prior?.siteId === "") return "not_managed";
    const site = prior
      ? this.#rows("SELECT * FROM browser_cleanup_v1 WHERE id=?", prior.siteId)[0]
      : this.#site(scope, website);
    if (!prior) {
      if (
        this.#rows(
          "SELECT 1 FROM browser_cleanup_requests_v1 WHERE connection=? LIMIT 1 OFFSET 255",
          scope.connection,
        ).length
      )
        return "unavailable";
      const id = site && site.state !== "cleared" ? site.id : "";
      this.sql.exec(
        "INSERT INTO browser_cleanup_requests_v1 VALUES (?,?,?,?,?)",
        scope.connection,
        key,
        scope.revision,
        website,
        id,
      );
      if (!id) return "not_managed";
    }
    if (!site) return "unavailable";
    if (site.state === "cleared") return "cleared";
    if (site.state === "failed") return "cleanup_failed";
    this.sql.exec("UPDATE browser_cleanup_v1 SET state='pending' WHERE id=?", site.id);
    return "pending";
  }
  receiver(token: string, action: "register" | "poll" | "request" | "failed" | "cleared") {
    const site = this.#rows("SELECT * FROM browser_cleanup_v1 WHERE token=?", token)[0];
    if (!site || (site.state === "cleared" && action !== "cleared" && action !== "poll"))
      return null;
    if (site.claimBy && this.now() >= site.claimBy) return null;
    const registered = action === "register" && site.claimBy !== 0;
    if (registered) this.sql.exec("UPDATE browser_cleanup_v1 SET claimBy=0 WHERE token=?", token);
    const state =
      action === "poll" || action === "register"
        ? this.#state(site)
        : action === "request"
          ? "pending"
          : action;
    if (state !== site.state)
      this.sql.exec("UPDATE browser_cleanup_v1 SET state=? WHERE token=?", state, token);
    return {
      connection: site.connection,
      revision: site.revision,
      website: site.website,
      changed: registered || site.state !== state,
      state: state === "failed" ? "pending" : state,
    };
  }
  detach(scope: Scope) {
    this.sql.exec(
      "DELETE FROM browser_cleanup_policy_v1 WHERE connection=? AND revision=?",
      scope.connection,
      scope.revision,
    );
    // Keep already issued tickets reachable after disconnect. Local expiry is independent of the server.
    this.sql.exec(
      "UPDATE browser_cleanup_v1 SET retireAt=expiresAt+? WHERE connection=? AND revision=?",
      2 * DAY,
      scope.connection,
      scope.revision,
    );
  }
  detachConnection(connection: string) {
    this.sql.exec("DELETE FROM browser_cleanup_policy_v1 WHERE connection=?", connection);
    this.sql.exec("DELETE FROM browser_cleanup_requests_v1 WHERE connection=?", connection);
    this.sql.exec(
      "UPDATE browser_cleanup_v1 SET retireAt=expiresAt+? WHERE connection=? AND retireAt IS NULL",
      2 * DAY,
      connection,
    );
  }
  prune() {
    this.sql.exec(
      "DELETE FROM browser_cleanup_v1 WHERE retireAt<=? OR (claimBy>0 AND claimBy<=?)",
      this.now(),
      this.now(),
    );
  }
  nextExpiry() {
    const [first] = this.sql.exec(
      "SELECT MIN(CASE WHEN claimBy>0 THEN claimBy ELSE retireAt END) AS deadline FROM browser_cleanup_v1",
    ) as Iterable<{ deadline: number | null }>;
    return first?.deadline ?? null;
  }
}
