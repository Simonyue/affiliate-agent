import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "apps/api/package.json"));

try {
  const Database = require("better-sqlite3");
  const db = new Database(":memory:");
  db.close();
  process.exit(0);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.log(`[affiliate-agent] better-sqlite3 is not built yet (${message}). Running prebuild-install.`);
}

const pkgJson = require.resolve("better-sqlite3/package.json");
const result = spawnSync("pnpm", ["exec", "prebuild-install"], {
  cwd: path.dirname(pkgJson),
  stdio: "inherit",
});
process.exit(result.status ?? 1);
