import { parseUsernamePattern, type UsernamePattern } from "@salir/gbb-common";

export interface LearningSql {
  exec(query: string, ...values: (string | number)[]): Iterable<unknown>;
}

const DAY = 86_400_000;

/** Private SQLite table in the hosted pairing object. No site, actor, session, event or free-text columns. */
export class FieldLearningStore {
  #expiry: number | null | undefined;
  constructor(private readonly sql: LearningSql) {}

  #initialize() {
    if (this.#expiry !== undefined) return;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS username_patterns_v1 (
   family TEXT NOT NULL CHECK (family IN ('member','customer','employee','subscriber','client')),
   suffix TEXT NOT NULL CHECK (suffix IN ('id','number')),
   name_shape TEXT NOT NULL CHECK (name_shape IN ('absent','stem','id','number')),
   id_shape TEXT NOT NULL CHECK (id_shape IN ('absent','stem','id','number')),
   expires_at INTEGER NOT NULL,
   PRIMARY KEY (family,suffix,name_shape,id_shape)
 )`);
    const [row] = this.sql.exec(
      "SELECT MIN(expires_at) AS earliest FROM username_patterns_v1",
    ) as Iterable<{ earliest: number | null }>;
    this.#expiry = row!.earliest;
  }

  nextExpiry() {
    this.#initialize();
    return this.#expiry ?? null;
  }

  collect(raw: UsernamePattern, now: number) {
    const pattern = parseUsernamePattern(raw);
    this.prune(now);
    const expires = (Math.floor(now / DAY) + 30) * DAY;
    // Repeated reports never extend the original retention period or vote for a rule.
    this.sql.exec(
      "INSERT INTO username_patterns_v1 (family,suffix,name_shape,id_shape,expires_at) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING",
      pattern.family,
      pattern.suffix,
      pattern.name_shape,
      pattern.id_shape,
      expires,
    );
    this.#expiry = undefined;
  }

  prune(now: number) {
    const deadline = this.nextExpiry();
    if (deadline === null || deadline > now) return;
    this.sql.exec("DELETE FROM username_patterns_v1 WHERE expires_at <= ?", now);
    this.#expiry = undefined;
  }
}
