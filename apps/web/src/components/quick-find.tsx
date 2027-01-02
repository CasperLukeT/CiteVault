"use client";

import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  ChartNoAxesCombined,
  CornerDownLeft,
  FileText,
  MessageCircleQuestion,
  Search,
  UserRound,
  X,
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { people, type Recording } from "@/lib/policy";
import { focusTrigger } from "@/lib/dialog";
import { searchShortcuts, shortcuts, type Destination } from "@/lib/quick-find";
import { PolicyCalendar } from "./policy-calendar";
import "./quick-find.css";

const categories = {
  question: { icon: MessageCircleQuestion, label: "Question" },
  document: { icon: FileText, label: "Policy" },
  report: { icon: ChartNoAxesCombined, label: "Report" },
  role: { icon: UserRound, label: "Persona" },
};

interface Props {
  library: Recording;
  family: string | undefined;
  close: () => void;
  select: (to: Destination) => void;
}

export function QuickFind({ library, family, close, select }: Props) {
  const panel = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [byDate, setByDate] = useState(false);
  const actions = useMemo(
    () => shortcuts(library.documents, library.persona),
    [library.documents, library.persona],
  );
  const choices = useMemo(
    () => searchShortcuts(actions, query),
    [actions, query],
  );
  const index = Math.min(cursor, choices.length - 1);
  const active = choices[index];
  const activeId = active ? listId + "-" + index : undefined;

  useLayoutEffect(() => {
    const dialog = panel.current;
    dialog?.showModal();
    input.current?.focus();
    return () => dialog?.close();
  }, []);
  useEffect(() => {
    if (activeId)
      document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId, query]);

  function dismiss() {
    panel.current?.close();
    close();
  }
  function activate(to: Destination) {
    dismiss();
    select(to);
  }
  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || !active) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      setCursor((index + direction + choices.length) % choices.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      activate(active.to);
    }
  }

  return (
    <dialog
      className="quick-find"
      ref={panel}
      aria-label="Quick find"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <div className="quick-inner">
        <div className="quick-question">
          <Search size={20} aria-hidden />
          <input
            ref={input}
            role="combobox"
            aria-label="Find a question, policy, result or persona"
            aria-controls={listId}
            aria-expanded="true"
            aria-activedescendant={activeId}
            aria-autocomplete="list"
            autoComplete="off"
            placeholder="Find a question, policy or action"
            maxLength={120}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setCursor(0);
            }}
            onKeyDown={handleKey}
          />
          <button
            className="icon"
            aria-label="Close quick find"
            onClick={dismiss}
          >
            <X size={19} />
          </button>
        </div>
        <div className="quick-scope">
          <span>
            <UserRound size={14} aria-hidden />
            {people[library.persona]}
          </span>
          <span role="status">
            {choices.length} {choices.length === 1 ? "match" : "matches"}
          </span>
        </div>
        <div
          className="quick-choices"
          id={listId}
          role="listbox"
          aria-label="Workspace shortcuts"
        >
          {choices.map(({ key, title, detail, to }, i) => {
            const { icon: Icon, label } = categories[to.kind];
            return (
              <div
                key={key}
                id={listId + "-" + i}
                role="option"
                aria-selected={i === index}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => activate(to)}
              >
                <Icon size={18} aria-hidden />
                <span className="quick-copy">
                  <strong>{title}</strong>
                  <span>{detail}</span>
                </span>
                <span className="quick-kind">{label}</span>
              </div>
            );
          })}
        </div>
        {!choices.length && (
          <div className="quick-empty">
            <h2>No matches in this view</h2>
            <p>
              Try a few words from a question, a code like HR-104 or a role.
            </p>
            <button
              onClick={() => {
                setQuery("");
                setCursor(0);
                input.current?.focus();
              }}
            >
              Clear search
            </button>
          </div>
        )}
        <div className="quick-footer">
          <button
            type="button"
            className="calendar-launch"
            aria-haspopup="dialog"
            onClick={focusTrigger(() => setByDate(true))}
          >
            <CalendarDays size={15} /> Search by date
          </button>
          <span>
            <ArrowUp size={13} />
            <ArrowDown size={13} /> Move
          </span>
          <span>
            <CornerDownLeft size={14} /> Open
          </span>
          <span>Esc · Close</span>
        </div>
      </div>
      {byDate && (
        <PolicyCalendar
          documents={library.documents}
          initialFamily={
            active?.to.kind === "document" ? active.to.item.family : family
          }
          mode="view"
          close={() => setByDate(false)}
          choose={(item, effectiveOn) =>
            activate({ kind: "document", item, effectiveOn })
          }
        />
      )}
    </dialog>
  );
}
