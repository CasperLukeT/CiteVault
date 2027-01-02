import {
  ArrowRight,
  ChevronDown,
  FilePenLine,
  Search,
  Check,
} from "lucide-react";
import { useState, useRef } from "react";
import { type Rules } from "@/lib/claims/rules";
import { words } from "@/lib/claims/archive";
import { assess, invalid, period, type Request } from "@/lib/claims/assess";
import { readNote } from "@/lib/claims/note";
import { noteExample } from "@/lib/claims/examples";
import { focusTrigger } from "@/lib/dialog";
import { Sheet } from "./sheet";

function Catalog({
  rules,
  pick,
  close,
  selected,
}: {
  rules: Rules;
  pick: (value: string) => void;
  close: () => void;
  selected: string;
}) {
  const [query, change] = useState("");
  const products = rules.products.filter((p) =>
    words([p.item, p.group, ...p.aliases].join(" ")).includes(words(query)),
  );
  return (
    <Sheet title="Choose an item" kind="picker" close={close}>
      <div className="cv-filter">
        <label className="cv-search">
          <Search size={18} />
          <input
            aria-label="Filter items"
            placeholder="Item, other name or budget"
            value={query}
            onChange={(event) => change(event.target.value)}
          />
        </label>
        <span className="cv-small" role="status">
          {products.length} items
        </span>
      </div>
      <div className="cv-options">
        {products.map((p) => (
          <button
            type="button"
            key={p.source.book.file + p.item}
            onClick={() => pick(p.item)}
          >
            <span>
              <b>{p.item}</b>
              <small>
                {p.group} · {p.aliases.join(", ")}
              </small>
            </span>
            {!p.covered && <em>Excluded</em>}
            {selected === p.item && <Check size={18} />}
          </button>
        ))}
        {!products.length && (
          <p>
            No item found. Try a shorter name or enter it directly in the form
            to check coverage.
          </p>
        )}
      </div>
    </Sheet>
  );
}

type Props = {
  input: Request;
  rules: Rules;
  save: (r: Request) => void;
  close: () => void;
};
export function Edit({ input, rules, save, close }: Props) {
  const [draft, set] = useState(input);
  const [picker, show] = useState(false);
  const [note, update] = useState("");
  const [imported, extracted] = useState(false);
  const [checked, validate] = useState(false);
  const notePane = useRef<HTMLDetailsElement>(null);
  const itemField = useRef<HTMLInputElement>(null);
  const error = invalid(draft);
  // Identify the period and supplement even if the user hasn't filled in the amounts.
  const preview = assess(rules, {
    ...draft,
    price: "1",
    used: "0",
    issued: false,
  });
  const valid = "within" in preview;
  function change(key: keyof Request, value: string | boolean) {
    const reset = ["item", "purchase", "invoice", "filing"].includes(key);
    set({ ...draft, ...(reset && { signed: false }), [key]: value });
  }
  return (
    <Sheet title="Edit the claim" kind="edit" close={close}>
      <details ref={notePane} className="cv-note">
        <summary>
          <FilePenLine size={17} /> Start from a written question
        </summary>
        <p>
          Include one item, the price in USD, earlier spending and three
          labelled dates. Use YYYY-MM-DD or Jan 3, 2026.
        </p>
        <textarea
          maxLength={1500}
          aria-label="Expense description"
          placeholder={noteExample}
          value={note}
          onChange={(e) => update(e.target.value)}
        />
        <div>
          <button
            type="button"
            className="cv-inline"
            onClick={() => update(noteExample)}
          >
            Use example
          </button>
          <button
            type="button"
            className="cv-btn"
            disabled={!note.trim()}
            onClick={() => {
              set(readNote(note, rules));
              extracted(true);
              validate(false);
              if (notePane.current) notePane.current.open = false;
              itemField.current?.focus();
            }}
          >
            Fill in the form
          </button>
        </div>
      </details>
      <form
        className="cv-inputs"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (error) {
            validate(true);
            return;
          }
          save({ ...draft, item: draft.item.trim() });
        }}
      >
        {imported && (
          <p className="cv-review" role="status">
            Check the suggested fields, including both boxes. Fill any gaps
            before calculating.
          </p>
        )}
        <div className="cv-item-input">
          <label htmlFor="cv-product">What did you buy?</label>
          <div>
            <input
              id="cv-product"
              ref={itemField}
              placeholder="Item name"
              autoComplete="off"
              maxLength={70}
              value={draft.item}
              onChange={(event) => change("item", event.target.value)}
            />
            <button
              type="button"
              onClick={focusTrigger(() => show(true))}
              aria-haspopup="dialog"
            >
              Browse {rules.products.length} <ChevronDown size={16} />
            </button>
          </div>
          {draft.item && (
            <small>
              {valid
                ? preview.group + " budget"
                : "reason" in preview && preview.status === "excluded"
                  ? preview.reason
                  : "Check the item and dates. Only listed items can be calculated."}
            </small>
          )}
        </div>
        <div className="cv-fields cv-dates">
          {(["purchase", "invoice", "filing"] as const).map((field) => (
            <label key={field}>
              {field === "purchase"
                ? "Purchase date"
                : field === "invoice"
                  ? "Invoice date"
                  : "Filing date"}
              <input
                type="date"
                value={draft[field]}
                onChange={(e) => change(field, e.target.value)}
              />
            </label>
          ))}
        </div>
        <div className="cv-fields">
          {(["price", "used"] as const).map((field) => (
            <label key={field}>
              {field === "price" ? "Price (USD)" : "Already spent (USD)"}
              <input
                inputMode="decimal"
                autoComplete="off"
                maxLength={12}
                value={draft[field]}
                onChange={(e) =>
                  change(field, e.target.value.replace(",", "."))
                }
              />
            </label>
          ))}
        </div>
        <p>
          Enter earlier spending in{" "}
          {valid
            ? period(preview) + " for " + preview.group
            : "that budget period"}
          . Use 0 for none.
        </p>
        <label className="cv-tick">
          <input
            type="checkbox"
            checked={draft.signed}
            disabled={!valid || draft.issued}
            onChange={(e) => change("signed", e.target.checked)}
          />
          I have a signed {valid ? preview.exception.name : "exception"} for
          this item.
        </label>
        <label className="cv-tick">
          <input
            type="checkbox"
            checked={draft.issued}
            onChange={(e) =>
              set({ ...draft, issued: e.target.checked, signed: false })
            }
          />
          The company supplied the item.
        </label>
        {checked && error && (
          <p className="cv-error" role="alert">
            {error}
          </p>
        )}
        <footer>
          <button type="button" className="cv-inline" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="cv-btn">
            Check this claim <ArrowRight size={17} />
          </button>
        </footer>
      </form>
      {picker && (
        <Catalog
          selected={draft.item}
          rules={rules}
          close={() => show(false)}
          pick={(value) => {
            change("item", value);
            show(false);
          }}
        />
      )}
    </Sheet>
  );
}
