import { z } from "zod";
import examples from "@/data/scenarios.json";
import {
  zAnswer,
  zDemoSession,
  zDocument,
  zEvidence,
  zPersona,
  zQuestion,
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
});
const replayData = z.object({
  persona: zPersona,
  documents: z.array(zDocument),
  scenarios: z.record(z.string(), recording),
});
export type Recording = z.output<typeof replayData>;

async function json(
  url: string,
  signal: AbortSignal,
  payload?: RequestPayload | { persona: Persona },
  expected?: Persona,
): Promise<unknown> {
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
  return response.json();
}

export class SessionChanged extends Error {}

export async function openLibrary(
  persona: Persona,
  signal: AbortSignal,
): Promise<Recording> {
  if (replay) {
    const snapshot = replayData.parse(
      await json(basePath + "/demo/" + persona + ".json", signal),
    );
    if (snapshot.persona !== persona)
      throw new Error("Unexpected persona in replay.");
    return snapshot;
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
  return { persona, documents: docs, scenarios: {} };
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

export function replayAnswer(library: Recording, selection: Scenario): Answer {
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
  const valid = entry.result.evidence.every(({ source }) =>
    library.documents.some(
      (item) =>
        item.id === source.document.id &&
        item.file_sha256 === source.document.file_sha256 &&
        item.version === source.document.version,
    ),
  );
  if (!valid) throw new Error("The evidence does not belong to this edition.");
  return entry.result;
}

export async function ask(
  library: Recording,
  selection: Scenario,
  signal: AbortSignal,
): Promise<Answer> {
  if (replay) return replayAnswer(library, selection);
  return zAnswer.parse(
    await json(api + "/query", signal, selection.request, library.persona),
  );
}

export function fileUrl(doc: Policy): string {
  return replay
    ? basePath + "/demo/" + doc.id + "." + doc.source_type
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
