import { expect, test, type Locator } from "@playwright/test";
import { z } from "zod";
import { zSearchTrace } from "@/lib/generated/zod.gen";

// Both HR-104 files use a 560 × 720 point page. Compare the rendered box
// with the paper itself, independent of scrolling and browser pixel density.
async function expectPageBox(
  mark: Locator,
  expected: [number, number, number, number],
  rotated = false,
) {
  await expect(mark).toBeInViewport();
  const [left, top, right, bottom] = await mark.evaluate((node) => {
    const page = node.parentElement
      ?.querySelector("canvas")
      ?.getBoundingClientRect();
    if (!page?.height || !page.width) throw new Error("Missing rendered page");
    const rect = node.getBoundingClientRect();
    return [
      (rect.left - page.left) / page.width,
      (rect.top - page.top) / page.height,
      (rect.right - page.left) / page.width,
      (rect.bottom - page.top) / page.height,
    ] as const;
  });
  const points = rotated
    ? [top * 560, left * 720, bottom * 560, right * 720]
    : [left * 560, (1 - bottom) * 720, right * 560, (1 - top) * 720];
  for (const [i, coordinate] of points.entries())
    expect(coordinate).toBeCloseTo(expected[i] ?? Infinity, 0);
}

test(
  "follow a purchase across the change and trace its date and amount to the right PDF",
  { tag: "@compat" },
  async ({ page }, testInfo) => {
    const failures: string[] = [];
    page.on("pageerror", (e) => failures.push(e.message));
    await page.goto("./");
    const launch = page.getByRole("button", { name: "Try a purchase" });
    await expect(launch).toBeInViewport();
    await launch.focus();
    await page.keyboard.press("Enter");
    const check = page.getByRole("dialog", { name: "Remote-work allowance" });
    const output = check.getByRole("status");
    await expect(output).toContainText("v2 · $300 per month");
    await expect(output).toContainText("$120 over the cap");
    await expect(output).toContainText("$300 of $420");
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: testInfo.outputPath("purchase.png") });

    const viewer = page.getByRole("dialog", { name: "Purchase evidence" });
    const mark = viewer.getByTestId("highlight");
    const rule = check.getByRole("button", { name: "Why this date?" });
    const row = check.getByRole("button", { name: "Monthly cap" });
    for (const [cutoff, edition, amount, verdict] of [
      ["Dec 31, 2025", "v1", "500", "$80 left this month"],
      ["Jan 1, 2026", "v2", "300", "$120 over the cap"],
    ] as const) {
      const preset = check.getByRole("button", { name: cutoff });
      await preset.click();
      await expect(preset).toHaveAttribute("aria-pressed", "true");
      await expect(output).toContainText(verdict);
      await rule.click();
      await expect(mark).toBeInViewport();
      await expect(viewer.getByRole("heading")).toContainText(
        "Remote Work Policy " + edition,
      );
      await expect(
        viewer.getByLabel("Remote Work Policy, page 2"),
      ).toBeVisible();
      const quote = viewer.getByRole("region", { name: "Cited passage" });
      await expect(quote).toContainText(
        "Use the purchase date to identify the applicable limit.",
      );
      await expectPageBox(mark, [46, 449.72, 492.3, 476.72]);
      if (edition === "v1")
        await page.screenshot({
          path: testInfo.outputPath("purchase-rule.png"),
        });
      await page.keyboard.press("Escape");
      await expect(rule).toBeFocused();
      await row.click();
      await expect(viewer.getByRole("heading")).toContainText(
        "Remote Work Policy " + edition,
      );
      await expect(mark).toBeInViewport();
      await expect(quote).toContainText("USD " + amount);
      await expectPageBox(mark, [46, 368, 514, 400]);
      await viewer.getByRole("button", { name: "Zoom in" }).click();
      await expectPageBox(mark, [46, 368, 514, 400]);
      await viewer.getByRole("button", { name: "Rotate page" }).click();
      await expectPageBox(mark, [46, 368, 514, 400], true);
      await page.keyboard.press("Escape");
      await expect(row).toBeFocused();
      await expect(output).toContainText(verdict);
    }
    await page.keyboard.press("Escape");
    await expect(launch).toBeFocused();
    expect(failures).toEqual([]);
  },
);

test(
  "estimate the filing date from a second search without sending the purchase",
  { tag: "@compat" },
  async ({ page, isMobile }, info) => {
    if (isMobile) await page.setViewportSize({ width: 360, height: 640 });
    await page.goto("./");
    await page.getByRole("button", { name: "Try a purchase" }).click();
    const check = page.getByRole("dialog", { name: "Remote-work allowance" });
    const calls: string[] = [];
    page.on("request", (r) => {
      if (r.method() !== "GET") calls.push(r.postData() ?? "");
    });
    await check.getByLabel("Purchase price").fill("389.23");
    await check.getByRole("button", { name: "When should I file?" }).click();
    const viewer = page.getByRole("dialog", { name: "Purchase evidence" });
    for (const [preset, days, estimated, version] of [
      ["Dec 31, 2025", "30", "Jan 30, 2026", "v1"],
      ["Jan 1, 2026", "45", "Feb 15, 2026", "v2"],
    ] as const) {
      await check.getByRole("button", { name: preset }).click();
      const show = check.getByRole("button", {
        name: version + " · " + days + " calendar days",
      });
      await expect(show).toBeVisible();
      await expect(check.getByText(estimated)).toBeVisible();
      await expect(check.getByText(/next day as day one/)).toBeVisible();
      await show.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: info.outputPath("estimate-" + version + ".png"),
      });
      await show.click();
      await expect(viewer.getByRole("heading")).toContainText(
        "Remote Work Policy " + version,
      );
      await expect(
        viewer.getByRole("region", { name: "Cited passage" }),
      ).toContainText("within " + days + " calendar days of purchase.");
      await expect(viewer.getByTestId("highlight")).toBeInViewport();
      await page.screenshot({
        path: info.outputPath("filing-source-" + version + ".png"),
      });
      await page.keyboard.press("Escape");
      await expect(show).toBeFocused();
      await expect(check.getByLabel("Purchase price")).toHaveValue("389.23");
    }
    if (process.env.CITEVAULT_TEST_LIVE) {
      expect(calls).toHaveLength(1);
      expect(calls[0]).toContain("Compare the filing deadlines");
    } else expect(calls).toEqual([]);
    expect(calls.join("")).not.toMatch(/389\.23|2026-01-01|2025-12-31/);
    await check.getByLabel("Purchase price").fill("0");
    await expect(check.getByText("Estimated filing date")).toHaveCount(0);
  },
);

test("keep balances separate by month and remove the result when an input is invalid", async ({
  page,
}, testInfo) => {
  await page.goto("./");
  const launch = page.getByRole("button", { name: "Try a purchase" });
  await launch.click();
  const panel = page.getByRole("dialog", { name: "Remote-work allowance" });
  const price = panel.getByLabel("Purchase price");
  const used = panel.getByLabel("Already used");
  const date = panel.getByLabel("Purchase date", { exact: true });
  const output = panel.getByRole("status");
  const notice = panel.getByRole("alert");
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") requests.push(request.method());
  });
  await price.fill("100.01");
  await used.fill("200");
  await expect(output).toContainText("$0.01 over the cap");
  await date.fill("2025-12-29");
  await expect(used).toHaveValue("0");
  await expect(output).toContainText("$399.99 left this month");
  await used.fill("0,99");
  await date.fill("2025-12-31");
  await expect(output).toContainText("$399 left this month");
  await date.fill("2026-01-05");
  await expect(used).toHaveValue("200");
  await expect(output).toContainText("$0.01 over the cap");
  await panel.getByRole("button", { name: "Close purchase check" }).click();
  await expect(launch).toBeFocused();
  await launch.click();
  await expect(price).toHaveValue("100.01");
  await expect(used).toHaveValue("200");
  await price.fill("0.001");
  await expect(notice).toContainText("positive price");
  await expect(price).toHaveAttribute("aria-invalid", "true");
  await expect(output).toHaveCount(0);
  await price.fill("100");
  await expect(output).toContainText("$0 left this month");
  await used.fill("301");
  await expect(notice).toContainText("between $0 and $300");
  await expect(output).toHaveCount(0);
  await date.fill("2023-12-31");
  await expect(notice).toContainText("No earlier edition is available.");
  await expect(output).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("purchase-error.png") });
  await panel.getByRole("button", { name: "Reset example" }).click();
  await expect(output).toContainText("$120 over the cap");
  expect(requests).toEqual([]);
  await page.keyboard.press("Escape");
  await page.getByLabel("Remove v1 evidence").check();
  await expect(page.getByText("Partial evidence")).toBeVisible();
  await expect(launch).toHaveCount(0);
});

if (!process.env.CITEVAULT_TEST_LIVE) {
  test("distinguish an inconsistent model draft from a calculation without a date rule", async ({
    page,
  }) => {
    let includeDraft = true;
    await page.route("**/demo/employee.json", async (route) => {
      const response = await route.fetch();
      const bundle = z
        .looseObject({
          scenarios: z.looseObject({
            compare: z.looseObject({
              trace: zSearchTrace,
              review: z.unknown(),
            }),
          }),
        })
        .parse(await response.json());
      const comparison = bundle.scenarios.compare;
      const branch = comparison.trace.ranking[0];
      const rule = branch?.passages.find((p) =>
        p.source.content.startsWith("Use the purchase date"),
      );
      if (!rule || rule.selected !== "sibling")
        throw new Error("Missing neighboring text");
      rule.selected = null;
      if (!includeDraft) comparison.review = null;
      await route.fulfill({ response, json: bundle });
    });
    await page.goto("./");
    await expect(
      page.getByText("The recorded answers failed their evidence checks."),
    ).toBeVisible();
    includeDraft = false;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("Amounts verified")).toBeVisible();
    await expect(page.getByText("40%", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Try a purchase" }),
    ).toHaveCount(0);
  });
}
