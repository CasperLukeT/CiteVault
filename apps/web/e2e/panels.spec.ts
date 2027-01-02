import { expect, test } from "@playwright/test";

test("keep both sources and the report reachable on the first screen", async ({
  page,
  isMobile,
}) => {
  await page.goto("./#workspace");
  await expect(page.getByText("Amounts verified")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const sizes = isMobile
    ? [
        [320, 568],
        [360, 640],
        [390, 844],
      ]
    : [
        [1024, 768],
        [1280, 720],
        [1366, 768],
      ];
  for (const [width, height] of sizes) {
    if (!width || !height) throw new Error("Invalid test viewport");
    await page.setViewportSize({ width, height });
    await expect(
      page.getByRole("link", { name: "Report", exact: true }),
    ).toBeInViewport({ ratio: 1 });
    for (const n of [1, 2]) {
      await expect(
        page.getByRole("button", {
          name: "Show citation " + n + " for version " + n,
        }),
      ).toBeInViewport({ ratio: 1 });
    }
    if (!isMobile) {
      await expect(
        page.getByRole("button", { name: "How we searched" }),
      ).toBeInViewport({ ratio: 1 });
      await expect(
        page.getByRole("button", { name: "Check the answer" }),
      ).toBeInViewport({ ratio: 1 });
    } else await expect(page.getByRole("separator")).toHaveCount(0);
  }
});

test("resize a cited page with mouse and keyboard, zoom and rotate it", async ({
  page,
  isMobile,
}, info) => {
  await page.goto("./#workspace");
  if (isMobile) {
    await page
      .getByRole("button", { name: "Show citation 1 for version 1" })
      .tap();
    const viewer = page.getByRole("dialog", { name: "Document viewer" });
    await expect(viewer.getByTestId("highlight")).toBeInViewport();
    await viewer.getByRole("button", { name: "Zoom in" }).tap();
    await viewer.getByRole("button", { name: "Rotate page" }).tap();
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(viewer.getByTestId("highlight")).toBeInViewport();
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByTestId("highlight")).toBeInViewport();
    await expect(page.locator(".source-panel")).toContainText("USD 500");
  }
  const mark = page.getByTestId("highlight");
  await expect(mark).toBeInViewport({ ratio: 1 });
  const vault = page.getByRole("separator", {
    name: "Resize policy navigation",
  });
  const answer = page.getByRole("separator", { name: "Resize answer" });
  const initial = await answer.getAttribute("aria-valuenow");
  const original = await vault.getAttribute("aria-valuenow");
  const grip = await answer.boundingBox();
  if (!grip) throw new Error("Missing answer divider");
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x - 108, grip.y + grip.height / 2, { steps: 10 });
  await page.mouse.up();
  expect(Number(await answer.getAttribute("aria-valuenow"))).toBeLessThan(
    Number(initial) - 90,
  );
  await expect(mark).toBeInViewport({ ratio: 1 });
  await answer.press("Home");
  await expect(answer).toHaveAttribute("aria-valuenow", "430");
  await expect(mark).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("wide-source.png") });
  await answer.press("ArrowRight");
  await expect(answer).toHaveAttribute("aria-valuenow", "442");
  await answer.press("Enter");
  await expect(answer).toHaveAttribute("aria-valuenow", initial ?? "");
  await vault.press("End");
  await expect(vault).toHaveAttribute("aria-valuenow", "360");
  await vault.dblclick();
  await expect(vault).toHaveAttribute("aria-valuenow", original ?? "");

  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: "Rotate page" }).click();
  await expect(mark).toBeInViewport();
  await answer.press("End");
  await expect(mark).toBeInViewport();
  const bounds = await mark.boundingBox();
  expect(bounds?.height).toBeGreaterThan(bounds?.width ?? 0);
  for (const width of [1920, 1140, 1000, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    await expect(answer).toHaveCount(width > 1000 ? 1 : 0);
    if (width > 1000) await expect(mark).toBeInViewport();
    expect(
      await page.evaluate(() =>
        Math.max(
          ...Array.from(
            document.querySelectorAll(
              ".answer-panel,.sidebar,.pdf-commands,.masthead,.workbench",
            ),
            (e) => e.scrollWidth - e.clientWidth,
          ),
        ),
      ),
    ).toBeLessThanOrEqual(1);
  }
  if (isMobile) {
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(answer).toHaveCount(0);
    await page
      .getByRole("button", { name: "Show citation 2 for version 2" })
      .tap();
    await expect(page.getByTestId("highlight")).toBeInViewport();
    await expect(
      page.getByRole("dialog", { name: "Document viewer" }),
    ).toContainText("USD 300");
  }
});
