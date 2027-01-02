import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { expectPageBox } from "./page-box";

test(
  "keep the selected receipt, policy edition, PDF row and purchase calculation together",
  { tag: "@compat" },
  async ({ page, isMobile }, info) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("./#receipt");
    const report = page.getByRole("link", { name: "Full report" });
    const button = (name: string | RegExp) =>
      page.getByRole("button", { name });
    const proof = button("Check the original policy");
    await expect(proof).toBeVisible();
    await expect(report).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: info.outputPath("receipt.png") });
    for (const [date, version, cap, amount, stamp] of [
      ["Jan 1, 2026", "2", "300", "120", "OVER LIMIT"],
      ["Dec 31, 2025", "1", "500", "80", "WITHIN LIMIT"],
    ] as const) {
      const day = button(date);
      await day.click();
      await expect(day).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByRole("status")).toContainText(
        "$" + amount + ".00",
      );
      await expect(page.getByRole("status")).toContainText(stamp);
      await proof.click();
      const slip = page.getByRole("dialog", { name: "Remote Work Policy" });
      await expect(slip).toContainText("Version " + version);
      await expect(slip).toContainText("USD " + cap);
      const pdf = button(/Open PDF/);
      await pdf.click();
      const viewer = page.getByRole("dialog", { name: "Receipt evidence" });
      await expect(viewer.getByRole("heading")).toContainText(
        "Remote Work Policy v" + version,
      );
      await expect(
        viewer.getByRole("region", { name: "Cited passage" }),
      ).toContainText("USD " + cap);
      await expect(viewer.getByTestId("highlight")).toBeInViewport();
      await expectPageBox(viewer.getByTestId("highlight"), [46, 368, 514, 400]);
      await page.keyboard.press("Escape");
      await expect(pdf).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(proof).toBeFocused();
    }
    await report.click();
    await expect(page.getByText("Questions with all the facts")).toBeVisible();
    await button("Search methods").click();
    await button("Back to receipt").click();
    await expect(report).toHaveAttribute("href", "#results/methods");
    await expect(button("Dec 31, 2025")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(report).toBeFocused();
    await proof.click();
    await page.getByRole("link", { name: "Compare both policies" }).click();
    await expect(page).toHaveURL(/#workspace$/);
    await expect(page.getByText("Amounts verified")).toBeInViewport();
    if (!isMobile)
      await expect(
        page.getByRole("region", { name: "Cited passage" }),
      ).toContainText("USD 500");
    await button("Try a purchase").click();
    await expect(page.getByText("$80 left this month")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("link", { name: "CiteVault receipt" }).click();
    await expect(button("Dec 31, 2025")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.getByRole("link", { name: "Explore questions" }).click();
    await expect(page.getByText("Amounts verified")).toBeInViewport();
    if (isMobile) await button("Open menu").click();
    await button("Hotel limit").click();
    const home = page.getByRole("link", { name: "CiteVault receipt" });
    await home.click();
    await page.getByRole("link", { name: "Explore questions" }).click();
    await expect(page.locator(".answer-tab")).toContainText("Hotel limit");
    await home.click();
    await proof.click();
    await page.getByRole("link", { name: "Compare both policies" }).click();
    await expect(page.locator(".answer-tab")).toContainText("Allowance change");
    await expect(page.getByText("Amounts verified")).toBeInViewport();
    expect(errors).toEqual([]);
  },
);

test("show both date choices and the result on a short screen and keep each tab on its own file", async ({
  page,
  isMobile,
}) => {
  await page.goto("./#receipt");
  await expect(page.locator(".stamp")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const sizes = isMobile
    ? ([
        [320, 568],
        [360, 640],
        [390, 844],
      ] as const)
    : ([
        [1024, 768],
        [1280, 720],
        [1366, 768],
      ] as const);
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await expect(
      page.getByRole("link", { name: "Full report" }),
    ).toBeInViewport({ ratio: 1 });
    await expect(
      page.getByRole("group", { name: "Purchase date" }),
    ).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".difference")).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  const audit = async () => {
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect
      .soft(
        results.violations.map((v) => [
          v.id,
          v.nodes.map((n) => [n.target, n.failureSummary]),
        ]),
      )
      .toEqual([]);
  };
  await audit();
  await page.getByRole("button", { name: "Check the original policy" }).click();
  await audit();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Explore questions" }).click();
  await expect(page.getByText("Amounts verified")).toBeVisible();
  if (!isMobile)
    await page.getByRole("separator", { name: "Resize answer" }).press("Home");
  for (const label of [
    "Restricted case",
    "Hotel limit",
    "Filing deadlines",
    "Allowance change",
  ]) {
    if (isMobile) await page.getByRole("button", { name: "Open menu" }).click();
    await page.getByRole("button", { name: label, exact: true }).click();
    await expect(page.locator(".answer-tab")).toContainText(label);
    const coords = await page.evaluate(() => {
      const tab = document
        .querySelector(".answer-tab")
        ?.getBoundingClientRect();
      const sheet = document
        .querySelector(".answer-panel")
        ?.getBoundingClientRect();
      if (!tab || !sheet) throw new Error("Missing file tab or answer sheet");
      return { start: tab.left - sheet.left, end: sheet.right - tab.right };
    });
    expect(coords.start).toBeGreaterThanOrEqual(0);
    expect(coords.end).toBeGreaterThanOrEqual(10);
  }
});
