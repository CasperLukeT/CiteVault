import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useState } from "react";
import dynamic from "next/dynamic";
import { basePath } from "@/lib/policy";
import { day } from "@/lib/claims/assess";
import type { Source } from "@/lib/claims/archive";
import { Sheet } from "./sheet";
const PageView = dynamic(() => import("./page-view"), {
  ssr: false,
  loading: () => <p role="status">Opening the reader…</p>,
});

export function SourceSheet({
  source,
  close,
}: {
  source: Source;
  close: () => void;
}) {
  const { book, article, paragraph } = source;
  const [page, setPage] = useState(article.page);
  const [zoom, setZoom] = useState(false);
  const url = basePath + "/claims/" + book.file;
  return (
    <Sheet title={book.title} kind="reader" close={close}>
      <div className="cv-quote">
        <div className="cv-small">
          {book.code} · {day(book.from)} – {day(book.until)} · §{" "}
          {article.section}
        </div>
        <blockquote>“{paragraph.text}”</blockquote>
      </div>
      <div className="cv-toolbar">
        <button
          className="cv-square"
          aria-label="Previous page"
          disabled={page <= 1}
          onClick={() => setPage(page - 1)}
        >
          <ChevronLeft size={17} />
        </button>
        <span aria-live="polite">
          {page} / {book.pages}
        </span>
        <button
          className="cv-square"
          aria-label="Next page"
          disabled={page >= book.pages}
          onClick={() => setPage(page + 1)}
        >
          <ChevronRight size={17} />
        </button>
        <button
          className="cv-square"
          aria-label={zoom ? "Fit width" : "Zoom in"}
          onClick={() => setZoom(!zoom)}
        >
          {zoom ? <ZoomOut size={17} /> : <ZoomIn size={17} />}
        </button>
        {page !== article.page && (
          <button className="cv-inline" onClick={() => setPage(article.page)}>
            Cited page
          </button>
        )}
        <a
          className="cv-inline"
          href={url + "#page=" + page}
          target="_blank"
          rel="noopener noreferrer"
        >
          PDF <ExternalLink size={14} />
        </a>
      </div>
      <PageView key={page} page={page} url={url} zoom={zoom} source={source} />
    </Sheet>
  );
}
