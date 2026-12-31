import { expect, test } from "@playwright/test";

const local = !!process.env.CITEVAULT_TEST_LIVE;

test("discard a delayed HR response after a switch to Employee", async ({
  page,
  isMobile,
}) => {
  await page.goto("./");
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
  const switcher = page.getByLabel("Demo persona");
  await switcher.selectOption("hr_security");
  try {
    expect(await delayed.promise).toContain("Juniper");
    await switcher.selectOption("employee");
    await expect(page.getByText("Insufficient evidence")).toBeVisible();
  } finally {
    release.resolve();
  }
  await complete.promise;
  await page.getByRole("button", { name: "Retrieval X-Ray" }).click();
  await expect(
    page.getByRole("dialog", { name: "Retrieval X-Ray" }),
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
  await page.goto("./");
  await expect(page.getByText("Amounts verified")).toBeVisible();
  await page.getByLabel("Demo persona").selectOption("hr_security");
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
    await expect(page.getByRole("link", { name: "Results" })).toBeInViewport({
      ratio: 1,
    });
    await expect(page.getByLabel("Demo persona")).toBeInViewport({ ratio: 1 });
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
    await page.goto("./");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    await page.route("**/api/v1/query/stream", async (route) => {
      const response = await route.fetch();
      const incomplete = (await response.text())
        .split("\n")
        .filter((l) => !l.includes('"type":"done"'))
        .join("\n");
      await route.fulfill({ response, body: incomplete });
    });
    await page.getByLabel("Remove v1 evidence").check();
    await expect(page.getByRole("article").getByRole("alert")).toBeVisible();
    await expect(page.getByLabel("Remove v1 evidence")).toBeChecked();
    await expect(page.getByLabel("Remove v1 evidence")).toBeFocused();
    await expect(page.getByText("Amounts verified")).toHaveCount(0);
    await expect(page.getByText("Partial evidence")).toHaveCount(0);
    await page.unroute("**/api/v1/query/stream");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("Partial evidence")).toBeVisible();
  });
}
