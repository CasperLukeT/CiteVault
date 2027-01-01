import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "@playwright/test";

test(
  "trace the missing neighbors, switch access and revisit the selected index",
  { tag: "@compat" },
  async ({ page }) => {
    await page.goto("./#results/scale");
    const report = page.getByRole("dialog", { name: "Evaluation results" });
    const study = report.getByRole("region", {
      name: "Vector search and access filters",
    });
    const probe = study.getByRole("region", { name: "One search" });
    const choices = study.getByRole("group", {
      name: "Compare search methods",
    });
    const tab = report.getByRole("button", { name: "Access filters" });
    await expect(tab).toHaveAttribute("aria-pressed", "true");
    await expect(
      study.getByText("134 of 13,400 rows visible"),
    ).toBeInViewport();
    await expect(
      choices.getByRole("button", { name: /^Strict · 40/ }),
    ).toContainText("68.3%");
    await expect(probe.locator(".is-missed")).toHaveCount(6);
    await probe.getByText("Inspect the SQL plan").click();
    await expect(probe.locator("dd")).toHaveText([
      "2,700",
      "2,675",
      "25",
      "25",
    ]);
    await choices.getByRole("button", { name: /^One pass/ }).click();
    await expect(probe.getByRole("heading")).toHaveText(
      "0 of 25 closest rows kept",
    );
    await expect(probe.getByText(/an empty list/)).toBeVisible();
    await choices.getByRole("button", { name: /^Re-sort 100/ }).click();
    await expect(probe.locator(".is-kept")).toHaveCount(25);
    await expect(probe.locator("dd")).toHaveText([
      "9,932",
      "9,832",
      "100",
      "25",
    ]);
    await study.getByRole("button", { name: /Manager 10%/ }).click();
    await expect(study.getByText("2,945 / 3,000")).toBeVisible();
    await expect(page).toHaveURL(
      /#results\/scale\/manager\/relaxed_160_pool_100$/,
    );
    await report.getByRole("button", { name: "New questions" }).click();
    await expect(report.getByLabel("Choose a topic")).toBeVisible();
    await tab.click();
    await expect(
      choices.getByRole("button", { name: /^Re-sort 100/ }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      study.getByRole("button", { name: /Manager 10%/ }),
    ).toHaveAttribute("aria-pressed", "true");
    await study.getByRole("button", { name: /HR & Security 100%/ }).click();
    await expect(
      study.getByText("13,400 of 13,400 rows visible"),
    ).toBeVisible();
    await study.getByText("How to read this test").click();
    await expect(study.getByText(/Run 96a2eb5db531/)).toBeVisible();
    expect(await report.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(
      0,
    );
    await report.getByRole("button", { name: "Back to workspace" }).click();
    const link = page.getByRole("link", { name: "Results", exact: true });
    await expect(link).toHaveAttribute(
      "href",
      "#results/scale/hr_security/relaxed_160_pool_100",
    );
    await link.click();
    await expect(
      study.getByRole("button", { name: /HR & Security 100%/ }),
    ).toHaveAttribute("aria-pressed", "true");
  },
);

test("hold the linked section in view while loading and after retry", async ({
  page,
}) => {
  let finish: () => void = () => {};
  const waiting = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route("**/scale.json", async (route) => {
    await waiting;
    await route.fulfill({ json: { rows: [] } });
  });
  const report = page.getByRole("dialog", { name: "Evaluation results" });
  await page.goto("./#results/scale/manager/strict_160");
  const tab = report.getByRole("button", { name: "Access filters" });
  const top = () =>
    report
      .getByRole("navigation", { name: "Report sections" })
      .evaluate((el) => el.getBoundingClientRect().top);
  await expect(tab).toBeInViewport();
  await expect(report.getByText(/Opening access filters/)).toBeInViewport();
  await expect.poll(top).toBeLessThan(110);
  finish();
  await expect(report.getByRole("alert")).toBeInViewport();
  await page.unroute("**/scale.json");
  await report.getByRole("button", { name: "Try again" }).click();
  await expect(
    report.getByText("1,340 of 13,400 rows visible"),
  ).toBeInViewport();
  await expect.poll(top).toBeLessThan(110);
  await expect(
    report.getByRole("button", { name: /^Strict · 160/ }),
  ).toHaveAttribute("aria-pressed", "true");
  const audit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    audit.violations.map((v) => [
      v.id,
      v.nodes.slice(0, 3).map((n) => [n.target, n.failureSummary]),
    ]),
  ).toEqual([]);
});
