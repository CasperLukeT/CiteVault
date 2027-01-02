import { expect, test } from "@playwright/test";

if (!process.env.CITEVAULT_TEST_LIVE) {
  test(
    "load the comparison and study under the static content policy",
    { tag: "@compat" },
    async ({ page }) => {
      const violations: string[] = [];
      const origins = new Set<string>();
      const tourRequests: string[] = [];
      await page.addInitScript(() => {
        document.addEventListener("securitypolicyviolation", (event) => {
          document.documentElement.setAttribute(
            "data-csp-blocked",
            event.violatedDirective + " " + event.blockedURI,
          );
        });
      });
      page.on("console", (msg) => {
        if (msg.type() === "error") violations.push(msg.text());
      });
      page.on("request", (request) => {
        if (!/^https?:/.test(request.url())) return;
        const url = new URL(request.url());
        origins.add(url.origin);
        if (url.pathname.includes("/watch/")) tourRequests.push(url.pathname);
      });

      await page.goto("./#workspace");
      await expect(page.getByText("Amounts verified")).toBeVisible();
      await page
        .getByRole("button", { name: "Show citation 2 for version 2" })
        .click();
      await expect(page.getByTestId("highlight")).toBeVisible();
      if (
        await page.getByRole("dialog", { name: "Document viewer" }).isVisible()
      )
        await page.keyboard.press("Escape");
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
      expect(tourRequests).toEqual([]);
      await expect(page.locator("html")).not.toHaveAttribute(
        "data-csp-blocked",
      );
      expect(violations).toEqual([]);
    },
  );
}
