import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./drizzle",
  schemaFilter: ["crp", "audit", "demo", "erp", "raw", "staging"],
  strict: true,
});
