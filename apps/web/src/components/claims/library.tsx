import { useDeferredValue, useMemo, useState } from "react";
import { ArrowRight, FileText, Search, X } from "lucide-react";
import { focusTrigger } from "@/lib/dialog";
import {
  type Issue,
  type Source,
  edition,
  fullText,
  passages,
} from "@/lib/claims/archive";
import { Sheet } from "./sheet";
import { SourceSheet } from "./source";

function name(book: Issue) {
  return book.title + " · " + edition(book);
}

export function Library({
  books,
  close,
}: {
  books: Issue[];
  close: () => void;
}) {
  const [picked, open] = useState<Source | null>(null);
  const [query, change] = useState("");
  const [within, limit] = useState("");
  const [count, show] = useState(12);
  const search = useMemo(() => fullText(books), [books]);
  const filter = useDeferredValue(query.trim());
  const browsing = !filter && !within;
  const results = useMemo(
    () => search(filter, within),
    [filter, search, within],
  );
  const sorted = useMemo(
    () =>
      [...books].sort(
        (a, b) =>
          a.title.localeCompare(b.title, "en") || b.from.localeCompare(a.from),
      ),
    [books],
  );
  function setQuery(value: string) {
    change(value);
    show(12);
  }
  return (
    <Sheet title="Policy library" kind="library" close={close}>
      <div className="cv-filter">
        <label className="cv-search">
          <Search size={18} />
          <input
            aria-label="Search all passages"
            value={query}
            placeholder="Search any phrase or policy code"
            maxLength={150}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        {query && (
          <button
            className="cv-square"
            aria-label="Clear search"
            onClick={() => setQuery("")}
          >
            <X size={15} />
          </button>
        )}
        <select
          aria-label="Limit search to a PDF"
          value={within}
          onChange={(event) => {
            limit(event.target.value);
            show(12);
          }}
        >
          <option value="">All {books.length} PDFs</option>
          {sorted.map((book) => (
            <option key={book.file} value={book.file}>
              {name(book)}
            </option>
          ))}
        </select>
      </div>
      <div className="cv-found" role="status">
        {browsing ? (
          <>
            {books.reduce((n, b) => n + b.pages, 0)} pages ·{" "}
            {results.length.toLocaleString("en-US")} passages · Fictional staff
            manuals
          </>
        ) : (
          <>
            {results.length.toLocaleString("en-US")} passages{" "}
            {filter ? "matching one or more keywords" : "in this file"}
          </>
        )}
      </div>
      {browsing ? (
        <>
          <div className="cv-queries">
            Try{" "}
            {["monitor", "approval threshold", "late invoice"].map((q) => (
              <button key={q} className="cv-inline" onClick={() => setQuery(q)}>
                {q}
              </button>
            ))}
          </div>
          <div className="cv-shelf">
            {sorted.map((book) => (
              <button
                key={book.file}
                aria-haspopup="dialog"
                onClick={focusTrigger(() => open(passages([book])[0] ?? null))}
              >
                <span className="cv-small">
                  <FileText size={16} /> {book.code} · {book.pages} pages
                </span>
                <b>{book.title}</b>
                <small>
                  {edition(book)} <ArrowRight size={15} />
                </small>
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="cv-options">
          {results.slice(0, count).map((hit) => (
            <button
              key={[hit.book.file, hit.article.section, hit.paragraph.top].join(
                "/",
              )}
              aria-haspopup="dialog"
              onClick={focusTrigger(() => open(hit))}
            >
              <span>
                <small>
                  {name(hit.book)} · page {hit.article.page}
                </small>
                <b>
                  {hit.article.chapter} / {hit.article.name}
                </b>
                <span>{hit.paragraph.text}</span>
              </span>
              <ArrowRight size={17} />
            </button>
          ))}
          {results.length === 0 && (
            <p>
              No matching passage. Try an item name or clear the PDF filter.
            </p>
          )}
          {count < results.length && (
            <button className="cv-inline" onClick={() => show(count + 12)}>
              Show more passages
            </button>
          )}
        </div>
      )}
      {picked && <SourceSheet source={picked} close={() => open(null)} />}
    </Sheet>
  );
}
