"use client";

import dynamic from "next/dynamic";
import {
  ArrowLeft,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Minus,
  Plus,
  RotateCw,
  ScanLine,
  X,
} from "lucide-react";
import { useState } from "react";
import { focusTrigger } from "@/lib/dialog";
import { MarkdownSource } from "./markdown-source";
import { PolicyCalendar } from "./policy-calendar";
import { TableRow } from "./table-row";
import {
  displayDate,
  effectiveDate,
  fileUrl,
  type Evidence,
  type Policy,
} from "@/lib/policy";

const PdfPage = dynamic(() => import("./pdf-page"), {
  ssr: false,
  loading: () => (
    <div className="paper-notice" role="status">
      Loading viewer…
    </div>
  ),
});

export interface Selection {
  doc: Policy;
  effectiveOn?: string;
  match?: Pick<Evidence, "source" | "excerpt"> & {
    purpose?:
      | "Related passage"
      | "Search match"
      | "Required evidence"
      | "Leading passage"
      | "Example row";
  };
}

interface VersionHistory {
  documents: Policy[];
  evidence: Evidence[];
  show: (selection: Selection) => void;
}

interface Props {
  selection: Selection | undefined;
  close: () => void;
  backLabel?: string;
  expanded: boolean;
  onExpand: () => void;
  history?: VersionHistory | undefined;
}

function status(doc: Policy) {
  return doc.status === "active" ? "Current" : "Superseded";
}

function EditionMenu({
  doc,
  editions,
  history,
}: {
  doc: Policy;
  editions: Policy[];
  history: VersionHistory;
}) {
  return (
    <label className={"edition-select " + doc.status}>
      <span aria-hidden="true">
        v{doc.version}
        <span> · </span>
        {status(doc)}
      </span>
      <ChevronDown size={14} />
      <select
        aria-label="Policy version"
        value={doc.id}
        onChange={(event) => {
          const target = editions.find(
            (item) => item.id === event.target.value,
          );
          if (!target) return;
          const match = history.evidence.find(
            (e) => e.source.document.id === target.id,
          );
          history.show(match ? { doc: target, match } : { doc: target });
        }}
      >
        {editions.map((item) => (
          <option value={item.id} key={item.id}>
            v{item.version} · {status(item)} · {effectiveDate(item)}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Inspector({
  selection,
  close,
  backLabel = "Back to answer",
  expanded,
  onExpand,
  history,
}: Props) {
  const [byDate, setByDate] = useState(false);
  if (!selection) {
    return (
      <section className="inspector empty">
        <svg
          width="163"
          height="133"
          viewBox="0 0 165 136"
          fill="none"
          aria-hidden="true"
        >
          <ellipse
            cx="76"
            cy="122"
            rx="60"
            ry="5"
            fill="#58492d"
            opacity=".14"
          />
          <g
            stroke="#24332e"
            strokeWidth="2.25"
            strokeLinejoin="round"
            strokeLinecap="round"
          >
            <path
              fill="#edb964"
              d="M22 114 10 41q-1-5 5-6l27-5 15 9 54-5 10 68z"
            />
            <path fill="#c6dbe2" d="M25 25 86 8l33 82-67 18z" />
            <path fill="#fffdf3" d="m43 100 1-83 70-2 2 85z" />
            <path fill="#f3d09a" d="m22 114 7-56q1-5 6-5l91-7q5 0 4 5l-8 56z" />
            <path d="m41 67 34-3m-35 11 19-1" />
            <path d="m119 84 26 29" strokeWidth="15" />
            <path d="m119 84 26 29" stroke="#ff7344" strokeWidth="10" />
            <circle cx="103" cy="64" r="31" fill="#204645" />
            <circle cx="103" cy="64" r="25" fill="#fdf9e8" />
            <path
              d="M97 57q1-8 10-6c8 2 7 11 0 13q-4 1-4 5m0 7v1"
              stroke="#264686"
              strokeWidth="4"
            />
            <path
              d="m134 36 7-10m1 19 14-4M22 19l-7-6"
              stroke="#cc4727"
              strokeWidth="3"
            />
          </g>
        </svg>
        <h2>No source selected</h2>
        <p>
          Choose a document under Policy files or open a source from an answer.
        </p>
      </section>
    );
  }
  const { doc, match, effectiveOn } = selection;
  const original =
    doc.source_type === "markdown"
      ? "Open original Markdown"
      : "Open original PDF";
  const editions =
    history?.documents
      .filter((item) => item.family === doc.family)
      .sort((a, b) => b.version - a.version) ?? [];
  const priorMatch =
    history?.evidence.find((e) => e.source.document.id === doc.id) ??
    history?.evidence.find((e) => e.source.document.family === doc.family);
  const canSwitch =
    editions.length > 1 && editions.some((item) => item.id === doc.id);
  return (
    <section
      className={"inspector" + (expanded ? " expanded" : "")}
      aria-label="Source viewer"
      data-edition={doc.status}
      data-format={doc.source_type}
    >
      <header className="inspector-head">
        <button
          onClick={close}
          className="icon mobile-close"
          aria-label={backLabel}
        >
          <ArrowLeft size={18} />
        </button>
        <div className="source-head">
          <h2 title={doc.title + " v" + doc.version}>
            {doc.title}
            {!canSwitch && <span> v{doc.version}</span>}
          </h2>
          <div>
            {doc.code} <span>·</span>{" "}
            {history ? (
              <button
                className="source-calendar"
                type="button"
                onClick={focusTrigger(() => setByDate(true))}
                aria-haspopup="dialog"
                title="Find the edition for another day"
              >
                <CalendarDays size={13} aria-hidden />
                <time dateTime={effectiveOn ?? doc.effective_from}>
                  {effectiveOn
                    ? "In force " + displayDate(effectiveOn)
                    : "Effective " + effectiveDate(doc)}
                </time>
                <span className="sr-only"> · Find another day</span>
              </button>
            ) : (
              <time dateTime={doc.effective_from}>
                Effective {effectiveDate(doc)}
              </time>
            )}
          </div>
        </div>
        {history && canSwitch && (
          <EditionMenu doc={doc} editions={editions} history={history} />
        )}
        <a
          target="_blank"
          rel="noopener noreferrer"
          href={fileUrl(doc)}
          className="icon"
          aria-label={original}
          title={original}
        >
          <ExternalLink size={16} />
        </a>
        {expanded && (
          <button
            className="icon desktop-close"
            onClick={onExpand}
            aria-label="Close expanded view"
          >
            <X size={20} />
          </button>
        )}
      </header>
      {byDate && history && (
        <PolicyCalendar
          documents={history.documents}
          initialFamily={doc.family}
          initialDay={effectiveOn ?? doc.effective_from}
          mode="view"
          close={() => setByDate(false)}
          choose={(target, day) => {
            const evidence = history.evidence.find(
              (e) => e.source.document.id === target.id,
            );
            history.show({
              doc: target,
              effectiveOn: day,
              ...(evidence ? { match: evidence } : {}),
            });
          }}
        />
      )}
      <SourcePages
        key={match?.source.passage_id ?? doc.id}
        selection={selection}
        expanded={expanded}
        onExpand={onExpand}
      />
      {!match && priorMatch && history && (
        <div className="passage-footer">
          {priorMatch.source.document.id !== doc.id && (
            <span role="status">This answer does not cite v{doc.version}.</span>
          )}
          <button
            className="text-link"
            onClick={() =>
              history.show({
                doc: priorMatch.source.document,
                match: priorMatch,
              })
            }
          >
            <ArrowLeft size={15} />
            {priorMatch.source.document.id === doc.id
              ? "Show cited passage"
              : "Return to cited v" + priorMatch.source.document.version}
          </button>
        </div>
      )}
    </section>
  );
}

// Remount page controls and highlights for each source, leaving the version picker focused.
function SourcePages({
  selection,
  expanded,
  onExpand,
}: Pick<Props, "expanded" | "onExpand"> & {
  selection: Selection;
}) {
  const { doc, match } = selection;
  const [page, setPage] = useState(match?.source.page ?? 1);
  const [zoom, setZoom] = useState(100);
  const [rotation, setRotation] = useState(0);
  const markdown = doc.source_type === "markdown";
  const atMatch = page === match?.source.page;
  return (
    <>
      {markdown ? (
        <>
          <div className="pdf-commands">
            <span className="plain-caption">Markdown · Text only</span>
            {!expanded && (
              <button
                className="icon expand"
                onClick={onExpand}
                aria-label="Expand document"
              >
                <ScanLine size={17} />
              </button>
            )}
          </div>
          <div
            className="page-scroll"
            role="region"
            aria-label="Markdown source"
            tabIndex={0}
          >
            <MarkdownSource {...selection} />
          </div>
        </>
      ) : (
        <>
          <div className="pdf-commands">
            <div className="inline-items">
              <button
                className="icon"
                onClick={() => setPage(page - 1)}
                disabled={page <= 1}
                aria-label="Previous page"
              >
                <ChevronLeft size={16} />
              </button>
              <span className="numeric">
                {page} <span>/</span> {doc.page_count}
              </span>
              <button
                className="icon"
                onClick={() => setPage(page + 1)}
                disabled={page >= doc.page_count}
                aria-label="Next page"
              >
                <ChevronRight size={16} />
              </button>
            </div>
            <div className="inline-items">
              <button
                className="icon"
                aria-label="Zoom out"
                disabled={zoom <= 75}
                onClick={() => setZoom(zoom - 25)}
              >
                <Minus size={15} />
              </button>
              <button
                className="zoom numeric"
                aria-label={zoom + "% · Reset zoom"}
                onClick={() => setZoom(100)}
              >
                {zoom}%
              </button>
              <button
                className="icon"
                aria-label="Zoom in"
                disabled={zoom >= 225}
                onClick={() => setZoom(zoom + 25)}
              >
                <Plus size={15} />
              </button>
              <span className="rule" />
              <button
                className="icon"
                aria-label="Rotate page"
                onClick={() => setRotation((rotation + 90) % 360)}
              >
                <RotateCw size={15} />
              </button>
              {!expanded && (
                <button
                  className="icon expand"
                  aria-label="Expand document"
                  onClick={onExpand}
                >
                  <ScanLine size={17} />
                </button>
              )}
            </div>
          </div>
          <div
            className="page-scroll"
            tabIndex={0}
            role="region"
            aria-label="PDF page"
          >
            <div className="page-size" style={{ width: zoom + "%" }}>
              <PdfPage
                key={page + "-" + rotation}
                doc={doc}
                page={page}
                rotation={rotation}
                match={match}
              />
            </div>
          </div>
        </>
      )}
      {match && (
        <div
          className="passage-footer"
          role="region"
          aria-label={match.purpose ?? "Cited passage"}
          tabIndex={0}
        >
          <div>
            <span className="marker" />{" "}
            <strong>
              {match.purpose ??
                (match.excerpt ? "Matching sentence" : "Matched passage")}
            </strong>{" "}
            <span>§ {match.source.section_path.split("~")[0]}</span>
          </div>
          {atMatch ? (
            match.source.kind === "table_row" ? (
              <TableRow
                className="passage-values"
                content={match.source.content}
              />
            ) : (
              <p>{match.excerpt ?? match.source.content}</p>
            )
          ) : (
            <button
              className="text-link"
              onClick={() => setPage(match.source.page)}
            >
              Return to page {match.source.page}
            </button>
          )}
        </div>
      )}
    </>
  );
}
