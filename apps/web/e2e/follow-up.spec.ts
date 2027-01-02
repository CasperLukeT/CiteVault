import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const live = Boolean(process.env.CITEVAULT_TEST_LIVE);

test(
  "change one word, switch reader and verify the misleading citation",
  { tag: "@compat" },
  async ({ page }) => {
    await page.goto("./#results/transfer/laptop-lock");
    const report = page.getByRole("dialog", { name: "Evaluation results" });
    const yes = report.getByRole("region", { name: "Supported question" });
    const no = report.getByRole("region", { name: "Refusal check" });
    await expect(
      report.getByRole("button", { name: "New questions" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(yes.locator("mark")).toHaveText("laptop");
    await expect(no.locator("mark")).toHaveText("phone");
    await expect(yes).toContainText("5 minutes");
    await expect(no).toContainText("Correct refusal");
    await expect(no.locator(".study-ref")).toHaveCount(0);
    await report
      .getByRole("button", { name: "Local checks", exact: true })
      .click();
    await expect(page).toHaveURL(/#results\/transfer\/laptop-lock\/local$/);
    await expect(no).toContainText("Unsupported answer");
    await expect(no).toContainText("Company laptops lock automatically");
    const proof = no.getByRole(live ? "link" : "button", {
      name: /Open reference 1/,
    });
    if (live) {
      await expect(proof).toHaveAttribute("href", /device-security-v1.pdf$/);
    } else {
      await proof.click();
      const modal = page.getByRole("dialog", { name: "Benchmark source" });
      await expect(modal.getByTestId("highlight")).toBeInViewport();
      await expect(
        modal.getByRole("region", { name: "Cited passage" }),
      ).toContainText("5 minutes");
      await page.keyboard.press("Escape");
      await expect(proof).toBeFocused();
    }
    await report.getByRole("button", { name: "Change the role" }).click();
    await expect(yes).toHaveCount(1);
    await expect(yes).toContainText("Manager");
    await expect(no).toContainText("Employee");
    await expect(no).toContainText("Correct refusal");
    await expect(yes).toContainText("Answer missed");
    await report.getByRole("button", { name: "With Gemini" }).click();
    await expect(yes).toContainText("Team lead");
    await expect(no).not.toContainText("Team lead");
    await report.getByText("Required evidence (1)").click();
    const ranks = report.getByLabel("Section positions");
    await expect(ranks.locator("dd")).toHaveText(["1", "1", "1", "2"]);
    await expect(report.locator(".follow-neighbor")).toContainText(
      "Two quotes",
    );
    await expect(report.locator(".follow-section > .proof")).toContainText(
      "Single quote",
    );
    await report.getByRole("button", { name: "A missed answer" }).click();
    await expect(no).toHaveCount(0);
    await expect(yes).toContainText("No model call.");
    await expect(yes).toContainText("0.01008");
    await report.getByText("Required evidence (2)").click();
    await expect(report.locator(".follow-sources .proof")).toHaveCount(2);
    await expect(report.locator(".follow-sources")).toContainText(
      "11 am to 3 pm",
    );
    await report.getByRole("button", { name: "Search methods" }).click();
    await report.getByRole("button", { name: "New questions" }).click();
    await expect(report.getByLabel("Choose a topic")).toHaveValue(
      "office-overlap",
    );
    await expect(page).toHaveURL(/#results\/transfer\/office-overlap$/);
    await page.keyboard.press("Escape");
    await expect(report).toBeHidden();
  },
);

test(
  "weigh the offline update against the original decisions",
  { tag: "@compat" },
  async ({ page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("./#results/transfer/laptop-lock/local");
    const report = page.getByRole("dialog", { name: "Evaluation results" });
    const no = report.getByRole("region", { name: "Refusal check" });
    const supported = report.getByRole("region", {
      name: "Supported question",
    });
    await report.getByRole("button", { name: "Offline", exact: true }).click();
    await expect(page).toHaveURL(/#results\/transfer\/laptop-lock\/updated$/);
    await expect(
      report.getByRole("heading", { name: "What did the fix cost?" }),
    ).toBeVisible();
    const table = report.getByRole("table", {
      name: "Answers with the same search results",
    });
    await expect(table.locator("tbody td")).toHaveText([
      "14/32",
      "9/12",
      "6/12",
      "9/32",
      "12/12",
      "6/12",
      "11/32",
      "12/12",
      "7/12",
    ]);
    await expect(no.locator(".follow-answer").first()).toContainText(
      "Correct refusal",
    );
    await expect(no.locator(".follow-withheld")).toContainText("“phone”");
    const original = no.getByText("Inspect the original answer");
    await original.press("Enter");
    await expect(
      no.getByText("Unsupported answer", { exact: true }),
    ).toBeVisible();
    const ref = no.getByRole(live ? "link" : "button", {
      name: /Open reference 1/,
    });
    if (live) {
      await expect(ref).toHaveAttribute("href", /device-security-v1.pdf$/);
    } else {
      await ref.click();
      const source = page.getByRole("dialog", { name: "Benchmark source" });
      await expect(source.getByTestId("highlight")).toBeVisible();
      await expect(
        source.getByRole("region", { name: "Cited passage" }),
      ).toContainText("5 minutes");
      await page.keyboard.press("Escape");
      await expect(ref).toBeFocused();
    }
    await report.getByRole("button", { name: "24-hour notice" }).click();
    await expect(page).toHaveURL(/short-notice\/updated$/);
    await expect(supported.locator(".follow-withheld")).toContainText("“24”");
    await expect(
      supported.getByText("Answer missed", { exact: true }),
    ).toBeVisible();
    await report
      .getByRole("button", { name: "First run", exact: true })
      .click();
    await expect(page).toHaveURL(/short-notice\/offline$/);
    await expect(supported).toContainText("less than 48 hours");
    await expect(supported.locator(".follow-withheld")).toHaveCount(0);
    await report.getByRole("button", { name: "After update" }).click();
    await report.getByRole("button", { name: "Moving address" }).click();
    await expect(report.locator(".follow-withheld")).toHaveCount(2);
    await expect(no).toContainText("“approve”");
    const topics = report.getByLabel("Choose a topic");
    await topics.selectOption("loan-files");
    await expect(topics.locator("option:checked")).toHaveText(
      "10. Loan laptop",
    );
    await expect(supported).toContainText("does not mention “laptop”");
    await supported.getByText("Inspect the original answer").click();
    await expect(supported).toContainText(
      "Files saved locally are erased on return",
    );
    await expect(page).toHaveURL(/loan-files\/updated$/);
    await report.getByRole("button", { name: "Moving address" }).click();
    await expect(page).toHaveURL(/moving-address\/updated$/);
    await page.reload();
    await expect(
      report.getByRole("button", { name: "After update" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(no).toContainText("“approve”");
    expect(await report.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(
      0,
    );
    const scan = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(
      scan.violations.map((v) => [
        v.id,
        v.nodes.slice(0, 2).map((n) => n.target),
      ]),
    ).toEqual([]);
  },
);

test("show both sides of the comparison at narrow widths", async ({
  page,
  isMobile,
}) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("./#results");
  const report = page.getByRole("dialog", { name: "Evaluation results" });
  await report.getByRole("button", { name: /44 new questions/ }).click();
  await expect(
    report.getByRole("table", { name: "Answers with the same search results" }),
  ).toBeVisible();
  const picker = report.getByLabel("Choose a topic");
  await picker.selectOption("hire-car");
  await expect(
    report.getByRole("button", { name: "Previous topic" }),
  ).toBeDisabled();
  await expect(
    report.getByText("USD 95", { exact: false }).first(),
  ).toBeVisible();
  await report.getByRole("button", { name: "Next topic" }).click();
  await expect(picker).toHaveValue("ground-fares");
  await report.getByRole("button", { name: "Previous topic" }).click();
  await expect(report.locator(".follow-decision")).toHaveCount(2);
  await expect(report.locator(".follow-spread")).toHaveCount(1);
  await expect
    .poll(() => report.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBe(0);
  await expect(report.locator(".follow-spread mark")).toHaveText("insurance");
  const scan = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    scan.violations.map((v) => [
      v.id,
      v.nodes.slice(0, 3).map((n) => [n.target, n.failureSummary]),
    ]),
  ).toEqual([]);
});

test("recover a failed public result without losing the requested topic", async ({
  page,
}) => {
  // Development mode can cancel the first request before it reaches the reader.
  await page.route("**/follow-up.json", (route) =>
    route.fulfill({ json: { rows: [] } }),
  );
  await page.goto("./#results/transfer/missed-target/offline");
  const report = page.getByRole("dialog", { name: "Evaluation results" });
  await expect(report.getByRole("alert")).toContainText(
    "could not be verified",
  );
  await page.unroute("**/follow-up.json");
  await report.getByRole("button", { name: "Try again" }).click();
  await expect(report.getByLabel("Choose a topic")).toHaveValue(
    "missed-target",
  );
  await expect(
    report.getByRole("button", { name: "Offline", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    report
      .getByRole("region", { name: "Supported question" })
      .getByText("Answer missed", { exact: true }),
  ).toBeVisible();
});
