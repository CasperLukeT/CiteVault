import { expect, test } from "@playwright/test";

if (!process.env.CITEVAULT_TEST_LIVE) {
  test("load the comparison and study under the static content policy", async ({
    page,
  }) => {
    const violations: string[] = [];
    const origins = new Set<string>();
    page.on("console", (msg) => {
      if (msg.type() === "error") violations.push(msg.text());
    });
    page.on("request", (request) => {
      if (/^https?:/.test(request.url()))
        origins.add(new URL(request.url()).origin);
    });

    await page.goto("./");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    const policy = await page
      .locator('meta[http-equiv="Content-Security-Policy"]')
      .getAttribute("content");
    const scripts = policy
      ?.split("; ")
      .find((rule) => rule.startsWith("script-src"));
    expect(scripts).toContain("'sha256-");
    expect(scripts).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(policy).toContain("connect-src 'self';");
    await expect(page.locator('meta[name="referrer"]')).toHaveAttribute(
      "content",
      "no-referrer",
    );
    await page.getByRole("link", { name: "Results" }).click();
    await expect(
      page.getByText("Questions with complete evidence"),
    ).toBeVisible();
    expect([...origins]).toEqual([new URL(page.url()).origin]);
    expect(violations).toEqual([]);
  });
}
