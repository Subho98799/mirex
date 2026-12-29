import { defineConfig, devices } from "@playwright/test";

const BASE_URL = process.env.E2E_BASE_URL || "http://localhost:3100";
const WEB_PORT = process.env.E2E_WEB_PORT || "3100";
const MANAGED_EXTERNALLY = process.env.E2E_MANAGED_SERVERS === "1";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 150_000,
  expect: { timeout: 15_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
    acceptDownloads: true,
  },
  projects: [
    {
      name: "desktop-chrome",
      use: {
        ...devices["Desktop Chrome"],
        channel: "chrome",
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: "mobile-chrome",
      use: {
        ...devices["Pixel 5"],
        channel: "chrome",
        viewport: { width: 390, height: 844 },
      },
    },
  ],
  webServer: MANAGED_EXTERNALLY
    ? undefined
    : [
        {
          command: process.platform === "win32" ? ".venv\\Scripts\\python.exe -m uvicorn app.main:app --app-dir apps/api --host 127.0.0.1 --port 8000" : ".venv/bin/python -m uvicorn app.main:app --app-dir apps/api --host 127.0.0.1 --port 8000",
          url: "http://127.0.0.1:8000/api/health",
          reuseExistingServer: true,
          timeout: 120_000,
          env: { ...(process.env as Record<string, string>), WEB_ORIGIN: `http://localhost:${WEB_PORT}` },
        },
        {
          command:
            process.platform === "win32"
              ? `cmd /c npm run start --prefix apps/web -- -p ${WEB_PORT}`
              : `npm run start --prefix apps/web -- -p ${WEB_PORT}`,
          url: `http://127.0.0.1:${WEB_PORT}/login`,
          reuseExistingServer: true,
          timeout: 120_000,
          env: { ...(process.env as Record<string, string>), NEXT_PUBLIC_API_URL: "http://localhost:8000" },
        },
      ],
});
