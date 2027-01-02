import { useState } from "react";
import { ArrowRight, Link2 } from "lucide-react";
import { type Source, edition } from "@/lib/claims/archive";
import { related, topics, type Topic } from "@/lib/claims/related";
import type { Rules } from "@/lib/claims/rules";
import { focusTrigger } from "@/lib/dialog";

export function Related({
  rules,
  query,
  open,
}: {
  rules: Rules;
  query: string;
  open: (s: Source) => void;
}) {
  const [picked, choose] = useState<Topic>();
  const hit = related(rules, query, picked);
  if (!hit) return null;
  const { product, kind, clauses } = hit;
  return (
    <section className="cv-map" aria-label="Related policies">
      <div>
        <button
          className="cv-inline"
          aria-haspopup="dialog"
          onClick={focusTrigger(() => open(product.source))}
        >
          <Link2 size={16} /> {product.item} <ArrowRight size={14} />{" "}
          {product.group}
        </button>
        {product.covered && (
          <select
            aria-label="Related rule"
            value={kind}
            onChange={(event) =>
              choose(topics.find((t) => t.kind === event.target.value)?.kind)
            }
          >
            {topics.map((topic) => (
              <option key={topic.kind} value={topic.kind}>
                {topic.label}
              </option>
            ))}
          </select>
        )}
      </div>
      {!product.covered && <p>{product.source.paragraph.text}</p>}
      {clauses.map(({ source }) => (
        <button
          key={source.book.file + source.article.section}
          aria-haspopup="dialog"
          onClick={focusTrigger(() => open(source))}
        >
          <b>{edition(source.book)}</b>
          <span>{source.paragraph.text}</span>
          <ArrowRight size={16} />
        </button>
      ))}
    </section>
  );
}
