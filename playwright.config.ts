import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const root = path.resolve(".");
const sqlitePath = path.join(root, "data/e2e.sqlite");
const checkpointPath = path.join(root, "data/e2e-checkpoints.sqlite");

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  retries: 0,
  use: {
    baseURL: "http://127.0.0.1:4731",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "pnpm --filter @affiliate/api exec tsx src/main.ts",
      url: "http://127.0.0.1:8787/api/health",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: {
        ...process.env,
        LLM_PROVIDER: "mock",
        PORT: "8787",
        SQLITE_PATH: sqlitePath,
        CHECKPOINT_PATH: checkpointPath,
        CHECKPOINT_URL: "",
        MOCK_STEP_DELAY_MS: "30",
      },
    },
    {
      command: "pnpm --filter @affiliate/web exec vite --host 127.0.0.1 --port 4731",
      url: "http://127.0.0.1:4731",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
