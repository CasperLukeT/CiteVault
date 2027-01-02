import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test(
  "check the edition on a day and follow the original receipt citation",
  { tag: "@compat" },
  async ({ page, isMobile }, info) => {
    if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("./#workspace");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    const quick = page.getByRole("dialog", { name: "Quick find" });
    await page.getByRole("button", { name: /^Quick find/ }).click();
    const search = quick.getByRole("combobox");
    await search.fill("HR104");
    const launch = quick.getByRole("button", { name: "Search by date" });
    await launch.click();
    const calendar = page.getByRole("dialog", { name: "Search by date" });
    const choice = calendar.getByLabel("Policy for this date");
    await expect(choice).toHaveValue("remote-work");
    await expect(choice).not.toContainText("Case Handling");
    await expect(choice).not.toContainText("Purchase Approvals");
    const day = calendar.getByLabel("Day to check");
    await day.fill("2023-12-31");
    await expect(calendar.getByRole("status")).toContainText(
      "No edition covers this day",
    );
    await expect(
      calendar.getByRole("button", { name: "Open edition" }),
    ).toBeDisabled();
    await day.fill("2099-12-31");
    await expect(calendar.getByRole("status")).toContainText("Future rules");
    await calendar.getByRole("button", { name: "Jan 1, 2026" }).click();
    await expect(calendar.getByRole("status")).toContainText(
      "Current since Jan 1, 2026",
    );
    await calendar.getByRole("button", { name: "Dec 31, 2025" }).click();
    await expect(calendar.getByRole("status")).toContainText(
      "Replaced by v2 on Jan 1, 2026",
    );
    const open = calendar.getByRole("button", { name: "Open v1" });
    await expect(open).toBeInViewport();
    expect(
      await calendar.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBe(0);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: info.outputPath("calendar.png") });
    const audit = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect
      .soft(
        audit.violations.map((v) => [
          v.id,
          v.nodes.slice(0, 2).map((n) => n.failureSummary),
        ]),
      )
      .toEqual([]);
    await page.keyboard.press("Escape");
    await expect(launch).toBeFocused();
    await expect(search).toHaveValue("HR104");
    await launch.click();
    await day.fill("2025-12-31");
    await open.click();
    await expect(quick).toHaveCount(0);
    await expect(calendar).toHaveCount(0);
    const viewer = page.getByRole("region", { name: "Source viewer" });
    await expect(viewer.getByRole("heading")).toContainText(
      "Remote Work Policy",
    );
    await expect(viewer.getByTestId("highlight")).toBeInViewport();
    await expect(
      viewer.getByRole("region", { name: "Cited passage" }),
    ).toContainText("USD 500");
    await page.screenshot({ path: info.outputPath("calendar-source.png") });
    const change = viewer.getByRole("button", {
      name: /In force Dec 31, 2025/,
    });
    await change.click();
    await expect(day).toHaveValue("2025-12-31");
    await page.keyboard.press("Escape");
    await expect(change).toBeFocused();
    await expect(viewer.getByTestId("highlight")).toBeInViewport();
    await change.click();
    await expect(day).toHaveValue("2025-12-31");
    await calendar.getByRole("button", { name: "Jan 1, 2026" }).click();
    await calendar.getByRole("button", { name: "Open v2" }).click();
    await expect(
      viewer.getByRole("button", { name: /In force Jan 1, 2026/ }),
    ).toBeFocused();
    await expect(
      viewer.getByRole("region", { name: "Cited passage" }),
    ).toContainText("USD 300");
    await viewer.getByLabel("Policy version").selectOption({ index: 1 });
    await expect(
      viewer.getByRole("button", { name: /Effective Jan 1, 2024/ }),
    ).toBeVisible();
    await expect(
      viewer.getByRole("region", { name: "Cited passage" }),
    ).toContainText("USD 500");
    if (isMobile) await page.keyboard.press("Escape");
    await expect(page.getByText("Amounts verified")).toBeVisible();
  },
);

if (process.env.CITEVAULT_TEST_LIVE) {
  test("confirm a date in the question, verify both days and clear the date", async ({
    page,
    isMobile,
  }, info) => {
    if (isMobile) await page.setViewportSize({ width: 360, height: 640 });
    await page.goto("./#workspace");
    const question = page.getByRole("textbox", { name: "Ask about a policy" });
    const answer = page.getByRole("region", { name: "Policy answer" });
    const scope = page.getByLabel("Search scope");
    const byDate = page.getByRole("button", { name: "Search by date" });
    const calendar = page.getByRole("dialog", { name: "Search by date" });
    const day = calendar.getByLabel("Day to check");
    const sentence = "What was my monthly remote-work allowance?";
    await question.fill(
      "What was my monthly remote-work allowance on December 31, 2025?",
    );
    await question.press("Enter");
    await expect(answer).toContainText("Search by date");
    await expect(answer).not.toContainText("USD");
    await expect(byDate).toBeInViewport();
    await byDate.click();
    await expect(day).toHaveValue("2025-12-31");
    await expect(calendar).toContainText(sentence);
    await calendar
      .getByLabel("Policy for this date")
      .selectOption("remote-work");
    await expect(
      calendar.getByRole("button", { name: "Use v1 for search" }),
    ).toBeInViewport({ ratio: 0.99 });
    await page.screenshot({ path: info.outputPath("move-date.png") });
    await calendar.getByRole("button", { name: "Use v1 for search" }).click();
    await expect(question).toHaveValue(sentence);
    await expect(question).toBeFocused();
    await expect(answer).not.toContainText("USD");
    await question.press("Enter");
    await expect(answer).toContainText("USD 500");
    await expect(page.locator("time[datetime='2025-12-31']")).toBeVisible();
    await expect(scope.locator("option:checked")).toHaveText(
      "Remote Work Policy · v1",
    );
    await expect(answer).toContainText("From Jan 1, 2024");
    if (!isMobile) await expect(page.getByTestId("highlight")).toBeInViewport();
    await page.screenshot({ path: info.outputPath("date-answer.png") });
    await byDate.click();
    await expect(day).toHaveValue("2025-12-31");
    await calendar.getByRole("button", { name: "Jan 1, 2026" }).click();
    await calendar.getByRole("button", { name: "Use v2 for search" }).click();
    await question.fill(sentence);
    await question.press("Enter");
    await expect(answer).toContainText("USD 300");
    await expect(answer).not.toContainText("USD 500");
    await expect(page.locator(".calendar-selected")).toContainText(
      "v2 on Jan 1, 2026",
    );
    await page.getByRole("button", { name: "Clear date" }).click();
    await expect(scope.locator("option:checked")).toHaveText(
      "Remote Work Policy · v2 (current)",
    );
    await expect(byDate).toHaveText("By date");
    // Changing only the new draft does not relabel the previous answer.
    await expect(page.locator(".calendar-selected")).toContainText(
      "v2 on Jan 1, 2026",
    );
  });
}
