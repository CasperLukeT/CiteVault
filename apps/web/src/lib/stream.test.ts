import { describe, expect, it } from "vitest";
import { readInspection } from "./stream";

const trace = {
  type: "trace",
  trace: {
    persona: "employee",
    embedding: "recorded",
    limit: 20,
    sections_per_search: 4,
    ranking: [{ version: null, omitted: false, passages: [] }],
  },
};
const verification = {
  type: "verification",
  result: {
    answer: "We couldn’t find enough evidence for Łódź.",
    status: "abstained",
    evidence: [],
  },
};
const done = { type: "done" };
const encode = (value: unknown) =>
  "data: " + JSON.stringify(value) + "\r\n\r\n";
function body(payload: string, step = 25) {
  const bytes = new TextEncoder().encode(payload);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += step)
        controller.enqueue(bytes.slice(i, i + step));
      controller.close();
    },
  });
}

describe("query stream", () => {
  it("does not display tokens without an ordered list of selected sources", async () => {
    const token = encode({
      type: "token",
      source_slot: 1,
      delta: "Not linked.",
    });
    const ids = encode({
      type: "sources",
      passages: ["d0a1563b-b10d-48e5-ad27-bb297e8bf5a9"],
    });
    const seen: string[] = [];
    for (const prefix of ["", ids, encode(trace), encode(trace) + ids]) {
      await expect(
        readInspection(
          body(prefix + token + encode(verification) + encode(done)),
          (p) => seen.push(...p.claims),
        ),
      ).rejects.toThrow();
    }
    expect(seen).toEqual([]);
  });
  it("discards error details from the provider", async () => {
    const bytes =
      encode(trace) +
      encode({
        type: "error",
        code: "RATE_LIMITED",
        message: "private upstream diagnostics",
      }) +
      encode(done);
    await expect(readInspection(body(bytes))).rejects.toThrow(
      /^Gemini quota reached\. Try offline search or come back later\.$/,
    );
  });
  it("sums both search rounds without presenting a partial response", async () => {
    const part = encode({
      type: "step",
      node: "retrieve",
      status: "completed",
      latency_ms: 103,
    });
    const run = await readInspection(
      body(part + part + encode(trace) + encode(verification) + encode(done)),
    );
    expect(run.durations?.retrieve).toBe(206);
  });
  it("reassembles UTF-8, comment heartbeats, CRLF and split frames", async () => {
    const bytes =
      encode({
        type: "step",
        node: "retrieve",
        status: "completed",
        latency_ms: 7.3,
      }) +
      encode(trace) +
      ": ping\n\n" +
      encode(verification) +
      encode(done);
    for (const step of [1, 3, 7, 10000]) {
      const received = await readInspection(body(bytes, step));
      expect(received.result.answer).toBe(verification.result.answer);
      expect(received.durations?.retrieve).toBe(7.3);
    }
  });
  it.each([
    [encode(trace) + encode(verification)],
    [encode(verification) + encode(done)],
    [encode(trace) + encode({ type: "future" })],
    [encode(trace) + encode(verification) + encode(done) + encode(done)],
    [
      encode(trace) +
        encode({ type: "error", code: "INTERNAL_ERROR", message: "error" }),
    ],
    [encode(trace) + "data: {"],
    [
      encode(trace) +
        encode({ type: "verification", result: { status: "fabricated" } }),
    ],
    [encode(trace) + encode(verification) + encode({})],
  ])("rejects incomplete or invalid data %#", async (payload) => {
    await expect(readInspection(body(payload))).rejects.toThrow();
  });
});
