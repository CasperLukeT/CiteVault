import { z } from "zod";
import {
  zStreamEvent,
  zStepEvent,
  zAnswer,
  zSearchTrace,
} from "./generated/zod.gen";

export type SearchTrace = z.output<typeof zSearchTrace>;
type SearchEvent = z.output<typeof zStreamEvent>;
type Step = z.output<typeof zStepEvent>;
export type Durations = Partial<Record<Step["node"], number>>;
export type Inspection = {
  result: z.output<typeof zAnswer>;
  trace: SearchTrace;
  durations?: Durations;
};

const frameLimit = 1_500_000;
const boundary = /\r?\n\r?\n/;

function parseFrame(block: string): SearchEvent | undefined {
  const lines = block.split(/\r?\n/).filter((line) => line.startsWith("data:"));
  if (!lines.length) return;
  const data = lines.map((line) => line.slice(5).replace(/^ /, "")).join("\n");
  const raw: unknown = JSON.parse(data);
  z.object({ type: z.string() }).parse(raw);
  return zStreamEvent.parse(raw);
}

// The HTTP client can split a UTF-8 character, JSON value or SSE separator at any byte.
export async function* readEvents(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<SearchEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      let match = boundary.exec(pending);
      while (match) {
        if (match.index > frameLimit)
          throw new Error("Oversized search event.");
        const event = parseFrame(pending.slice(0, match.index));
        pending = pending.slice(match.index + match[0].length);
        if (event) yield event;
        match = boundary.exec(pending);
      }
      if (pending.length > frameLimit)
        throw new Error("Oversized search event.");
      if (done) break;
    }
    if (pending.trim()) throw new Error("Incomplete search event.");
  } finally {
    try {
      await reader.cancel();
    } finally {
      reader.releaseLock();
    }
  }
}

export async function readInspection(
  body: ReadableStream<Uint8Array>,
): Promise<Inspection> {
  let trace: SearchTrace | undefined;
  let result: Inspection["result"] | undefined;
  const durations: Durations = {};
  let done = false;
  for await (const event of readEvents(body)) {
    if (done) throw new Error("Unexpected data after the final event.");
    switch (event.type) {
      case "step":
        if (event.status === "completed" && event.latency_ms != null)
          durations[event.node] = event.latency_ms;
        break;
      case "trace":
        if (trace || result) throw new Error("Unexpected retrieval trace.");
        trace = event.trace;
        break;
      case "verification":
        if (!trace || result) throw new Error("Unexpected verification.");
        result = event.result;
        break;
      case "error":
        throw new Error("Search was interrupted.");
      case "done":
        done = true;
        break;
    }
  }
  if (!done || !trace || !result) throw new Error("Missing query result.");
  return { trace, result, durations };
}
