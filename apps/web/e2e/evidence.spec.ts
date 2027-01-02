import { readFileSync } from "node:fs";
import { expect, test, type Page, type Locator } from "@playwright/test";
import { z } from "zod";
import {
  zAnswer,
  zAnswerCase,
  zAnswerScore,
  zPassageMatch,
  zRetryStudy,
  zPersona,
  zEvidence,
  zQuestion,
} from "@/lib/generated/zod.gen";
import type { Evidence } from "@/lib/policy";
import { expectPageBox } from "./page-box";

const scenarios = z
  .array(z.object({ slug: z.string(), label: z.string(), request: zQuestion }))
  .parse(JSON.parse(readFileSync("src/data/scenarios.json", "utf8")));
const studyCases = z.object({
  answers: z.array(zAnswerCase),
  citations: z.record(z.string(), zPassageMatch),
  summary: z.object({ retry: zRetryStudy }),
  cases: z.array(
    z.object({
      id: z.string(),
      question: z.string(),
      evidence: z.array(zEvidence),
    }),
  ),
});

const recorded = z.object({
  persona: zPersona,
  scenarios: z.record(z.string(), z.object({ result: zAnswer })),
});

async function checkPassage(
  root: Page | Locator,
  source: Evidence["source"],
  label = "Cited passage",
) {
  const panel = root.getByRole("region", { name: "Source viewer" });
  const doc = source.document;
  const pdf = doc.source_type === "pdf";
  const suffix = pdf ? ".pdf" : ".md";
  const original = panel.getByRole("link", { name: /Open original/ });
  await expect(original).toBeVisible();
  expect(
    (await original.getAttribute("href"))?.endsWith("/demo/" + doc.id + suffix),
  ).toBe(true);
  const passage = panel.getByRole("region", { name: label });
  await expect(passage).toContainText("§ " + source.section_path.split("~")[0]);
  if (source.kind === "table_row") {
    const cells = await passage
      .locator("dl > div")
      .evaluateAll((rows) =>
        rows.map(
          (row) =>
            row.querySelector("dt")?.textContent +
            ": " +
            row.querySelector("dd")?.textContent,
        ),
      );
    expect(cells.join(" | ")).toEqual(source.content);
  } else {
    await expect(passage.locator("p")).toHaveText(source.content);
  }
  if (pdf) {
    await expect(
      panel.getByLabel(doc.title + ", page " + source.page, { exact: true }),
    ).toBeVisible();
    await expect(panel.getByTestId("highlight")).toBeInViewport();
  } else {
    await expect(panel.getByTestId("text-highlight")).toHaveText(
      source.content,
    );
    await expect(panel.getByTestId("text-highlight")).toBeInViewport();
  }
}

function citedKeys(score: z.output<typeof zAnswerScore>) {
  return Array.from(
    score.text.matchAll(/\[(\d+)\]/g),
    (m) => score.cited[Number(m[1]) - 1],
  );
}

if (!process.env.CITEVAULT_TEST_LIVE) {
  test("compare the matched rows against both cited boundaries", async ({
    page,
  }) => {
    const report = page.getByRole("dialog", { name: "Evaluation results" });
    const viewer = page.getByRole("dialog", { name: "Benchmark source" });
    for (const [id, right, leading, bottom] of [
      ["small-order", "Single quote", "Two quotes", 384],
      ["long-service", "26 working days", "23 working days", 320],
    ] as const) {
      await page.goto("./#results/transfer/" + id);
      await report.locator(".follow-sources summary").click();
      const links = report.locator(".follow-sources .proof");
      await expect(links).toHaveCount(2);
      for (const [i, text] of [right, leading].entries()) {
        await links.nth(i).click();
        await expect(
          viewer.getByRole("region", {
            name: i === 0 ? "Required evidence" : "Leading passage",
          }),
        ).toContainText(text);
        const hit = viewer.getByTestId("highlight");
        const y = i === 0 ? bottom : 352;
        await expectPageBox(hit, [46, y, 514, y + 32]);
        await page.keyboard.press("Escape");
        await expect(links.nth(i)).toBeFocused();
      }
    }
  });

  test("open all follow-up citations, missed passages and interactive table rows", async ({
    page,
  }) => {
    test.setTimeout(110000);
    const records = z
      .array(
        z.object({
          id: z.string(),
          group: z.string(),
          expected: z.enum(["answer", "abstain"]),
          request: zQuestion,
        }),
      )
      .parse(
        JSON.parse(
          readFileSync("../../data/eval/transfer/questions.json", "utf8"),
        ),
      );
    const results = z
      .object({
        rows: z.array(z.object({ id: z.string(), assisted: zAnswerScore })),
      })
      .parse(
        JSON.parse(
          readFileSync("../../data/eval/transfer/results.json", "utf8"),
        ),
      );
    const study = z
      .object({
        citations: z.record(z.string(), zPassageMatch),
        rows: z.array(
          z.object({
            id: z.string(),
            updated: zAnswerScore,
            table: z.object({ rows: z.array(z.string()) }).optional(),
          }),
        ),
      })
      .parse(
        JSON.parse(
          readFileSync("../../data/eval/transfer/reader.json", "utf8"),
        ),
      );
    const cases = records.map((record) => {
      const score = results.rows.find((row) => row.id === record.id);
      if (!score) throw new Error("Missing registered outcome");
      return { ...record, assisted: score.assisted };
    });
    const positive = cases.filter((row) => row.expected === "answer");
    const report = page.getByRole("dialog", { name: "Evaluation results" });
    const proof = page.getByRole("dialog", { name: "Benchmark source" });
    const checked = new Set<string>();
    async function checkLink(
      link: Locator,
      key: string | undefined,
      label: string,
    ) {
      const entry = key ? study.citations[key] : undefined;
      if (!key || !entry) throw new Error("Unresolved follow-up source");
      await link.click();
      await checkPassage(proof, entry, label);
      if (
        entry.bounds &&
        ["paid-absence", "purchase-approvals"].includes(entry.document.family)
      ) {
        await expectPageBox(proof.getByTestId("highlight"), entry.bounds);
      }
      await page.keyboard.press("Escape");
      await expect(proof).toHaveCount(0);
      await expect(link).toBeFocused();
      checked.add(key);
    }
    await page.goto("./#results/transfer");
    const picker = report.getByLabel("Choose a topic");
    await expect(picker.locator("option")).toHaveCount(positive.length);
    for (const item of positive) {
      const control = cases.find(
        (row) => row.group === item.group && row.expected === "abstain",
      );
      await test.step(item.id, async () => {
        await picker.selectOption(item.id);
        const answer = report.getByRole("region", {
          name: "Supported question",
        });
        await expect(answer.getByRole("heading")).toHaveText(
          item.request.question,
        );
        await expect(answer.locator(".follow-answer p")).toHaveText(
          item.assisted.text,
        );
        const refusal = report.getByRole("region", { name: "Refusal check" });
        await expect(refusal).toHaveCount(control ? 1 : 0);
        if (control) {
          await expect(refusal.getByRole("heading")).toHaveText(
            control.request.question,
          );
          await expect(refusal.locator(".follow-answer p")).toHaveText(
            control.assisted.text,
          );
          await expect(refusal.locator(".study-ref")).toHaveCount(0);
        }
        const missing = item.assisted.outcome === "declined";
        const keys = missing
          ? item.assisted.missing_evidence
          : citedKeys(item.assisted);
        if (missing) await report.locator(".follow-sources summary").click();
        const links = missing
          ? report.locator(".follow-sources .proof")
          : answer.locator("button.study-ref");
        await expect(links).toHaveCount(keys.length);
        for (const [index, key] of keys.entries()) {
          await checkLink(
            links.nth(index),
            key,
            missing ? "Required evidence" : "Cited passage",
          );
          await expect(picker).toHaveValue(item.id);
        }
      });
    }
    await report.getByRole("button", { name: "Offline", exact: true }).click();
    for (const [id, values] of [
      ["small-order", ["1000", "1000.01", "5000.01", "25000.01"]],
      ["long-service", ["0", "2", "5"]],
    ] as const) {
      const item = study.rows.find((row) => row.id === id);
      if (!item?.table) throw new Error("Missing range example");
      await picker.selectOption(id);
      const links = report
        .getByRole("region", { name: "Supported question" })
        .locator("button.study-ref");
      await expect(links).toHaveCount(3);
      for (const [i, key] of citedKeys(item.updated).entries()) {
        await checkLink(links.nth(i), key, "Cited passage");
      }
      const trial = report.getByRole("region", {
        name: "Explore a policy range",
      });
      const input = trial.getByRole("textbox");
      expect(item.table.rows).toHaveLength(values.length);
      for (const [i, value] of values.entries()) {
        await input.fill(value);
        await checkLink(
          trial.getByRole("button", { name: "Open row" }),
          item.table.rows[i],
          "Example row",
        );
        await expect(input).toHaveValue(value);
        await expect(picker).toHaveValue(id);
      }
    }
    expect(checked).toEqual(new Set(Object.keys(study.citations)));
  });

  for (const role of zPersona.options) {
    test(
      "follow every guided citation as " + role,
      async ({ page, isMobile }) => {
        test.setTimeout(90000);
        const bundle = recorded.parse(
          await (await page.request.get("./demo/" + role + ".json")).json(),
        );
        expect(bundle.persona).toBe(role);
        await page.goto("./#workspace");
        await expect(page.getByText("Amounts verified")).toBeVisible();
        if (role !== "employee") {
          await page.getByLabel("View as role").selectOption(role);
          await expect(page.getByText("Amounts verified")).toBeVisible();
        }
        const checked = new Set<string>();
        for (const item of scenarios) {
          if (isMobile)
            await page.getByRole("button", { name: "Open menu" }).click();
          await page
            .getByRole("button", { name: item.label, exact: true })
            .click();
          for (const partial of item.request.scope?.mode === "compare"
            ? [false, true]
            : [false]) {
            const key = item.slug + (partial ? "-partial" : "");
            await test.step(key, async () => {
              if (partial)
                await page.getByLabel("Hide the older policy (v1)").check();
              const sample = bundle.scenarios[key];
              if (!sample) throw new Error("Missing demonstration " + key);
              const { result } = sample;
              const answer = page.getByRole("region", {
                name: "Policy answer",
              });
              await expect(answer).toBeVisible();
              const cards = answer.locator(".citation");
              await expect(cards).toHaveCount(result.evidence.length);
              if (!result.evidence.length) {
                await expect(
                  answer.getByText("Insufficient evidence"),
                ).toBeVisible();
                await expect(page.getByTestId("highlight")).toHaveCount(0);
              }
              for (const [index, entry] of result.evidence.entries()) {
                await cards.nth(index).click();
                await checkPassage(page, entry.source);
                if (isMobile) await page.keyboard.press("Escape");
              }
              checked.add(key);
            });
          }
        }
        expect(checked).toEqual(new Set(Object.keys(bundle.scenarios)));
      },
    );
  }

  test("follow every required passage from the published evaluation", async ({
    page,
  }) => {
    test.setTimeout(150000);
    const study = studyCases.parse(
      JSON.parse(readFileSync("../../data/eval/study.json", "utf8")),
    );
    const report = page.getByRole("dialog", { name: "Evaluation results" });
    const proof = page.getByRole("dialog", { name: "Benchmark source" });
    const checked = new Set<string>();
    for (const [position, item] of study.cases.entries()) {
      await test.step(item.id, async () => {
        await page.goto("./#results/" + item.id);
        await expect(
          report.getByRole("heading", { name: item.question, exact: true }),
        ).toBeVisible();
        const links = report.locator("button.proof");
        await expect(links).toHaveCount(item.evidence.length);
        for (const [index, entry] of item.evidence.entries()) {
          await links.nth(index).click();
          await expect(proof).toBeVisible();
          await checkPassage(proof, entry.source, "Required evidence");
          await page.keyboard.press("Escape");
          await expect(proof).toHaveCount(0);
        }
        const answer = study.answers[position];
        if (!answer || answer.id !== item.id)
          throw new Error("Missing case result");
        const retry = study.summary.retry.trials.find((t) => t.id === item.id);
        const shown = [
          ...(answer.policy_evidence ? [answer.policy_evidence.result] : []),
          answer.answer,
          ...(answer.answer.outcome !== answer.without_category.outcome
            ? [answer.without_category]
            : []),
          ...(retry?.rewrite.used ? [retry.result] : []),
          answer.extraction,
          ...(answer.local_only.text !== answer.extraction.text
            ? [answer.local_only]
            : []),
        ].flatMap(citedKeys);
        const outcome = report.getByRole("region", {
          name: "Recorded outcome",
        });
        await outcome.getByText("Compare with simple extraction").click();
        const citations = outcome.locator("button.study-ref");
        await expect(citations).toHaveCount(shown.length);
        for (const [index, key] of shown.entries()) {
          const entry = key ? study.citations[key] : undefined;
          if (!key || !entry) throw new Error("Unresolved citation");
          const link = citations.nth(index);
          await expect(link).toHaveAccessibleName(
            new RegExp(
              "in " + entry.document.code + " v" + entry.document.version + "$",
            ),
          );
          await link.click();
          await checkPassage(proof, entry);
          await page.keyboard.press("Escape");
          await expect(proof).toHaveCount(0);
          checked.add(key);
        }
      });
    }
    expect(checked).toEqual(new Set(Object.keys(study.citations)));
  });
}
