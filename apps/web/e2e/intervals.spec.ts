import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const local = process.env.CITEVAULT_TEST_LIVE === "1";

test(
  "change one cent, verify the adjacent row and return to the same trial",
  { tag: "@compat" },
  async ({ page, isMobile }, info) => {
    if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("./#results/transfer/small-order/updated");
    const report = page.getByRole("dialog", { name: "Evaluation results" });
    const trial = report.getByRole("region", {
      name: "Explore a policy range",
    });
    const value = trial.getByRole("textbox", { name: "Project total in USD" });
    const result = trial.getByRole("status");
    const open = trial.getByRole(local ? "link" : "button", {
      name: "Open row",
    });
    const recorded = report.getByRole("region", { name: "Supported question" });
    const restricted = report.getByRole("region", { name: "Refusal check" });
    await expect(value).toHaveValue("1000.00");
    await expect(result).toContainText("Single quote");
    await expect(recorded).toContainText("Team lead");
    await expect(restricted).not.toContainText("Team lead");
    await expect(
      report.getByRole("link", { name: "Check the 84 boundary cases" }),
    ).toHaveAttribute("href", /\/main\/data\/eval\/intervals$/);
    await expect(restricted).toContainText("Correct refusal");
    await expect(restricted.locator(".study-ref")).toHaveCount(0);
    const queries: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" || r.url().includes("1000.01"))
        queries.push(r.url());
    });
    const add = trial.getByRole("button", { name: /Add 1¢/ });
    await add.press("Enter");
    await expect(value).toHaveValue("1000.01");
    await expect(result).toContainText("Department head");
    await expect(result).toContainText("Two quotes");
    await expect(recorded).toContainText("Team lead");
    await expect(recorded).not.toContainText("Department head");
    await expect(page).toHaveURL(/small-order\/updated$/);
    await page.screenshot({ path: info.outputPath("one-cent.png") });
    if (local) {
      await expect(open).toHaveAttribute("href", /purchase-approvals-v1.pdf$/);
    } else {
      await open.click();
      const proof = page.getByRole("dialog", { name: "Benchmark source" });
      await expect(proof.getByTestId("highlight")).toBeInViewport();
      await expect(
        proof.getByRole("region", { name: "Example row" }),
      ).toContainText("Department head");
      await page.keyboard.press("Escape");
      await expect(open).toBeFocused();
      await expect(value).toHaveValue("1000.01");
    }
    expect(queries).toEqual([]);
    await value.fill("5,000.01");
    await expect(result).toContainText("Finance director");
    await value.fill("25000.01");
    await expect(result).toContainText("Board chair");
    await value.fill("25,000.005");
    await expect(value).toHaveAttribute("aria-invalid", "true");
    await expect(result).not.toContainText("Board chair");
    await expect(open).toHaveCount(0);
    await trial.getByRole("button", { name: "Restore original value" }).click();
    await expect(result).toContainText("Team lead");
    const axe = await new AxeBuilder({ page })
      .include(".table-trial")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(
      axe.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    ).toEqual([]);
    await report.getByLabel("Choose a topic").selectOption("long-service");
    const years = trial.getByRole("textbox", { name: "Years of service" });
    await expect(years).toHaveValue("6");
    await years.fill("4");
    await expect(result).toContainText("23 working days");
    await trial.getByRole("button", { name: /Add 1 year/ }).click();
    await expect(result).toContainText("26 working days");
    await expect(result).toContainText("10 working days");
    await expect(recorded).toContainText("six years");
    await report
      .getByRole("button", { name: "First run", exact: true })
      .click();
    await expect(trial).toHaveCount(0);
    await expect(recorded).toContainText("Answer missed");
    await report.getByRole("button", { name: "After update" }).click();
    await expect(years).toHaveValue("6");
    await report.getByRole("button", { name: "One cent more" }).click();
    await expect(value).toHaveValue("1000.00");
  },
);

if (local) {
  test("answer from a complete manager matrix and withhold the same row for the employee", async ({
    page,
    isMobile,
  }, info) => {
    await page.goto("./#workspace");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    const role = page.getByLabel("View as role");
    const question = page.getByLabel("Ask about a policy");
    const result = page.getByRole("region", { name: "Policy answer" });
    const query = "Who approves a USD 1,000.01 order?";
    await question.fill(query);
    await question.press("Enter");
    await expect(result).toContainText("Insufficient evidence");
    await expect(result).not.toContainText("Department head");
    await role.selectOption("manager");
    await expect(result).toContainText("Amounts verified");
    await question.fill(query);
    await question.press("Enter");
    await expect(result).toContainText("Range matched");
    await expect(result).toContainText("Department head");
    await expect(result).toContainText("Two quotes");
    await expect(result).toContainText("tax and delivery");
    await expect(result).toContainText("3 sources");
    await expect(result).toContainText("full project total");
    const band = result
      .getByRole("definition")
      .filter({ hasText: "Over USD 1,000 to USD 5,000" });
    await expect(
      band.getByRole("button", { name: "Show matching row" }),
    ).toBeVisible();
    if (isMobile)
      await result.getByRole("button", { name: "Show matching row" }).click();
    await expect(
      page.getByRole("region", { name: "Cited passage" }),
    ).toContainText("Department head");
    await expect(page.getByTestId("highlight")).toBeInViewport();
    await page.screenshot({ path: info.outputPath("manager-range.png") });
    if (isMobile) await page.keyboard.press("Escape");
    await result.getByRole("button", { name: "Show condition 3" }).click();
    await expect(
      page.getByRole("region", { name: "Cited passage" }),
    ).toContainText("one commitment");
    await expect(page.getByTestId("highlight")).toBeInViewport();
    if (isMobile) await page.keyboard.press("Escape");
    await role.selectOption("employee");
    await expect(result).toContainText("Amounts verified");
    await question.fill(query);
    await question.press("Enter");
    await expect(result).toContainText("Insufficient evidence");
    await expect(
      page.getByText("Department head", { exact: true }),
    ).toHaveCount(0);
    await question.fill(
      "I have 5 years of service. How much annual leave do I get?",
    );
    await question.press("Enter");
    await expect(result).toContainText("26 working days");
    await expect(result).toContainText("January 1");
    await expect(result).toContainText("full-time staff");
    if (!isMobile) {
      await expect(
        page.getByRole("region", { name: "Cited passage" }),
      ).toContainText("26 working days");
      await expect(page.getByTestId("highlight")).toBeInViewport();
    }
    await page.screenshot({ path: info.outputPath("employee-range.png") });
  });
}
