import { defineConfig } from "@playwright/test";

const prefix = process.env.CITEVAULT_BASE_PATH ?? "";
const target = process.env.CITEVAULT_TEST_URL;
const url = target ?? "http://127.0.0.1:4173" + prefix + "/";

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
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    {
      name: "mobile",
      use: {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: target
    ? []
    : {
        command: "python ../../scripts/preview.py",
        url,
        reuseExistingServer: !process.env.CI,
        timeout: 30000,
      },
});
