import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: "./packages/common/src/repository/schema.ts",
  out: "./migrations",
});
