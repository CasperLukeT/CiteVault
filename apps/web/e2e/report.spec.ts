import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

async function accessible(page: Page) {
  const report = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect
    .soft(
      report.violations.map((v) => [
        v.id,
        v.nodes.slice(0, 3).map((n) => [n.target, n.failureSummary]),
      ]),
    )
    .toEqual([]);
}

test(
  "open results, inspect a missed policy and return to the same citation",
  { tag: "@compat" },
  async ({ page, isMobile }, testInfo) => {
    await page.goto("./#workspace");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    await page.getByLabel("Hide the older policy (v1)").check();
    await expect(page.getByText("Partial evidence")).toBeVisible();
    await page.getByRole("link", { name: "Report" }).click();
    const report = page.getByRole("dialog", { name: "Evaluation results" });
    await expect(
      report.getByText("Questions with all the facts"),
    ).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: testInfo.outputPath("results.png") });
    await accessible(page);
    await report.getByRole("button", { name: "Stolen laptop" }).click();
    await expect(
      report.getByRole("heading", { name: /Someone took my work laptop/ }),
    ).toBeVisible();
    await expect(
      report
        .getByRole("region", { name: "Left method" })
        .getByText("Incomplete", { exact: true }),
    ).toBeVisible();
    await expect(
      report
        .getByRole("region", { name: "Right method" })
        .getByText("Complete", { exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("laptop.png") });
    if (!process.env.CITEVAULT_TEST_LIVE) {
      await report
        .getByRole("button", {
          name: /Device Security v1.*Lost or stolen equipment/,
        })
        .click();
      await expect(page.getByTestId("highlight").last()).toBeVisible();
      await expect(
        page
          .getByRole("dialog", { name: "Benchmark source" })
          .getByText(/Security Hotline/),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(
        page.getByRole("dialog", { name: "Benchmark source" }),
      ).toHaveCount(0);
      await expect(
        report.getByRole("button", {
          name: /Device Security v1.*Lost or stolen equipment/,
        }),
      ).toBeFocused();
    }
    await report.getByRole("button", { name: "Phone ticket" }).click();
    await expect(
      report
        .getByRole("region", { name: "Left method" })
        .getByText("Complete", { exact: true }),
    ).toBeVisible();
    await expect(
      report
        .getByRole("region", { name: "Right method" })
        .getByText("Incomplete", { exact: true }),
    ).toBeVisible();
    const full = report.getByRole("checkbox", {
      name: "Include full sections",
    });
    await full.check();
    await expect(
      report
        .getByRole("region", { name: "Right method" })
        .getByText("Complete", { exact: true }),
    ).toBeVisible();
    await report.getByLabel("Find a case").fill("phone");
    await report.getByRole("button", { name: "Search methods" }).click();
    await report.getByRole("button", { name: "Examples" }).click();
    await expect(full).toBeChecked();
    await expect(report.getByLabel("Find a case")).toHaveValue("phone");
    await report.getByRole("button", { name: "Back to workspace" }).click();
    await expect(report).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Report" })).toBeFocused();
    await expect(page.getByText("Partial evidence")).toBeVisible();
    if (!isMobile) await expect(page.getByTestId("highlight")).toBeVisible();
    await page.getByRole("link", { name: "Report" }).click();
    await expect(full).toBeChecked();
    await expect(report.getByLabel("Find a case")).toHaveValue("phone");
    await expect(page).toHaveURL(/#results\/phone-ticket$/);
  },
);

test("compare method scores and reranking cost from a direct link", async ({
  page,
}, testInfo) => {
  await page.goto("./#results/jury-duty");
  const report = page.getByRole("dialog", { name: "Evaluation results" });
  await expect(
    report.getByRole("heading", { name: /How much paid time/ }),
  ).toBeVisible();
  await expect(report.getByText("Required passages found · 1/2")).toHaveCount(
    2,
  );
  await report.getByRole("button", { name: "Search methods" }).click();
  await expect(
    report.getByRole("row", { name: /^Keyword 29\/30/ }),
  ).toBeInViewport({ ratio: 1 });
  await report
    .getByRole("checkbox", { name: "Include full sections" })
    .uncheck();
  await expect(
    report.getByRole("row", { name: /^Keyword 20\/30/ }),
  ).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("methods.png") });
  await report.getByRole("button", { name: "Search speed" }).click();
  await expect(report.getByRole("row", { name: /All matches/ })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("timing.png") });
  await page.keyboard.press("Escape");
  await expect(report).toHaveCount(0);
  await expect(page.getByText("Amounts verified")).toBeVisible();
});

test("follow new report links in the same tab and revisit a filtered case", async ({
  page,
}) => {
  const report = page.getByRole("dialog", { name: "Evaluation results" });
  const tab = (name: string) =>
    report.getByRole("button", { name, exact: true });
  await page.goto("./#results/answers");
  await expect(tab("Answer quality")).toHaveAttribute("aria-pressed", "true");
  await tab("Back to workspace").click();
  await expect(report).toHaveCount(0);
  await page.goto("./#results/phone-ticket");
  await expect(tab("Examples")).toHaveAttribute("aria-pressed", "true");
  await expect(
    report.getByRole("heading", { name: /timer start for a help request/ }),
  ).toBeVisible();
  const search = report.getByLabel("Find a case");
  await search.fill("phone");
  await tab("Search methods").click();
  await expect(page).toHaveURL(/#results\/methods$/);
  await tab("Back to workspace").click();
  const results = page.getByRole("link", { name: "Report", exact: true });
  await expect(results).toHaveAttribute("href", "#results/methods");
  await results.click();
  await tab("Search speed").click();
  await expect(page).toHaveURL(/#results\/budget$/);
  await page.goBack();
  await expect(report).toHaveCount(0);
  await expect(results).toHaveAttribute("href", "#results/budget");
  await page.goForward();
  await expect(tab("Search speed")).toHaveAttribute("aria-pressed", "true");
  await tab("Examples").click();
  await expect(search).toHaveValue("phone");
  await expect(page).toHaveURL(/#results\/phone-ticket$/);
  await page.goto("./#results/jury-duty");
  await expect(search).toHaveValue("");
  await expect(
    report.getByRole("heading", { name: /How much paid time/ }),
  ).toBeVisible();
  await page.goto("./#results/answers");
  await expect(
    report.getByRole("region", { name: "Answer comparison" }),
  ).toBeVisible();
  await expect(tab("Answer quality")).toBeInViewport();
});

test("read a linked case on arrival and copy only the public case URL", async ({
  page,
  isMobile,
}, info) => {
  // Avoid touching the host clipboard. Exercise both success and the manual fallback.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value: string) => {
          if (document.documentElement.dataset.lastCopy)
            throw new DOMException("Clipboard unavailable", "NotAllowedError");
          document.documentElement.dataset.lastCopy = value;
        },
      },
    });
  });
  if (isMobile) await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("./?sample=discard#results/jury-duty");
  const report = page.getByRole("dialog", { name: "Evaluation results" });
  const jump = report.getByRole("button", { name: "Jump to the answer" });
  const link = report.getByRole("button", { name: "Copy case link" });
  const heading = report.getByRole("heading", { name: /How much paid time/ });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(jump).toBeInViewport({ ratio: 1 });
  await link.click();
  const base = "https://casperluket.github.io/CiteVault/#results/";
  await expect(page.locator("html")).toHaveAttribute(
    "data-last-copy",
    base + "jury-duty",
  );
  await expect(
    report.getByRole("button", { name: "Link copied" }),
  ).toBeVisible();
  await jump.click();
  await expect(
    report.getByRole("region", { name: "Recorded outcome" }),
  ).toBeFocused();
  if (isMobile) {
    await report.getByRole("button", { name: "Back to case list" }).click();
    const row = report.getByRole("button", { name: /How much paid time/ });
    await expect(row).toBeFocused();
    await expect(row).toBeInViewport();
  }
  await report
    .getByRole("button", { name: "Stolen laptop", exact: true })
    .click();
  await expect(jump).toBeInViewport({ ratio: 1 });
  await expect(
    report.getByRole("heading", { name: /Someone took my work laptop/ }),
  ).toBeFocused();
  await page.screenshot({ path: info.outputPath("case-arrival.png") });
  await link.click();
  const manual = report.getByLabel("Copy public link");
  await expect(manual).toBeFocused();
  await expect(manual).toHaveValue(base + "lost-laptop");
  await accessible(page);
});

test(
  "walk from the summary to a missing line, the answer and the full scores",
  { tag: "@compat" },
  async ({ page }) => {
    await page.goto("./#results");
    const report = page.getByRole("dialog", { name: "Evaluation results" });
    const button = (name: string) =>
      report.getByRole("button", { name, exact: true });
    const lead = report.locator(".study-lead");
    await expect(lead.locator(".numeric")).toHaveText(["20/30", "29/30"]);
    await expect(button("See the missing sentence")).toBeInViewport({
      ratio: 1,
    });
    await button("See the missing sentence").click();
    await expect(page).toHaveURL(/#results\/jury-duty$/);
    const clue = report.locator(".case-clue");
    await expect(clue).toContainText("The listed allowance is per event.");
    await expect(clue).toBeInViewport();
    await expect(report.getByText("Required passages found · 1/2")).toHaveCount(
      2,
    );
    await report
      .getByRole("checkbox", { name: "Include full sections" })
      .check();
    await expect(clue).toContainText("Now included");
    await expect(report.getByText("Required passages found · 2/2")).toHaveCount(
      2,
    );
    await button("Summary").click();
    await expect(lead).toBeInViewport();
    await button("Check the answers").click();
    await expect(
      report.getByRole("heading", {
        name: "Did the answers include every fact?",
      }),
    ).toBeInViewport();
    await expect(lead).toHaveCount(0);
    await button("Search methods").click();
    const metrics = report.getByRole("columnheader", { name: "Recall@5" });
    await expect(metrics).toHaveCount(0);
    await button("Show ranking scores and text length").click();
    await expect(metrics).toHaveCount(1);
    await report.getByText("How we compared the searches").click();
    await expect(report.getByText(/Paired bootstrap intervals/)).toBeVisible();
    await button("Examples").click();
    await expect(
      report.getByRole("checkbox", { name: "Include full sections" }),
    ).toBeChecked();
    await expect(page).toHaveURL(/#results\/jury-duty$/);
  },
);
