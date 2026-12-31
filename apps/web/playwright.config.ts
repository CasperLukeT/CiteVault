import { defineConfig } from "@playwright/test";

const prefix = process.env.CITEVAULT_BASE_PATH ?? "";
const target = process.env.CITEVAULT_TEST_URL;
const local = process.env.CITEVAULT_TEST_LIVE === "1";
const imports = process.env.CITEVAULT_TEST_IMPORTS === "1";
const compatibility = process.env.CITEVAULT_TEST_ENGINES === "1";
const phone = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
};
const url =
  target ??
  (local ? "http://127.0.0.1:3000/" : "http://127.0.0.1:4173" + prefix + "/");

if (imports || process.env.CITEVAULT_TEST_STACK) {
  const parsed = new URL(url);
  if (!local || !["127.0.0.1", "localhost"].includes(parsed.hostname))
    throw new Error(
      "Publication and container checks require an isolated local workspace.",
    );
}

export default defineConfig({
  testDir: "./e2e",
  timeout: 35000,
  expect: { timeout: 10000 },
  use: {
    baseURL: url,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    reducedMotion: "reduce",
  },
  projects: compatibility
    ? [
        {
          name: "firefox",
          use: {
            browserName: "firefox",
            viewport: { width: 1366, height: 768 },
          },
        },
        {
          name: "webkit",
          use: {
            browserName: "webkit",
            viewport: { width: 1280, height: 800 },
          },
        },
        { name: "webkit-phone", use: { browserName: "webkit", ...phone } },
      ]
    : [
        { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
        { name: "mobile", use: phone },
      ],
  webServer: target
    ? []
    : local
      ? [
          {
            command: imports
              ? "uv run --frozen --directory ../api python tests/browser_app.py"
              : "uv run --frozen --directory ../api uvicorn citevault.main:create_app --factory --host 127.0.0.1 --port 8000 --no-access-log",
            ...(imports
              ? { env: { CITEVAULT_DB_NAME: "citevault_test" } }
              : {}),
            gracefulShutdown: { signal: "SIGTERM", timeout: 10000 },
            url: "http://127.0.0.1:8000/api/v1/health",
            timeout: 60000,
          },
          {
            command: "pnpm run dev",
            url,
            timeout: 90000,
            env: {
              CITEVAULT_BASE_PATH: "",
              CITEVAULT_API_ORIGIN: "http://127.0.0.1:8000",
              CITEVAULT_REPLAY: "0",
            },
          },
        ]
      : {
          command: "python ../../scripts/preview.py",
          url,
          reuseExistingServer: !process.env.CI,
          timeout: 30000,
        },
});
