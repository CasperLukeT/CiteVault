import { z } from "zod";
import {
  zImportStatus,
  zRequestProblem,
  zSubmission,
} from "./generated/zod.gen";
import { api, replay, SessionChanged } from "./policy";

export type Job = z.output<typeof zImportStatus>;
export type Submission = z.output<typeof zSubmission>;
export type FileKind = Submission["source_type"];
export type Upload = { file: File; submission: Submission };
export const importsKey = ["imports", "hr_security"] as const;
const headers = { "X-CiteVault-Expected-Persona": "hr_security" };

export function pendingImport(job: Job) {
  return job.state === "queued" || job.state === "running";
}

export class UploadError extends Error {}

export function fileKind(file: Pick<File, "name" | "size">): FileKind {
  const type = file.name.split(".").at(-1)?.toLowerCase();
  if (!file.size) throw new UploadError("Choose a file that contains text.");
  if (type === "pdf") {
    if (file.size > 10 * 1024 * 1024)
      throw new UploadError("PDF files must be 10 MiB or smaller.");
    return "pdf";
  }
  if (type === "md" || type === "markdown") {
    if (file.size > 1024 * 1024)
      throw new UploadError("Markdown files must be 1 MiB or smaller.");
    return "markdown";
  }
  throw new UploadError("Choose a PDF or Markdown file.");
}

export function importError(value: unknown) {
  if (value instanceof SessionChanged)
    return "Your session changed. Reload the page and select HR & Security.";
  if (value instanceof UploadError) return value.message;
  return "Could not confirm the import. Check recent imports before trying again.";
}

export async function activity(signal: AbortSignal): Promise<Job[]> {
  if (replay) throw new UploadError("This library is read only.");
  const response = await fetch(api + "/imports", {
    headers,
    signal,
    cache: "no-store",
  });
  if (response.status === 401 || response.status === 409)
    throw new SessionChanged();
  if (!response.ok) throw new UploadError("Recent imports are unavailable.");
  return z.array(zImportStatus).parse(await response.json());
}

export async function submitFile({ file, submission }: Upload): Promise<Job> {
  if (replay) throw new UploadError("This library is read only.");
  const meta = zSubmission.parse(submission);
  if (fileKind(file) !== meta.source_type)
    throw new UploadError("Check the selected file type.");
  const body = new FormData();
  body.append("metadata", JSON.stringify(meta));
  body.append(
    "file",
    file,
    meta.source_type === "pdf" ? "policy.pdf" : "policy.md",
  );
  const response = await fetch(api + "/documents", {
    method: "POST",
    body,
    signal: AbortSignal.timeout(60000),
    cache: "no-store",
    headers: {
      ...headers,
      "X-CiteVault-Upload": "confirm",
      ...(meta.embed_requested
        ? { "X-CiteVault-External-Processing": "allow" }
        : {}),
    },
  });
  if (response.status === 401) throw new SessionChanged();
  if (response.status === 409) {
    const parsed = zRequestProblem.safeParse(await response.json());
    if (parsed.success && parsed.data.detail.includes("session"))
      throw new SessionChanged();
    throw new UploadError(
      parsed.success
        ? parsed.data.detail
        : "This file conflicts with a previous import.",
    );
  }
  if (response.status === 403)
    throw new UploadError(
      "Select HR & Security on a local workspace with imports enabled.",
    );
  if (response.status === 413)
    throw new UploadError("Use a PDF up to 10 MiB or Markdown up to 1 MiB.");
  if (response.status === 422)
    throw new UploadError(
      "Check the document details. Use UTF-8 Markdown or an unencrypted PDF with up to 40 pages.",
    );
  if (!response.ok)
    throw new UploadError(
      "We couldn’t confirm the import. Retry with the same file to avoid duplicates.",
    );
  const job = zImportStatus.parse(await response.json());
  if (
    job.id !== meta.request_id ||
    job.family !== meta.target.family ||
    job.embed_requested !== meta.embed_requested
  )
    throw new UploadError(
      "This status belongs to a different request. Check recent imports.",
    );
  return job;
}
