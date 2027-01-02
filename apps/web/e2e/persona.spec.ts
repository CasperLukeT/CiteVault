import { expect, test } from "@playwright/test";

const local = !!process.env.CITEVAULT_TEST_LIVE;

if (local) {
  test("opening a workspace creates one session and spends one search", async ({
    page,
  }) => {
    const calls: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST") {
        const path = new URL(request.url()).pathname;
        if (path.startsWith("/api/v1/")) calls.push(path);
      }
    });
    await page.goto("./#workspace");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    expect(calls).toEqual(["/api/v1/demo/session", "/api/v1/query/stream"]);
    await page.getByLabel("View as role").selectOption("manager");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    expect(calls).toEqual([
      "/api/v1/demo/session",
      "/api/v1/query/stream",
      "/api/v1/demo/session",
      "/api/v1/query/stream",
    ]);
  });
}

test(
  "keep the sealed-case question when switching demo views from its answer",
  { tag: "@compat" },
  async ({ page, isMobile }, info) => {
    await page.goto("./#workspace");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    if (isMobile) await page.getByRole("button", { name: "Open menu" }).click();
    await page.getByRole("button", { name: "Restricted case" }).click();
    const role = page.getByLabel("View as role");
    const question = page.getByRole("heading", {
      name: /escalation deadline for a sealed case/,
    });
    await expect(page.getByText("Insufficient evidence")).toBeVisible();
    await expect(role).toHaveValue("employee");
    await expect(question).toBeVisible();
    await expect(page.locator("body")).not.toContainText(
      /Juniper|Restricted Case Handling/,
    );
    const retry = page.getByRole("button", { name: "Try as HR & Security" });
    await expect(retry).toBeInViewport();
    await page.screenshot({ path: info.outputPath("employee-case.png") });
    await retry.click();
    await expect(role).toHaveValue("hr_security");
    await expect(question).toBeVisible();
    await expect(
      page.getByRole("region", { name: "Policy answer" }),
    ).toContainText("Juniper desk");
    if (!isMobile) await expect(page.getByTestId("highlight")).toBeInViewport();
    await page.screenshot({ path: info.outputPath("hr-case.png") });
    await page.getByRole("button", { name: "Try as Employee" }).click();
    await expect(role).toHaveValue("employee");
    await expect(question).toBeVisible();
    await expect(page.getByText("Insufficient evidence")).toBeVisible();
    await expect(page.locator("body")).not.toContainText(
      /Juniper|Restricted Case Handling/,
    );
    await expect(page.getByTestId("highlight")).toHaveCount(0);
  },
);

test("discard a delayed HR response after a switch to Employee", async ({
  page,
  isMobile,
}) => {
  await page.goto("./#workspace");
  await expect(page.getByText("Amounts verified")).toBeVisible();
  if (isMobile) await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("button", { name: "Restricted case" }).click();
  await expect(page.getByText("Insufficient evidence")).toBeVisible();

  const delayed = Promise.withResolvers<string>();
  const release = Promise.withResolvers<void>();
  const complete = Promise.withResolvers<void>();
  await page.route(
    local ? "**/api/v1/query/stream" : "**/demo/hr_security.json",
    async (route) => {
      if (
        local &&
        route.request().headers()["x-citevault-expected-persona"] !==
          "hr_security"
      ) {
        await route.continue();
        return;
      }
      const response = await route.fetch();
      delayed.resolve(await response.text());
      await release.promise;
      try {
        await route.fulfill({ response });
      } finally {
        complete.resolve();
      }
    },
  );
  const switcher = page.getByLabel("View as role");
  await switcher.selectOption("hr_security");
  try {
    expect(await delayed.promise).toContain("Juniper");
    await switcher.selectOption("employee");
    await expect(page.getByText("Insufficient evidence")).toBeVisible();
  } finally {
    release.resolve();
  }
  await complete.promise;
  await page.getByRole("button", { name: "How we searched" }).click();
  await expect(
    page.getByRole("dialog", { name: "How we searched" }),
  ).toContainText("Employee");
  await expect(page.locator("body")).not.toContainText(
    /Juniper|Restricted Case Handling/,
  );
  await page.keyboard.press("Escape");
  await expect(page.getByText("Insufficient evidence")).toBeVisible();
  await expect(page.locator("canvas")).toHaveCount(0);
});

test("read both persona and results links on the first screen", async ({
  page,
  isMobile,
}, testInfo) => {
  await page.goto("./#workspace");
  await expect(page.getByText("Amounts verified")).toBeVisible();
  await page.getByLabel("View as role").selectOption("hr_security");
  await expect(page.getByText("Amounts verified")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const width of isMobile ? [320, 360, 371, 390] : [1024, 1280, 1366]) {
    await page.setViewportSize({ width, height: 640 });
    const excess = await page
      .locator(".masthead")
      .first()
      .evaluate((h) => h.scrollWidth - h.clientWidth);
    expect.soft(excess, "masthead at " + width).toBeLessThanOrEqual(1);
    const gap = await page.locator(".mast-actions").evaluate((e) => {
      const brand = document.querySelector(".brand");
      return brand
        ? e.getBoundingClientRect().left - brand.getBoundingClientRect().right
        : 0;
    });
    expect
      .soft(gap, "gap before Results at " + width)
      .toBeGreaterThanOrEqual(5);
    await expect(page.getByRole("link", { name: "Report" })).toBeInViewport({
      ratio: 1,
    });
    await expect(page.getByLabel("View as role")).toBeInViewport({ ratio: 1 });
    if (width === 320 || width === 371 || width === 1366)
      await page.screenshot({
        path: testInfo.outputPath("role-" + width + ".png"),
      });
  }
});

if (local) {
  test("interrupted SSE never displays an unverified answer and can retry", async ({
    page,
  }) => {
    await page.goto("./#workspace");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    await page.route("**/api/v1/query/stream", async (route) => {
      const response = await route.fetch();
      const incomplete = (await response.text())
        .split("\n")
        .filter((l) => !l.includes('"type":"done"'))
        .join("\n");
      await route.fulfill({ response, body: incomplete });
    });
    await page.getByLabel("Hide the older policy (v1)").check();
    await expect(page.getByRole("article").getByRole("alert")).toBeVisible();
    await expect(page.getByLabel("Hide the older policy (v1)")).toBeChecked();
    await expect(page.getByLabel("Hide the older policy (v1)")).toBeFocused();
    await expect(page.getByText("Amounts verified")).toHaveCount(0);
    await expect(page.getByText("Partial evidence")).toHaveCount(0);
    await page.unroute("**/api/v1/query/stream");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("Partial evidence")).toBeVisible();
  });
}

if (local) {
  test("a daily limit offers local evidence without another provider request", async ({
    page,
  }) => {
    let attempts = 0;
    await page.route("**/api/v1/demo/capabilities", (route) =>
      route.fulfill({
        json: { live: true, upload: false, upload_embeddings: false },
      }),
    );
    await page.route(/\/api\/v1\/query\/stream\?live=true$/, async (route) => {
      attempts++;
      expect(route.request().headers()["x-citevault-external-processing"]).toBe(
        "allow",
      );
      await route.fulfill({
        status: 429,
        json: { detail: "Daily allowance exhausted." },
      });
    });
    await page.goto("./#workspace");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    await page
      .getByLabel("Ask about a policy")
      .fill("What is the current monthly remote-work allowance?");
    const consent = page.getByLabel(/Send this question/);
    await consent.check();
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(
      page.getByText("The daily limit for live searches has been reached."),
    ).toBeVisible();
    await expect(consent).not.toBeChecked();
    const localSearch = page.waitForRequest(/\/api\/v1\/query\/stream$/);
    await page.getByRole("button", { name: "Use local search" }).click();
    expect(
      (await localSearch).headers()["x-citevault-external-processing"],
    ).toBeUndefined();
    await expect(page.getByText("Amounts verified")).toBeVisible();
    await expect(page.locator(".figure")).toContainText("$300");
    await page.getByRole("button", { name: /How we searched/ }).click();
    await expect(page.locator(".trace-id code")).toHaveText(/^[0-9a-f-]{36}$/);
    expect(attempts).toBe(1);
  });
}
