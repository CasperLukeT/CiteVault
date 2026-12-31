"use client";

import dynamic from "next/dynamic";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  Minus,
  Plus,
  RotateCw,
  ScanLine,
  X,
} from "lucide-react";
import { useState } from "react";
import { MarkdownSource } from "./markdown-source";
import {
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
  match?: Evidence;
}

interface Props {
  selection: Selection | undefined;
  close: () => void;
  expanded: boolean;
  onExpand: () => void;
}

export function Inspector({ selection, close, expanded, onExpand }: Props) {
  const [page, setPage] = useState(selection?.match?.source.page ?? 1);
  const [zoom, setZoom] = useState(100);
  const [rotation, setRotation] = useState(0);
  if (!selection) {
    return (
      <section className="inspector empty">
        <FileText size={32} strokeWidth={1.4} />
        <h2>No source selected</h2>
        <p>Choose a policy from the vault to inspect its pages.</p>
      </section>
    );
  }
  const { doc, match } = selection;
  const markdown = doc.source_type === "markdown";
  const original = markdown ? "Open original Markdown" : "Open original PDF";
  const atMatch = page === match?.source.page;
  return (
    <section
      className={"inspector" + (expanded ? " expanded" : "")}
      aria-label="Source viewer"
    >
      <header className="inspector-head">
        <button
          onClick={close}
          className="icon mobile-close"
          aria-label="Back to answer"
        >
          <ArrowLeft size={18} />
        </button>
        <div className="source-head">
          <h2 title={doc.title + " v" + doc.version}>
            {doc.title} <span>v{doc.version}</span>
          </h2>
          <div>
            {doc.code} <span>·</span> Effective {effectiveDate(doc)}
          </div>
        </div>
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
          aria-label="Cited passage"
          tabIndex={0}
        >
          <div>
            <span className="marker" /> <strong>Matched passage</strong>{" "}
            <span>§ {match.source.section_path.split("~")[0]}</span>
          </div>
          {atMatch ? (
            <p>{match.source.content}</p>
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
    </section>
  );
}
