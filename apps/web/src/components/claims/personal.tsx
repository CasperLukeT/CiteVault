import {
  ArrowRight,
  FilePlus2,
  Files,
  Monitor,
  Search,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, useDeferredValue } from "react";
import { rank } from "@/lib/claims/archive";
import { focusTrigger } from "@/lib/dialog";
import { type Selection, focusLines } from "@/lib/claims/passage";
import { Excerpt } from "./excerpt";
import type { LocalResult } from "@/lib/claims/local-pdf";
import { Sheet } from "./sheet";
import { SourceSheet } from "./source";

function Results({ result }: { result: LocalResult }) {
  const [picked, open] = useState<Selection | null>(null);
  const [within, limit] = useState("");
  const [query, change] = useState("");
  const [count, show] = useState(12);
  const deferred = useDeferredValue(query);
  const files = useMemo(
    () => new Map(result.ready.map((s) => [s.id, s.file.name])),
    [result],
  );
  const search = useMemo(
    () =>
      rank(
        result.ready.map((row) => ({
          source: row,
          id: row.id,
          context: row.file.name.replace(/\.pdf$/i, ""),
          text: row.text,
        })),
      ),
    [result],
  );
  const rows = useMemo(
    () => search(deferred, within),
    [search, deferred, within],
  );
  return (
    <>
      <p className="cv-personal-stats">
        <Files size={19} />
        <b>
          {result.read} {result.read === 1 ? "PDF" : "PDFs"} · {result.pages}{" "}
          {result.pages === 1 ? "page" : "pages"}
        </b>{" "}
        {result.empty > 0 ? " · " + result.empty + " without text" : ""}
      </p>
      <div className="cv-filter">
        <label className="cv-search">
          <Search size={18} />
          <input
            aria-label="Search your files"
            value={query}
            type="search"
            maxLength={150}
            autoComplete="off"
            placeholder="Search your files"
            onChange={(event) => {
              change(event.target.value);
              show(12);
            }}
          />
        </label>
        <select
          aria-label="Filter your files"
          value={within}
          onChange={(e) => {
            limit(e.target.value);
            show(12);
          }}
        >
          <option value="">All your files</option>
          {Array.from(files, ([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <div className="cv-found" role="status">
        {rows.length.toLocaleString("en-US")}{" "}
        {rows.length === 1 ? "passage" : "passages"}
        {deferred ? " matching one or more keywords" : ""}
      </div>
      <div className="cv-options">
        {rows.slice(0, count).map((part, i) => (
          <button
            key={i}
            aria-haspopup="dialog"
            onClick={focusTrigger(() => open(focusLines(part, deferred)))}
          >
            <span>
              <small>
                {part.file.name} · page {part.page}
              </small>
              <span>
                <Excerpt query={deferred} text={part.text} />
              </span>
            </span>
            <ArrowRight size={17} />
          </button>
        ))}
        {!rows.length && (
          <p>No passage found. Try a word that appears in the document.</p>
        )}
        {count < rows.length && (
          <button className="cv-inline" onClick={() => show(count + 12)}>
            Show more passages
          </button>
        )}
      </div>
      {picked && <SourceSheet source={picked} close={() => open(null)} />}
    </>
  );
}

export function Personal({ close }: { close: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const [reading, update] = useState("");
  const [result, display] = useState<LocalResult | null>(null);
  const [problem, warn] = useState("");
  useEffect(
    () => () => {
      active.current?.abort();
    },
    [],
  );
  function clear() {
    active.current?.abort();
    active.current = null;
    update("");
    warn("");
    display(null);
    if (input.current) input.current.value = "";
  }
  async function pick(files: File[]) {
    if (!files.length) return;
    clear();
    const control = new AbortController();
    active.current = control;
    update("Opening the local reader…");
    try {
      const { readFiles } = await import("@/lib/claims/local-pdf");
      if (control.signal.aborted) return;
      const extracted = await readFiles(files, control.signal, (progress) => {
        if (!control.signal.aborted) update(progress);
      });
      if (!control.signal.aborted) display(extracted);
    } catch (error) {
      if (!control.signal.aborted)
        warn(
          error instanceof Error && error.message.startsWith("Choose up to")
            ? error.message
            : "Could not read the selection. Try fewer files or another PDF.",
        );
    } finally {
      if (!control.signal.aborted) update("");
    }
  }
  return (
    <Sheet title="Search your PDFs" kind="personal" close={close}>
      <p className="cv-private">
        <Monitor size={18} /> Files stay in this tab. Closing this window clears
        the selection.
      </p>
      <input
        type="file"
        accept=".pdf,application/pdf"
        aria-label="Your PDF files"
        multiple
        ref={input}
        hidden
        onChange={(e) => void pick(Array.from(e.target.files ?? []))}
      />
      {reading ? (
        <div className="cv-drop">
          <strong role="status">{reading}</strong>
          <button className="cv-inline" onClick={clear}>
            Cancel
          </button>
        </div>
      ) : (
        <>
          {problem && (
            <p role="alert" className="cv-error">
              {problem}
            </p>
          )}
          {result?.warnings.length ? (
            <div className="cv-warnings" role="status">
              {result.warnings.map((w, i) => (
                <p key={i}>{w}</p>
              ))}
            </div>
          ) : null}
          {result?.ready.length ? (
            <>
              <div className="cv-personal-controls">
                <button
                  className="cv-inline"
                  onClick={() => input.current?.click()}
                >
                  <FilePlus2 size={16} /> Choose another set
                </button>
                <button className="cv-inline" onClick={clear}>
                  <Trash2 size={16} /> Clear files
                </button>
              </div>
              <Results result={result} />
            </>
          ) : (
            <div
              className="cv-drop"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                void pick(Array.from(event.dataTransfer.files));
              }}
            >
              <FilePlus2 size={40} strokeWidth={1.4} />
              <h3>Find a passage across files</h3>
              <p>
                Drop PDFs here or select a group together. Search the text and
                open each match on the page.
              </p>
              <button className="cv-btn" onClick={() => input.current?.click()}>
                Choose PDFs <ArrowRight size={17} />
              </button>
              <small>Up to 50 text PDFs · 64 MB total · 1,000 pages</small>
            </div>
          )}
          <p className="cv-notice">
            Keyword search works on selectable text. Scans need OCR first. Your
            files stay separate from the fictional expense rules.
          </p>
        </>
      )}
    </Sheet>
  );
}
