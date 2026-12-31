import { z } from "zod";
import {
  zStreamEvent,
  zStepEvent,
  zAnswer,
  zSearchTrace,
  zReview,
} from "./generated/zod.gen";

export type SearchTrace = z.output<typeof zSearchTrace>;
type SearchEvent = z.output<typeof zStreamEvent>;
type Step = z.output<typeof zStepEvent>;
export type Durations = Partial<Record<Step["node"], number>>;
export type Inspection = {
  result: z.output<typeof zAnswer>;
  trace: SearchTrace;
  traceId?: string | undefined;
  review?: z.output<typeof zReview> | null | undefined;
  durations?: Durations;
};

export type Progress = { phase: Step["node"]; claims: string[] };
export class Interrupted extends Error {}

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
  progress?: (event: Progress) => void,
  validate?: (trace: SearchTrace) => void,
): Promise<Inspection> {
  let trace: SearchTrace | undefined;
  let traceId: string | undefined;
  let result: Inspection["result"] | undefined;
  let review: Inspection["review"];
  let sources: string[] | undefined;
  const claims: string[] = [];
  const durations: Durations = {};
  let done = false;
  for await (const event of readEvents(body)) {
    if (done) throw new Error("Unexpected data after the final event.");
    if (result && event.type !== "done")
      throw new Error("Unexpected data after verification.");
    switch (event.type) {
      case "step":
        if (event.status === "completed" && event.latency_ms != null)
          durations[event.node] =
            (durations[event.node] ?? 0) + event.latency_ms;
        if (event.status === "started")
          progress?.({ phase: event.node, claims: [...claims] });
        break;
      case "trace":
        if (trace || result) throw new Error("Unexpected retrieval trace.");
        validate?.(event.trace);
        trace = event.trace;
        traceId = event.trace_id ?? undefined;
        break;
      case "sources": {
        if (
          !trace ||
          sources ||
          !event.passages.length ||
          new Set(event.passages).size !== event.passages.length
        )
          throw new Error("Unexpected model sources.");
        const selected = new Set(
          trace.ranking.flatMap((branch) =>
            branch.passages
              .filter((hit) => hit.selected)
              .map((hit) => hit.source.passage_id),
          ),
        );
        if (!event.passages.every((id) => selected.has(id)))
          throw new Error("Unknown model passage.");
        sources = event.passages;
        break;
      }
      case "token":
        if (
          !sources ||
          !sources[event.source_slot - 1] ||
          claims.length >= 6 ||
          event.delta.length > 700 ||
          !event.delta.trim()
        )
          throw new Error("Invalid preview claim.");
        claims.push(event.delta);
        progress?.({ phase: "generate", claims: [...claims] });
        break;
      case "verification":
        if (!trace || result) throw new Error("Unexpected verification.");
        review = event.review;
        if (
          Boolean(sources) !== Boolean(review?.response) ||
          JSON.stringify(sources ?? []) !==
            JSON.stringify(review?.submitted_sources ?? [])
        )
          throw new Error("The recorded source order changed.");
        result = event.result;
        break;
      case "error":
        throw new Interrupted(
          event.code === "RATE_LIMITED"
            ? "Gemini quota reached. Try offline search or come back later."
            : event.code === "PROVIDER_UNAVAILABLE"
              ? "Gemini could not finish this answer. Offline search is available."
              : "The answer was interrupted before verification.",
        );
      case "done":
        done = true;
        break;
    }
  }
  if (!done || !trace || !result)
    throw new Interrupted(
      "The connection closed before the answer was confirmed.",
    );
  return { trace, traceId, result, review, durations };
}
