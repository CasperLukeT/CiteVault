"use client";

import { useRef, useState, type FormEvent } from "react";
import { useModal } from "@/lib/dialog";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CircleAlert,
  Clock3,
  FilePlus2,
  FileText,
  History,
  LockKeyhole,
  Plus,
  RotateCcw,
  Upload,
  X,
} from "lucide-react";
import { zDepartment, zPersona, zSubmission } from "@/lib/generated/zod.gen";
import { departments, type Policy, type Recording } from "@/lib/policy";
import {
  fileKind,
  importError,
  importsKey,
  pendingImport,
  submitFile,
  UploadError,
  type Job,
  type Submission,
} from "@/lib/imports";
import type { ImportActivity } from "./workspace";
import "./imports.css";

const access = {
  employee: "All employees",
  manager: "Managers and HR",
  hr_security: "HR & Security only",
};
// PostgreSQL checks the effective date in UTC, including around local midnight.
const currentDay = () => new Date().toISOString().slice(0, 10);

interface Props {
  library: Recording;
  activity: ImportActivity;
  openFile: (doc: Policy) => void;
}

const stages = {
  waiting: "Queued",
  reading: "Reading document",
  embedding: "Indexing passages",
  publishing: "Publishing",
  done: "Published",
  failed: "Needs attention",
};
const explanation = {
  invalid_document:
    "We couldn’t read every section. Use selectable text, short headings and simple tables with a header row.",
  embedding_disabled:
    "Search by meaning is off on this server. Submit a replacement with local text search.",
  provider_unavailable:
    "Gemini could not prepare every passage for search. Retry with local text search.",
  parse_timeout: "The parser ran out of time. Try a shorter document.",
  lease_expired:
    "Processing stopped before publication. Add a replacement to try again.",
  write_failed: "The database did not finish saving the new edition.",
  internal_error: "We couldn’t finish importing this document.",
};

function ImportRow({
  job,
  doc,
  replace,
  openFile,
}: {
  job: Job;
  doc: Policy | undefined;
  replace: () => void;
  openFile: Props["openFile"];
}) {
  const pending = pendingImport(job);
  const label =
    doc?.status === "superseded"
      ? "Superseded"
      : job.state === "obsolete"
        ? "Outdated"
        : job.state === "queued" && job.attempts
          ? "Retry scheduled"
          : stages[job.stage];
  const stamp = new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(job.updated_at));
  const Icon =
    job.state === "succeeded" ? Check : pending ? Clock3 : CircleAlert;
  return (
    <li
      className="import-row"
      data-state={doc?.status === "superseded" ? "superseded" : job.state}
    >
      <div className="import-row-heading">
        <strong>
          {job.title} <span>v{job.version}</span>
        </strong>
        <span className="import-state">
          <Icon size={14} />
          {label}
        </span>
      </div>
      <p>
        {access[job.min_role]} · <time dateTime={job.updated_at}>{stamp}</time>
      </p>
      {pending && (
        <>
          <progress
            value={job.progress}
            max={100}
            aria-label={"Import progress for " + job.title}
          />
          <p>
            {job.state === "queued" && !job.attempts
              ? "Waiting to process this file. You can close this window."
              : "Attempt " +
                job.attempts +
                " of " +
                job.max_attempts +
                " · " +
                job.progress +
                "%"}
          </p>
        </>
      )}
      {job.state === "obsolete" && (
        <p>A newer policy was already active. The library kept that edition.</p>
      )}
      {job.problem && <p>{explanation[job.problem]}</p>}
      {job.state === "failed" && (
        <button className="text-link" onClick={replace}>
          <FilePlus2 size={15} />
          Add replacement
        </button>
      )}
      {job.state === "succeeded" && (
        <div className="import-result">
          <span>
            {job.vector_count
              ? job.vector_count + " indexed passages"
              : "Local text search"}
          </span>
          {doc ? (
            <button className="text-link" onClick={() => openFile(doc)}>
              Open file <ArrowUpRight size={15} />
            </button>
          ) : (
            <span>Updating library…</span>
          )}
        </div>
      )}
    </li>
  );
}

function Recent({
  library,
  activity,
  openFile,
  replace,
}: Props & { replace: (job: Job) => void }) {
  return (
    <section className="imports-body">
      <h2>Recent imports</h2>
      <p>
        Up to 25 submissions. The current policy stays available while a new
        version is being prepared.
      </p>
      {activity.error && (
        <div role="alert" className="import-warning">
          {importError(activity.error)}
          <button className="text-link" onClick={activity.retry}>
            <RotateCcw size={14} />
            Refresh
          </button>
        </div>
      )}
      {activity.loading ? (
        <p role="status">Checking imports…</p>
      ) : !activity.jobs.length && !activity.error ? (
        <div className="imports-none">
          <History size={22} />
          No documents submitted yet.
        </div>
      ) : (
        <ol
          aria-live="polite"
          aria-relevant="additions text"
          className="import-list"
        >
          {activity.jobs.map((job) => (
            <ImportRow
              key={job.id}
              doc={library.documents.find((d) => d.id === job.document_id)}
              job={job}
              replace={() => replace(job)}
              openFile={openFile}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

function FilePicker({
  file,
  select,
}: {
  file: File | undefined;
  select: (file: File | undefined) => void;
}) {
  const [drag, setDrag] = useState(false);
  return (
    <label
      className="import-file"
      data-active={drag || !!file}
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        select(e.dataTransfer.files[0]);
      }}
    >
      <input
        type="file"
        aria-label="Policy file"
        accept=".pdf,.md,.markdown"
        onChange={(event) => {
          select(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      <span className="file-icon">
        {file ? <FileText size={20} /> : <Upload size={19} />}
      </span>
      <span>
        {file ? (
          <>
            <strong>{file.name}</strong>
            <small>
              {Math.max(1, Math.ceil(file.size / 1024))} KiB · Choose another
              file
            </small>
          </>
        ) : (
          <>
            <strong>Choose a PDF or Markdown file</strong>
            <small>PDF up to 10 MiB and 40 pages · Markdown up to 1 MiB</small>
          </>
        )}
      </span>
    </label>
  );
}

function AddPolicy({
  library,
  activity,
  target,
  done,
}: Pick<Props, "library" | "activity"> & { target: string; done: () => void }) {
  const client = useQueryClient();
  const [mode, setMode] = useState<"new" | "edition">(
    target ? "edition" : "new",
  );
  const [family, setFamily] = useState(target);
  const [file, setFile] = useState<File>();
  const [error, setError] = useState("");
  const [allow, setAllow] = useState(false);
  const [code, setCode] = useState("");
  const last = useRef<{ id: string; file: File; key: string } | undefined>(
    undefined,
  );
  const active = library.documents.filter((doc) => doc.status === "active");
  const available = new Map<string, Policy | Job>(
    active.map((doc) => [doc.family, doc]),
  );
  for (const entry of activity.jobs)
    if (!available.has(entry.family)) available.set(entry.family, entry);
  const base = available.get(family);
  const save = useMutation({
    mutationFn: submitFile,
    onSuccess: (job) => {
      client.setQueryData<Job[]>(importsKey, (old = []) =>
        [job, ...old.filter((j) => j.id !== job.id)].slice(0, 25),
      );
      void client.invalidateQueries({ queryKey: importsKey });
      done();
    },
    onError: (reason) => {
      setAllow(false);
      setError(importError(reason));
    },
  });
  const busy = save.isPending;
  function select(next: File | undefined) {
    setError("");
    setAllow(false);
    if (next)
      try {
        fileKind(next);
      } catch (reason) {
        setError(importError(reason));
        setFile(undefined);
        return;
      }
    setFile(next);
  }
  function changeMode(value: "new" | "edition") {
    setMode(value);
    setAllow(false);
    setError("");
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    try {
      if (!file) throw new UploadError("Choose a policy file to continue.");
      if (mode === "new" && active.some((doc) => doc.code === code))
        throw new UploadError(
          "This code is already in use. Choose New version to update an existing policy.",
        );
      if (mode === "edition" && !base)
        throw new UploadError("Choose the policy to update.");
      const fields = new FormData(event.currentTarget);
      const submission: Omit<Submission, "request_id"> = {
        source_type: fileKind(file),
        effective_from: String(fields.get("effective")),
        embed_requested: Boolean(library.uploadEmbeddings && allow),
        target:
          mode === "new"
            ? {
                mode: "new",
                family: code.toLowerCase(),
                code,
                title: String(fields.get("title")).trim(),
                department: zDepartment.parse(fields.get("department")),
                min_role: zPersona.parse(fields.get("audience")),
              }
            : { mode: "edition", family },
      };
      const key = JSON.stringify(submission);
      if (
        !last.current ||
        last.current.key !== key ||
        last.current.file !== file
      )
        last.current = { file, key, id: crypto.randomUUID() };
      const checked = zSubmission.safeParse({
        ...submission,
        request_id: last.current.id,
      });
      if (!checked.success)
        throw new UploadError(
          "Check the policy title, code and effective date.",
        );
      save.mutate({ submission: checked.data, file });
    } catch (reason) {
      setError(importError(reason));
    }
  }
  return (
    <form onSubmit={submit} className="import-form" aria-busy={busy}>
      <fieldset className="imports-body" disabled={busy}>
        <h2>Add a policy file</h2>
        <p>
          Use fictional data only. Check the effective date and who can read the
          policy. Published files join your local library.
        </p>
        <div className="import-mode" role="group" aria-label="What to import">
          <button
            type="button"
            aria-pressed={mode === "new"}
            onClick={() => changeMode("new")}
          >
            New policy
          </button>
          <button
            type="button"
            aria-pressed={mode === "edition"}
            onClick={() => changeMode("edition")}
          >
            New version
          </button>
        </div>
        <FilePicker file={file} select={select} />
        <div className="import-fields">
          {mode === "new" ? (
            <>
              <label className="wide-field">
                Policy title
                <input
                  required
                  maxLength={160}
                  name="title"
                  placeholder="Learning budget"
                />
              </label>
              <label>
                Policy code
                <input
                  required
                  placeholder="HR-204"
                  title="Use 2 to 6 letters, a hyphen and 2 to 6 digits."
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  pattern="[A-Z]{2,6}-[0-9]{2,6}"
                  maxLength={13}
                  spellCheck={false}
                />
              </label>
              <label>
                Department
                <select name="department">
                  {zDepartment.options.map((d) => (
                    <option key={d} value={d}>
                      {departments[d]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Who can read it
                <select required name="audience" defaultValue="">
                  <option value="" disabled>
                    Choose access
                  </option>
                  {zPersona.options.map((role) => (
                    <option value={role} key={role}>
                      {access[role]}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : (
            <>
              <label className="wide-field">
                Policy to update
                <select
                  required
                  value={family}
                  onChange={(e) => setFamily(e.target.value)}
                >
                  <option value="">Choose a policy</option>
                  {[...available].map(([key, doc]) => (
                    <option key={key} value={key}>
                      {doc.title} · v{doc.version}
                      {"code" in doc ? "" : " (draft)"}
                    </option>
                  ))}
                </select>
              </label>
              {base && (
                <div className="inheritance wide-field">
                  <LockKeyhole size={15} />
                  <div>
                    <strong>{access[base.min_role]}</strong>
                    <p>
                      New versions keep the same access.{" "}
                      {"code" in base
                        ? "Version " +
                          base.version +
                          " remains current until publication."
                        : "Your draft is still private."}
                    </p>
                  </div>
                </div>
              )}
            </>
          )}
          <label className={mode === "edition" ? "wide-field" : ""}>
            Effective date (UTC)
            <input
              type="date"
              name="effective"
              required
              min={
                mode === "edition" && base && "effective_from" in base
                  ? base.effective_from
                  : undefined
              }
              max={currentDay()}
              defaultValue={currentDay()}
            />
          </label>
        </div>
        {library.uploadEmbeddings && (
          <label className="import-consent">
            <input
              checked={allow}
              onChange={(e) => setAllow(e.target.checked)}
              type="checkbox"
            />
            <span>
              Send the title and extracted text to Google Gemini to search by
              meaning. Google may review free-tier inputs.
            </span>
          </label>
        )}
        {error && (
          <div className="import-warning" role="alert">
            <CircleAlert size={16} /> <span>{error}</span>
          </div>
        )}
      </fieldset>
      <footer>
        <span>
          {busy
            ? "Checking file…"
            : allow
              ? "Gemini search"
              : "Local text search"}
        </span>
        <button type="submit" className="import-primary" disabled={busy}>
          {busy ? "Submitting…" : "Submit for import"}
          <ArrowRight size={16} />
        </button>
      </footer>
    </form>
  );
}

export default function Imports(props: Props) {
  const { activity } = props;
  const dialog = useModal();
  const [history, setHistory] = useState(() =>
    activity.jobs.some(pendingImport),
  );
  const [target, setTarget] = useState("");
  const [formKey, setFormKey] = useState(0);
  function go(recent: boolean, family?: string) {
    if (family !== undefined) {
      setTarget(family);
      setFormKey((key) => key + 1);
    }
    setHistory(recent);
    dialog.current?.scrollTo(0, 0);
    if (recent) activity.retry();
  }
  return (
    <dialog
      ref={dialog}
      onCancel={activity.close}
      className="imports-dialog"
      aria-label="Policy imports"
    >
      <header>
        <span>
          <FilePlus2 size={17} />
          Policy imports
        </span>
        <button className="text-link" onClick={() => go(!history)}>
          {history ? (
            <>
              <Plus size={15} />
              Add file
            </>
          ) : (
            <>
              <History size={15} />
              Recent imports
            </>
          )}
        </button>
        <button
          className="icon"
          aria-label="Close imports"
          onClick={activity.close}
        >
          <X size={20} />
        </button>
      </header>
      {history && (
        <Recent {...props} replace={(job) => go(false, job.family)} />
      )}
      <div hidden={history}>
        <AddPolicy
          key={formKey}
          library={props.library}
          activity={activity}
          target={target}
          done={() => go(true, "")}
        />
      </div>
    </dialog>
  );
}
