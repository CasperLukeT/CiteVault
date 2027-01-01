import { z } from "zod";
import { editionOn, historyFor } from "./policy-date";
import { verifyFigures } from "./figures";
import { validateRule } from "./policy-rules";
import {
  readInspection,
  Interrupted,
  type Inspection,
  type Progress,
  type SearchTrace,
} from "./stream";
import examples from "@/data/scenarios.json";
import {
  zAnswer,
  zCapabilities,
  zReview,
  zDemoSession,
  zDocument,
  zEvidence,
  zPersona,
  zQuestion,
  zSearchTrace,
} from "./generated/zod.gen";

export type Policy = z.output<typeof zDocument>;
export type Persona = z.output<typeof zPersona>;
export type RequestPayload = z.output<typeof zQuestion>;
export type Answer = z.output<typeof zAnswer>;
export type Evidence = z.output<typeof zEvidence>;

export const replay = process.env.NEXT_PUBLIC_REPLAY === "1";
export const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
export const api = basePath + "/api/v1";

export const departments = {
  hr: "Human resources",
  it: "IT",
  security: "Security",
  finance: "Finance",
  engineering: "Engineering",
} satisfies Record<Policy["department"], string>;

export const people = {
  employee: "Employee",
  manager: "Manager",
  hr_security: "HR & Security",
} satisfies Record<Persona, string>;

const scenario = z.object({
  slug: z.string(),
  label: z.string(),
  request: zQuestion,
});

export const scenarios = z.array(scenario).nonempty().parse(examples);
export type Scenario = z.output<typeof scenario> & { external?: string };

export function findScenario(slug: string): Scenario {
  const match = scenarios.find((s) => s.slug === slug);
  if (!match) throw new Error("Unknown demonstration");
  return match;
}

const recording = z.object({
  request: zQuestion,
  result: zAnswer,
  trace: zSearchTrace,
  review: zReview.nullish(),
});
const replayData = z.object({
  persona: zPersona,
  documents: z.array(zDocument),
  scenarios: z.record(z.string(), recording),
});
export type Recording = z.output<typeof replayData> & {
  live?: boolean;
  upload?: boolean;
  uploadEmbeddings?: boolean;
};

async function send(
  url: string,
  signal: AbortSignal,
  payload?: RequestPayload | { persona: Persona },
  expected?: Persona,
  external = false,
): Promise<Response> {
  // React can subscribe, unsubscribe, then subscribe again in one turn.
  // Drop the abandoned query before it can create a session or use search quota.
  await Promise.resolve();
  signal.throwIfAborted();
  const headers = new Headers();
  if (external) headers.set("X-CiteVault-External-Processing", "allow");
  if (expected) headers.set("X-CiteVault-Expected-Persona", expected);
  const options: RequestInit = { cache: "no-store", signal, headers };
  if (payload) {
    options.method = "POST";
    headers.set("Content-Type", "application/json");
    options.body = JSON.stringify(payload);
  }
  const response = await fetch(url, options);
  if (response.status === 401 || response.status === 409)
    throw new SessionChanged();
  if (response.status === 429) {
    const wait = Number(response.headers.get("Retry-After"));
    if (Number.isInteger(wait) && wait > 0 && wait <= 60)
      throw new Interrupted(
        "Too many searches. Try again in " +
          wait +
          (wait === 1 ? " second." : " seconds."),
      );
    throw new Interrupted(
      external
        ? "The daily limit for live searches has been reached."
        : "Search is busy. Please try again shortly.",
    );
  }
  if (external && !response.ok)
    throw new Interrupted(
      "Live search is unavailable. You can still search locally.",
    );
  if (!response.ok) throw new Error("Unable to load policy data.");
  return response;
}

async function json(...params: Parameters<typeof send>): Promise<unknown> {
  return (await send(...params)).json();
}

export class SessionChanged extends Error {}

export class LibraryChanged extends Interrupted {
  constructor() {
    super(
      "A source does not match your policy library. Check the latest editions.",
    );
  }
}

const access = { employee: 0, manager: 1, hr_security: 2 } satisfies Record<
  Persona,
  number
>;
function validateLibrary(library: Recording, persona: Persona): Recording {
  if (
    library.persona !== persona ||
    !library.documents.every(
      (doc) =>
        access[doc.min_role] <= access[persona] &&
        (doc.status === "active" || doc.status === "superseded"),
    )
  ) {
    throw new Error("Unexpected library for this persona.");
  }
  return library;
}

export async function openLibrary(
  persona: Persona,
  signal: AbortSignal,
): Promise<Recording> {
  if (replay) {
    const data = await json(basePath + "/demo/" + persona + ".json", signal);
    try {
      // Check the whole persona bundle before it enters the cache. Retrying
      // a rejected bundle must fetch fresh bytes, not reuse the bad answer.
      const snapshot = validateLibrary(replayData.parse(data), persona);
      for (const example of scenarios) {
        replayAnswer(snapshot, example);
        if (example.request.scope?.mode === "compare")
          replayAnswer(snapshot, {
            ...example,
            request: { ...example.request, omit_earlier_evidence: true },
          });
      }
      return snapshot;
    } catch {
      throw new Interrupted(
        "The recorded answers failed their evidence checks.",
      );
    }
  }
  const session = zDemoSession.parse(
    await json(api + "/demo/session", signal, { persona }),
  );
  if (session.persona !== persona) throw new Error("Unexpected session.");
  const capabilities = zCapabilities.parse(
    await json(api + "/demo/capabilities", signal, undefined, persona),
  );
  return refreshLibrary(
    {
      persona,
      documents: [],
      scenarios: {},
      live: capabilities.live,
      upload: capabilities.upload && persona === "hr_security",
      uploadEmbeddings: capabilities.upload_embeddings,
    },
    signal,
  );
}

export async function refreshLibrary(
  library: Recording,
  signal: AbortSignal,
): Promise<Recording> {
  const persona = library.persona;
  const docs = z
    .array(zDocument)
    .parse(
      await json(
        api + "/documents?include_superseded=true",
        signal,
        undefined,
        persona,
      ),
    );
  return validateLibrary({ ...library, documents: docs }, persona);
}

function scopeKey(payload: RequestPayload): string {
  const scope = payload.scope;
  switch (scope?.mode) {
    case "compare":
      return [scope.mode, scope.family, scope.earlier, scope.later].join("/");
    case "version":
      return [
        scope.mode,
        scope.family,
        scope.version,
        scope.effective_on ?? "",
      ].join("/");
    default:
      return "current/" + (scope?.family ?? "");
  }
}

function validateTrace(
  library: Recording,
  request: RequestPayload,
  trace: SearchTrace,
) {
  const { scope } = request;
  const expected =
    scope?.mode === "compare"
      ? [scope.earlier, scope.later]
      : [scope?.mode === "version" ? scope.version : null];
  if (
    trace.persona !== library.persona ||
    trace.ranking.length !== expected.length
  )
    throw new Error("Unexpected search scope.");
  const documents = new Map(library.documents.map((doc) => [doc.id, doc]));
  if (
    scope?.mode === "version" &&
    scope.effective_on &&
    trace.ranking.some((r) => r.passages.length)
  ) {
    const period = editionOn(
      historyFor(library.documents, scope.family),
      scope.effective_on,
    );
    if (period?.doc.version !== scope.version) throw new LibraryChanged();
  }
  const context = new Map<string, Evidence["source"]>();
  for (const [index, branch] of trace.ranking.entries()) {
    const omitted = index === 0 && request.omit_earlier_evidence;
    if (
      branch.version !== expected[index] ||
      branch.omitted !== omitted ||
      (omitted && branch.passages.length)
    ) {
      throw new Error("Unexpected edition in search.");
    }
    for (const {
      source,
      selected,
      window: part,
      rerank_score,
      rerank_rank,
    } of branch.passages) {
      if (
        part &&
        (rerank_score === null ||
          rerank_rank === null ||
          part.index > part.count ||
          part.start >= part.end ||
          part.end > Array.from(source.content).length)
      ) {
        throw new Error("The ranked text does not match the passage.");
      }
      const doc = source.document;
      const item = documents.get(doc.id);
      if (!item || JSON.stringify(item) !== JSON.stringify(doc))
        throw new LibraryChanged();
      if (
        (scope?.family && doc.family !== scope.family) ||
        (branch.version === null
          ? doc.status !== "active"
          : doc.version !== branch.version)
      ) {
        throw new Error("The passage does not belong to this edition.");
      }
      if (selected) context.set(source.passage_id, source);
    }
  }
  return context;
}

function validateInspection(
  library: Recording,
  request: RequestPayload,
  inspection: Inspection,
): Inspection {
  const { trace, result, review } = inspection;
  const context = validateTrace(library, request, trace);
  const check = review?.verification;
  const submitted = review?.submitted_sources ?? [];
  if (
    Boolean(check) !== Boolean(review?.response) ||
    Boolean(review?.response) !== Boolean(submitted.length) ||
    submitted.some((id) => !context.has(id)) ||
    new Set(submitted).size !== submitted.length
  )
    throw new Error("Unexpected model evidence.");
  for (const { source, excerpt } of [
    ...result.evidence,
    ...(check?.answer.evidence ?? []),
  ]) {
    if (
      excerpt != null &&
      (result.status !== "linked" ||
        result.evidence.length !== 1 ||
        review?.response ||
        review?.answer_origin !== "extraction" ||
        review.evidence_rule ||
        source.kind !== "paragraph" ||
        result.answer !== source.content + " [1]" ||
        source.content.indexOf(excerpt) !==
          source.content.lastIndexOf(excerpt) ||
        !source.content.split(/(?<=[?!.])\s+/).includes(excerpt) ||
        !trace.ranking.some((b) =>
          b.passages.some(
            (p) =>
              p.selected &&
              p.window &&
              p.source.passage_id === source.passage_id,
          ),
        ))
    )
      throw new Error("The excerpt does not belong to this citation.");
    const hit = context.get(source.passage_id);
    if (
      !hit ||
      JSON.stringify(hit.document) !== JSON.stringify(source.document) ||
      hit.section_id !== source.section_id ||
      hit.section_path !== source.section_path ||
      hit.heading !== source.heading ||
      hit.kind !== source.kind ||
      hit.ordinal !== source.ordinal ||
      hit.content !== source.content ||
      hit.page !== source.page ||
      JSON.stringify(hit.bounds) !== JSON.stringify(source.bounds)
    ) {
      throw new Error("The citation does not match the selected evidence.");
    }
  }
  verifyFigures(result, request);
  validateRule(inspection, request);
  if (check) verifyFigures(check.answer, request);
  for (const claim of check?.claims ?? []) {
    const cited = check?.answer.evidence[claim.citation - 1];
    if (
      !cited ||
      cited.index !== claim.citation ||
      submitted[claim.source_slot - 1] !== cited.source.passage_id ||
      !cited.source.content.includes(claim.quote) ||
      (claim.support === "table" && claim.statement !== cited.source.content)
    )
      throw new Error("A model claim does not match the cited passage.");
  }
  if (
    review?.answer_origin === "model" &&
    JSON.stringify(result) !== JSON.stringify(check?.answer)
  )
    throw new Error("Unexpected answer text.");
  return inspection;
}

export function replayAnswer(
  library: Recording,
  selection: Scenario,
): Inspection {
  const key =
    selection.slug +
    (selection.request.omit_earlier_evidence ? "-partial" : "");
  const entry = library.scenarios[key];
  if (
    !entry ||
    selection.external ||
    entry.review?.response?.mode === "live" ||
    entry.trace.embedding === "live" ||
    entry.request.question !== selection.request.question ||
    entry.request.omit_earlier_evidence !==
      selection.request.omit_earlier_evidence ||
    scopeKey(entry.request) !== scopeKey(selection.request)
  ) {
    throw new Error("The recorded query does not match these filters.");
  }
  return validateInspection(library, selection.request, entry);
}

export async function ask(
  library: Recording,
  selection: Scenario,
  signal: AbortSignal,
  progress?: (value: Progress) => void,
): Promise<Inspection> {
  if (replay) return replayAnswer(library, selection);
  const external = !!selection.external;
  if (external && (!library.live || selection.slug !== "custom"))
    throw new Error("External search is disabled.");
  const response = await send(
    api + "/query/stream" + (external ? "?live=true" : ""),
    signal,
    selection.request,
    library.persona,
    external,
  );
  if (
    !response.body ||
    !response.headers.get("content-type")?.startsWith("text/event-stream")
  )
    throw new Error("No search stream.");
  try {
    const value = await readInspection(
      response.body,
      (p) => {
        if (!signal.aborted) progress?.(p);
      },
      (trace) => validateTrace(library, selection.request, trace),
    );
    if (
      !external &&
      (value.review?.response?.mode === "live" ||
        value.trace.embedding === "live")
    )
      throw new Error("Unexpected provider.");
    return validateInspection(library, selection.request, value);
  } catch (error) {
    if (error instanceof Interrupted || signal.aborted) throw error;
    throw new Interrupted(
      "The answer could not be verified. No draft was saved.",
    );
  }
}

export function fileUrl(doc: Policy): string {
  return replay
    ? basePath +
        "/demo/" +
        doc.id +
        (doc.source_type === "pdf" ? ".pdf" : ".md")
    : api + "/documents/" + doc.id + "/file";
}

export async function fetchSource(
  doc: Policy,
  signal: AbortSignal,
): Promise<ArrayBuffer> {
  const response = await fetch(fileUrl(doc), { signal, cache: "no-store" });
  if (!response.ok) throw new Error("Missing file.");
  const content = await response.arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", content));
  const hash = Array.from(digest, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  if (hash !== doc.file_sha256)
    throw new Error("This is not the cited edition.");
  return content;
}

export function effectiveDate(doc: Policy) {
  return displayDate(doc.effective_from);
}

export function displayDate(iso: string) {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(iso));
}
