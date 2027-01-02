import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { zImportStatus } from "@/lib/generated/zod.gen";

// This replaces a seed policy. Only run when Playwright starts its own
// browser_app.py with an isolated schema. Never target a supplied server.
if (
  process.env.CITEVAULT_TEST_IMPORTS === "1" &&
  !process.env.CITEVAULT_TEST_URL
) {
  test("withdraw an open estimate when HR replaces the underlying policy", async ({
    page,
    request,
    isMobile,
  }) => {
    test.setTimeout(60000);
    await page.clock.install();
    await page.goto("./#workspace");
    const launch = page.getByRole("button", { name: "Try a purchase" });
    await launch.click();
    await page.getByLabel("Purchase price").fill("313.12");
    await expect(page.getByText("$13.12 over the cap")).toBeVisible();

    // A second employee view has both a completed dated answer and an open picker.
    const reading = await page.context().newPage();
    await reading.goto("./#workspace");
    const byDate = reading.getByRole("button", { name: "Search by date" });
    const picker = reading.getByRole("dialog", { name: "Search by date" });
    const entry = reading.getByLabel("Ask about a policy");
    const original = "What was my monthly remote-work allowance?";
    const result = reading.getByRole("region", { name: "Policy answer" });
    await byDate.click();
    await picker.getByLabel("Policy for this date").selectOption("remote-work");
    await picker.getByLabel("Day to check").fill("2026-03-01");
    await picker.getByRole("button", { name: "Use v2 for search" }).click();
    await entry.fill(original);
    await entry.press("Enter");
    await expect(result).toContainText("USD 300");
    await byDate.click();
    await expect(picker.getByRole("status")).toContainText(
      "Current since Jan 1, 2026",
    );

    // The request fixture has a cookie jar separate from the employee tab.
    const api = "./api/v1/";
    const session = await request.post(api + "demo/session", {
      data: { persona: "hr_security" },
    });
    expect(session.status()).toBe(200);
    const change = await request.post(api + "documents", {
      headers: {
        "X-CiteVault-Upload": "confirm",
        "X-CiteVault-Expected-Persona": "hr_security",
      },
      multipart: {
        metadata: JSON.stringify({
          target: { mode: "edition", family: "remote-work" },
          request_id: randomUUID(),
          source_type: "markdown",
          effective_from: "2026-03-01",
        }),
        file: {
          name: "replacement.md",
          mimeType: "text/markdown",
          buffer: Buffer.from(
            "# Remote Work Policy\n\n## Home office\n\nThe monthly remote-work allowance has been retired. Submit an itemized request for a review.",
          ),
        },
      },
    });
    expect(change.status()).toBe(202);
    const item = zImportStatus.parse(await change.json());
    expect(item.version).toBe(3);
    await expect
      .poll(
        async () => {
          const job = await request.get(
            api + "documents/" + item.document_id + "/status",
          );
          return zImportStatus.parse(await job.json()).state;
        },
        { timeout: 20000 },
      )
      .toBe("succeeded");

    await page.clock.fastForward(61000);
    await expect(picker.getByRole("status")).toContainText(
      "This policy changed",
    );
    await expect(
      picker.getByRole("button", { name: "Use edition for search" }),
    ).toBeDisabled();
    await reading.keyboard.press("Escape");
    await expect(result).toContainText("Check the selected editions");
    await expect(result).not.toContainText("USD 300");
    const warning = reading.getByRole("status").filter({
      hasText: "The selected version no longer covers that day.",
    });
    await expect(warning).toBeVisible();
    await expect(warning).toContainText("Check the date again.");
    await entry.fill(original);
    await expect(
      reading.getByRole("button", { name: "Search", exact: true }),
    ).toBeDisabled();
    await byDate.click();
    await expect(picker.getByRole("status")).toContainText(
      "Current since Mar 1, 2026",
    );
    await picker.getByRole("button", { name: "Feb 28, 2026" }).click();
    await expect(picker.getByRole("status")).toContainText(
      "Replaced by v3 on Mar 1, 2026",
    );
    await picker.getByRole("button", { name: "Use v2 for search" }).click();
    await entry.press("Enter");
    await expect(result).toContainText("USD 300");
    await expect(reading.locator(".calendar-selected")).toContainText(
      "v2 on Feb 28, 2026",
    );
    await reading.close();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByLabel("View as role")).toHaveValue("employee");
    await expect(
      page.getByText("Both editions have been superseded."),
    ).toBeVisible();
    await expect(launch).toHaveCount(0);
    await expect(page.getByText("$200", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Open current v3" }).click();
    await expect(
      page.getByRole("region", { name: "Markdown source" }),
    ).toContainText("retired");
    await expect(page.getByText("This answer does not cite v3.")).toBeVisible();
    if (isMobile) {
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Open menu" }).click();
    }
    await page.getByRole("button", { name: "Current limit" }).click();
    const answer = page.getByRole("region", { name: "Policy answer" });
    await expect(answer).toContainText("allowance has been retired");
    await expect(answer).toContainText("Remote Work Policy v3");
    await expect(answer).not.toContainText("$300");
  });
}
