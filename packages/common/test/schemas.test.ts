import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";

import { ERROR_CODES, ID_PREFIXES, NEXT_ACTIONS } from "../src/index.ts";

const SCHEMAS_DIR = resolve(import.meta.dir, "../../../schemas");

describe("canonical tool contract JSON Schemas (schemas/)", () => {
  test("error-code.schema.json matches ERROR_CODES exactly", async () => {
    const schema = (await Bun.file(resolve(SCHEMAS_DIR, "error-code.schema.json")).json()) as {
      $id: string;
      enum: string[];
    };
    expect(schema.$id).toBe("grokbot:keychain/error-code");
    expect(schema.enum).toEqual([...ERROR_CODES]);
  });

  test("error.schema.json matches NEXT_ACTIONS exactly", async () => {
    const schema = (await Bun.file(resolve(SCHEMAS_DIR, "error.schema.json")).json()) as {
      $id: string;
      properties: { next_action: { enum: string[] } };
    };
    expect(schema.$id).toBe("grokbot:keychain/error");
    expect(schema.properties.next_action.enum).toEqual([...NEXT_ACTIONS]);
  });

  test("SearchBitwardenItems & RequestBitwardenLogins enforce prefixed ULID patterns", async () => {
    const search = (await Bun.file(
      resolve(SCHEMAS_DIR, "search-bitwarden-items.schema.json"),
    ).json()) as {
      $defs: {
        input: { properties: { connection_id: { pattern: string } } };
        output: {
          properties: {
            items: { items: { properties: { item_ref: { pattern: string } } } };
          };
        };
      };
    };
    expect(search.$defs.input.properties.connection_id.pattern).toStartWith(
      `^${ID_PREFIXES.connection}`,
    );
    expect(search.$defs.output.properties.items.items.properties.item_ref.pattern).toStartWith(
      `^${ID_PREFIXES.itemRef}`,
    );

    const request = (await Bun.file(
      resolve(SCHEMAS_DIR, "request-bitwarden-logins.schema.json"),
    ).json()) as {
      $defs: {
        output: {
          properties: {
            request_id: { pattern: string };
            grants: { items: { properties: { entry_id: { pattern: string } } } };
          };
        };
      };
    };
    expect(request.$defs.output.properties.request_id.pattern).toStartWith(
      `^${ID_PREFIXES.request}`,
    );
    expect(request.$defs.output.properties.grants.items.properties.entry_id.pattern).toStartWith(
      `^${ID_PREFIXES.grant}`,
    );
  });
});
