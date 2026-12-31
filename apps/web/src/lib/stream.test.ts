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
