import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

test(
  "follow an item into the relevant department and open the correct version",
  { tag: "@compat" },
  async ({ page }) => {
    await page.goto("./#claim/library");
    await page
      .getByLabel("Search all passages")
      .fill("Who approves a laptop dock?");
    const related = page.getByRole("region", { name: "Related policies" });
    await expect(related).toContainText("USB hub");
    await expect(related).toContainText("Home office");
    await expect(
      related.getByRole("button", { name: /2026–2027/ }),
    ).toContainText("USD 400");
    await related.getByRole("button", { name: /2024–2025/ }).click();
    await expect(page.getByTestId("claim-highlight")).toBeInViewport();
    await expect(
      page.getByRole("dialog", { name: "Approval authority" }),
    ).toContainText("USD 500");
    await page.keyboard.press("Escape");
    await page.getByLabel("Related rule").selectOption("deadline");
    await expect(related).toContainText("45 calendar days");
    await expect(related).toContainText("30 calendar days");
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "Show 7 sources" }),
    ).toBeVisible();
    await expect(page).toHaveURL(/#claim$/);
  },
);

test(
  "index real files in this tab, keep selection off the network and discard it on close",
  { tag: "@compat" },
  async ({ page }) => {
    const folder = resolve("../../data/claims/editions");
    const manuals = (await readdir(folder)).filter((f) => f.endsWith(".pdf"));
    const names =
      page.viewportSize()?.width === 1440
        ? manuals
        : ["home.pdf", "limits-2024.pdf", "approval-2026.pdf"];
    const files = await Promise.all(
      names.map(async (name, i) => ({
        name: "local-research-" + i + ".pdf",
        mimeType: "application/pdf",
        buffer: await readFile(resolve(folder, name)),
      })),
    );
    await page.goto("./#claim/library");
    const own = page.getByRole("button", { name: "Search your PDFs" });
    await own.click();
    const panel = page.getByRole("dialog", { name: "Search your PDFs" });
    const unexpected: string[] = [];
    page.on("request", (r) => {
      const url = new URL(r.url());
      if (
        r.method() !== "GET" ||
        url.origin !== new URL(page.url()).origin ||
        (!url.pathname.includes("/_next/static/") &&
          !url.pathname.endsWith("/pdfjs/pdf.worker.min.mjs"))
      )
        unexpected.push(url.pathname);
    });
    const input = panel.locator('input[type="file"]');
    await input.setInputFiles([
      ...files,
      {
        name: "broken.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("not a PDF"),
      },
    ]);
    await expect(
      panel.getByText(
        names.length + " PDFs · " + (names.length === 24 ? 228 : 32) + " pages",
      ),
    ).toBeVisible({ timeout: 20000 });
    await expect(panel).toContainText("Could not read broken.pdf");
    await panel.getByLabel("Search your files").fill("freestanding display");
    const target = panel
      .getByRole("button", { name: /freestanding display/i })
      .first();
    await expect(target).toContainText("page 2");
    await target.click();
    await expect(page.getByTestId("claim-highlight")).toBeInViewport();
    await expect(
      page.getByRole("dialog", { name: /local-research-/ }),
    ).toContainText("Your PDF");
    await page.keyboard.press("Escape");
    await expect(target).toBeFocused();
    await page.keyboard.press("Escape");
    await own.click();
    await expect(
      panel.getByRole("button", { name: "Choose PDFs" }),
    ).toBeVisible();
    await expect(panel).not.toContainText("local-research");
    expect(unexpected).toEqual([]);
  },
);

test("recover from an unavailable index and withhold the highlight if PDF bytes change", async ({
  page,
}) => {
  await page.route("**/claims/index.json", (route) =>
    route.fulfill({ status: 503 }),
  );
  await page.goto("./");
  await expect(page.getByRole("status")).toContainText("didn’t load");
  await page.unroute("**/claims/index.json");
  await page.getByText("try again").click();
  await page.route("**/claims/limits-2024.pdf", (route) =>
    route.fulfill({
      path: resolve("../../data/claims/editions/limits-2026.pdf"),
    }),
  );
  await page.getByRole("button", { name: "Show 7 sources" }).click();
  await page.getByRole("button", { name: "How much fits?" }).click();
  await expect(
    page.getByText("Couldn’t verify this page", { exact: false }),
  ).toBeVisible();
  await expect(page.getByTestId("claim-highlight")).toHaveCount(0);
  await page.unroute("**/claims/limits-2024.pdf");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("claim-highlight")).toBeInViewport();
});
