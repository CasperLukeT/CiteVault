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
import type { Selection } from "@/lib/claims/passage";
import { Sheet } from "./sheet";
const PageView = dynamic(() => import("./page-view"), {
  ssr: false,
  loading: () => <p role="status">Opening the reader…</p>,
});

export function SourceSheet({
  source,
  close,
}: {
  source: Source | Selection;
  close: () => void;
}) {
  const local = "file" in source;
  const total = local ? source.pages : source.book.pages;
  const cited = local ? source.page : source.article.page;
  const [page, setPage] = useState(cited);
  const [zoom, setZoom] = useState(false);
  return (
    <Sheet
      title={local ? source.file.name : source.book.title}
      kind="reader"
      close={close}
    >
      <div className="cv-quote">
        <div className="cv-small">
          {local
            ? "Your PDF · page " + cited
            : source.book.code +
              " · " +
              day(source.book.from) +
              " – " +
              day(source.book.until) +
              " · § " +
              source.article.section}
        </div>
        <blockquote>“{local ? source.text : source.paragraph.text}”</blockquote>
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
          {page} / {total}
        </span>
        <button
          className="cv-square"
          aria-label="Next page"
          disabled={page >= total}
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
        {page !== cited && (
          <button className="cv-inline" onClick={() => setPage(cited)}>
            Cited page
          </button>
        )}
        {!local && (
          <a
            className="cv-inline"
            href={basePath + "/claims/" + source.book.file + "#page=" + page}
            target="_blank"
            rel="noopener noreferrer"
          >
            PDF <ExternalLink size={14} />
          </a>
        )}
      </div>
      <PageView key={page} page={page} zoom={zoom} source={source} />
    </Sheet>
  );
}
