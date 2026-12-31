import { z } from "zod";
import { readInspection, type Inspection } from "./stream";
import examples from "@/data/scenarios.json";
import {
  zAnswer,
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
const api = basePath + "/api/v1";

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
export type Scenario = z.output<typeof scenario>;

export function findScenario(slug: string): Scenario {
  const match = scenarios.find((s) => s.slug === slug);
  if (!match) throw new Error("Unknown demonstration");
  return match;
}

const recording = z.object({
  request: zQuestion,
  result: zAnswer,
  trace: zSearchTrace,
});
const replayData = z.object({
  persona: zPersona,
  documents: z.array(zDocument),
  scenarios: z.record(z.string(), recording),
});
export type Recording = z.output<typeof replayData>;

async function send(
  url: string,
  signal: AbortSignal,
  payload?: RequestPayload | { persona: Persona },
  expected?: Persona,
): Promise<Response> {
  const headers = new Headers();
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
  if (!response.ok) throw new Error("Unable to load policy data.");
  return response;
}

async function json(...params: Parameters<typeof send>): Promise<unknown> {
  return (await send(...params)).json();
}

export class SessionChanged extends Error {}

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
    const snapshot = replayData.parse(
      await json(basePath + "/demo/" + persona + ".json", signal),
    );
    return validateLibrary(snapshot, persona);
  }
  const session = zDemoSession.parse(
    await json(api + "/demo/session", signal, { persona }),
  );
  if (session.persona !== persona) throw new Error("Unexpected session.");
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
  return validateLibrary({ persona, documents: docs, scenarios: {} }, persona);
}

function scopeKey(payload: RequestPayload): string {
  const scope = payload.scope;
  switch (scope?.mode) {
    case "compare":
      return [scope.mode, scope.family, scope.earlier, scope.later].join("/");
    case "version":
      return [scope.mode, scope.family, scope.version].join("/");
    default:
      return "current/" + (scope?.family ?? "");
  }
}

function validateInspection(
  library: Recording,
  request: RequestPayload,
  inspection: Inspection,
): Inspection {
  const { trace, result } = inspection;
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
    for (const { source, selected } of branch.passages) {
      const doc = source.document;
      const item = documents.get(doc.id);
      if (
        !item ||
        JSON.stringify(item) !== JSON.stringify(doc) ||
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
  for (const { source } of result.evidence) {
    const hit = context.get(source.passage_id);
    if (
      !hit ||
      hit.document.id !== source.document.id ||
      hit.document.file_sha256 !== source.document.file_sha256 ||
      hit.content !== source.content ||
      hit.page !== source.page ||
      JSON.stringify(hit.bounds) !== JSON.stringify(source.bounds)
    ) {
      throw new Error("The citation does not match the selected evidence.");
    }
  }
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
): Promise<Inspection> {
  if (replay) return replayAnswer(library, selection);
  const response = await send(
    api + "/query/stream",
    signal,
    selection.request,
    library.persona,
  );
  if (
    !response.body ||
    !response.headers.get("content-type")?.startsWith("text/event-stream")
  )
    throw new Error("No search stream.");
  return validateInspection(
    library,
    selection.request,
    await readInspection(response.body),
  );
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
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(doc.effective_from));
}
