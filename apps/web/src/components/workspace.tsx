"use client";

import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import {
  BookOpen,
  Check,
  ChartNoAxesCombined,
  CalendarRange,
  BedDouble,
  Clock3,
  GitBranch,
  ChevronDown,
  CircleHelp,
  FileClock,
  FileText,
  GitCompareArrows,
  KeyRound,
  Search,
  Menu,
  RotateCcw,
  ScanSearch,
  ListChecks,
  ArrowUpRight,
  ArrowRight,
  UserRound,
  Upload,
  Building2,
  LockKeyhole,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { zPersona, zDepartment } from "@/lib/generated/zod.gen";
import { focusTrigger } from "@/lib/dialog";
import {
  openReport,
  useCover,
  useClaimView,
  useReportPosition,
  visitReport,
} from "@/lib/report-navigation";
import { activity, importsKey, pendingImport, type Job } from "@/lib/imports";
import {
  ask,
  findScenario,
  openLibrary,
  departments,
  displayDate,
  refreshLibrary,
  people,
  replay,
  scenarios,
  SessionChanged,
  LibraryChanged,
  type Persona,
  type Recording,
  type Scenario,
} from "@/lib/policy";
import { Finding, RemoveEvidence } from "./finding";
import { allowanceRules } from "@/lib/allowance";
import { PurchaseCheck } from "./purchase-check";
import { Inspector, type Selection } from "./inspector";
import { SearchForm } from "./search-form";
import { relatedExtract } from "@/lib/policy-rules";
import { newerPolicy } from "@/lib/search-scope";
import { Brand } from "./brand";
import { QuestionGuide } from "./question-guide";
import { FileSketch } from "./file-sketch";
import { CoverHeader, ExpenseFile } from "./expense-file";
import { ClaimDesk, initialFile } from "./claims/desk";
import { QuickFind } from "./quick-find";
import { usePanels } from "./panels";
import type { Destination } from "@/lib/quick-find";
import { Interrupted, type Progress } from "@/lib/stream";

const Report = dynamic(() => import("./report"), { ssr: false });
const Retrieval = dynamic(() => import("./retrieval"), { ssr: false });
const AnswerChecks = dynamic(() => import("./answer-checks"), { ssr: false });
const Imports = dynamic(() => import("./imports"), { ssr: false });

const narrow = "(max-width: 1000px)";
function subscribe(change: () => void) {
  const media = matchMedia(narrow);
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}

const symbols: Record<string, typeof FileText> = {
  compare: GitCompareArrows,
  filing: CalendarRange,
  lodging: BedDouble,
  support: Clock3,
  release: GitBranch,
  current: FileClock,
  access: KeyRound,
  unknown: CircleHelp,
};

interface NavigationProps {
  library: Recording;
  chosen: Scenario;
  choose: (value: Scenario) => void;
  view: (selected: Selection) => void;
  focusId: string | undefined;
  startImport: () => void;
  running: number;
}

function Navigation({
  library,
  chosen,
  choose,
  view,
  focusId,
  startImport,
  running,
}: NavigationProps) {
  const [history, setHistory] = useState(true);
  const [department, setDepartment] = useState<
    "all" | keyof typeof departments
  >("all");
  const items = library.documents.filter(
    (doc) =>
      (history || doc.status === "active") &&
      (department === "all" || department === doc.department),
  );
  return (
    <div className="nav-contents">
      <h2 className="nav-heading">Pick a question</h2>
      <div className="scenario-list">
        {scenarios.map((item) => {
          const Icon = symbols[item.slug] ?? FileText;
          return (
            <button
              key={item.slug}
              className="scenario"
              onClick={() => choose(item)}
              aria-pressed={chosen.slug === item.slug}
            >
              <Icon size={17} strokeWidth={1.7} />
              {item.label}
            </button>
          );
        })}
      </div>
      <div className="vault-title">
        <h2 className="nav-heading">Policy files</h2>
        <span className="numeric">{items.length}</span>
        {library.upload && (
          <button
            className="open-import"
            aria-haspopup="dialog"
            onClick={focusTrigger(startImport)}
          >
            <Upload size={14} />
            {running ? "Imports (" + running + ")" : "Import"}
          </button>
        )}
      </div>
      <label className="department-filter">
        <Building2 size={15} />
        <span>
          {department === "all" ? "All departments" : departments[department]}
        </span>
        <ChevronDown size={14} />
        <select
          aria-label="Filter by department"
          value={department}
          onChange={(event) =>
            setDepartment(
              event.target.value === "all"
                ? "all"
                : zDepartment.parse(event.target.value),
            )
          }
        >
          <option value="all">All departments</option>
          {zDepartment.options
            .filter((d) =>
              library.documents.some((doc) => doc.department === d),
            )
            .map((d) => (
              <option key={d} value={d}>
                {departments[d]}
              </option>
            ))}
        </select>
      </label>
      <label className="history-switch">
        <FileClock size={15} /> Show past files
        <input
          type="checkbox"
          checked={history}
          onChange={() => setHistory(!history)}
        />
        <span className="switch">
          <span />
        </span>
      </label>
      <div className="policies">
        {items.map((doc) => (
          <button
            key={doc.id}
            className="policy"
            aria-pressed={doc.id === focusId}
            onClick={() => view({ doc })}
          >
            <FileText size={17} strokeWidth={1.6} />
            <span>
              <strong>{doc.title}</strong>
              <span>
                v{doc.version} <span>·</span>{" "}
                {doc.status === "active" ? "Current" : "Superseded"}
                {doc.min_role !== "employee" && (
                  <span className="restricted-policy">
                    <LockKeyhole size={11} />
                    {doc.min_role === "manager" ? "Manager+" : "HR & Security"}
                  </span>
                )}
              </span>
            </span>
          </button>
        ))}
      </div>
      <div className="company">
        <BookOpen size={16} />{" "}
        <span>
          Northstar Labs<small>Fictional policy library</small>
        </span>
      </div>
    </div>
  );
}

export function Workspace() {
  const report = useReportPosition();
  const cover = useCover();
  const claimView = useClaimView();
  const [file, setFile] = useState(initialFile);
  const [quickHome, setQuickHome] = useState(false);
  useEffect(() => {
    if (cover) setQuickHome(!claimView);
  }, [cover, claimView]);
  const [earlier, setEarlier] = useState(false);
  const [guide, setGuide] = useState(false);
  const resultsHref = report?.href ?? "#results";
  const [persona, setPersona] = useState<Persona>("employee");
  const [choice, setChoice] = useState("compare");
  const [menu, setMenu] = useState<HTMLDialogElement | null>(null);
  const [finding, setFinding] = useState(false);
  const [keys, setKeys] = useState("Ctrl K");
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [cover, !!claimView]);
  useEffect(() => {
    if (/Macintosh|iPad|iPhone/.test(navigator.userAgent)) setKeys("⌘ K");
    if (cover || !menu || report?.visible) return;
    function shortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.shiftKey ||
        event.altKey ||
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== "k"
      )
        return;
      if (document.querySelector("dialog[open]:not(.quick-find)")) return;
      event.preventDefault();
      if (!event.repeat) setFinding((active) => !active);
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [cover, menu, report?.visible]);
  useEffect(() => {
    if (report?.visible || !menu) setFinding(false);
  }, [menu, report?.visible]);
  return (
    <>
      {claimView ? (
        <ClaimDesk
          view={claimView}
          file={file}
          setFile={setFile}
          resultsHref={resultsHref}
        />
      ) : (
        <div className={cover ? "case-cover" : "desk"}>
          {cover ? (
            <CoverHeader resultsHref={resultsHref} />
          ) : (
            <header className="masthead">
              <button
                className="icon menu-button"
                aria-label="Open menu"
                disabled={!menu}
                aria-haspopup="dialog"
                onClick={focusTrigger(() => menu?.showModal())}
              >
                <Menu size={21} />
              </button>
              <a
                href={quickHome ? "#receipt" : "#claim"}
                aria-label={
                  quickHome ? "CiteVault receipt" : "CiteVault expense desk"
                }
                className="home-link"
              >
                <Brand />
              </a>
              <span className="mast-label">Policy workspace</span>
              <div className="mast-actions">
                <button
                  className="quick-launch"
                  title={"Quick find (" + keys + ")"}
                  aria-keyshortcuts="Control+k Meta+k"
                  aria-haspopup="dialog"
                  disabled={!menu}
                  onClick={focusTrigger(() => setFinding(true))}
                >
                  <Search size={16} /> <span>Quick find</span> <kbd>{keys}</kbd>
                </button>
                <a
                  className="results-link"
                  href={resultsHref}
                  onClick={visitReport}
                >
                  <ChartNoAxesCombined size={16} /> <span>Report</span>
                </a>
                <span className="account-label">View as</span>
                <label className="role-picker">
                  <UserRound size={16} />
                  <span>{people[persona]}</span>
                  <ChevronDown size={14} />
                  <select
                    aria-label="View as role"
                    value={persona}
                    onChange={(event) =>
                      setPersona(zPersona.parse(event.target.value))
                    }
                  >
                    {zPersona.options.map((role) => (
                      <option key={role} value={role}>
                        {people[role]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </header>
          )}
          <Session
            key={persona}
            cover={cover}
            earlier={earlier}
            setEarlier={setEarlier}
            guide={guide}
            setGuide={setGuide}
            persona={persona}
            selected={choice}
            onSelect={setChoice}
            changeRole={setPersona}
            finding={finding && !report?.visible}
            setFinding={setFinding}
            menu={menu}
            setMenu={setMenu}
          />
        </div>
      )}
      {report && (
        <Report position={report} fromReceipt={cover} fromClaim={!!claimView} />
      )}
    </>
  );
}

interface SessionProps {
  cover: boolean;
  guide: boolean;
  setGuide: (value: boolean) => void;
  earlier: boolean;
  setEarlier: (earlier: boolean) => void;
  persona: Persona;
  selected: string;
  onSelect: (slug: string) => void;
  changeRole: (persona: Persona) => void;
  finding: boolean;
  setFinding: (show: boolean) => void;
  menu: HTMLDialogElement | null;
  setMenu: (dialog: HTMLDialogElement | null) => void;
}

function Session(props: SessionProps) {
  // A new client per persona prevents late results from repopulating a different view.
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: false,
            staleTime: Infinity,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <Library {...props} />
    </QueryClientProvider>
  );
}

function Failure({
  retry,
  error,
  local = false,
}: {
  retry: () => void;
  error: Error;
  local?: boolean;
}) {
  const expired = error instanceof SessionChanged;
  return (
    <div role="alert" className="loading">
      <p>
        {expired
          ? "Your demo session changed or expired."
          : error instanceof Interrupted
            ? error.message
            : "We couldn’t load the policy files. Check your connection and try again."}
      </p>
      <button
        className="text-link"
        onClick={expired ? () => window.location.reload() : retry}
      >
        <RotateCcw size={15} />{" "}
        {expired ? "Reload library" : local ? "Use local search" : "Try again"}
      </button>
    </div>
  );
}

function Library(props: SessionProps) {
  const { persona } = props;
  const [importing, setImporting] = useState(false);
  const library = useQuery({
    queryKey: ["library", persona],
    queryFn: ({ signal, client, queryKey }) => {
      // Revalidate the inventory, never silently replace a cookie from another tab.
      const current = client.getQueryData<Recording>(queryKey);
      return current && !replay
        ? refreshLibrary(current, signal)
        : openLibrary(persona, signal);
    },
    staleTime: replay ? Infinity : 15000,
    refetchOnWindowFocus: !replay,
    refetchInterval: replay ? false : 60000,
  });
  const enabled = Boolean(library.data?.upload);
  const recent = useQuery({
    queryKey: importsKey,
    queryFn: ({ signal }) => activity(signal),
    enabled,
    retry: 1,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: ({ state }) =>
      state.data?.some(pendingImport) ? 1250 : importing ? 8000 : false,
  });
  const missingPublication = recent.data?.some(
    (item) =>
      item.state === "succeeded" &&
      !library.data?.documents.some((doc) => doc.id === item.document_id),
  );
  const refresh = library.refetch;
  useEffect(() => {
    if (missingPublication) void refresh({ cancelRefetch: false });
  }, [missingPublication, refresh, recent.dataUpdatedAt]);
  if (library.isError)
    return (
      <Failure error={library.error} retry={() => void library.refetch()} />
    );
  if (!library.data)
    return (
      <div role="status" className="loading">
        Opening the policy library…
      </div>
    );
  return (
    <Workbench
      key={props.cover ? "receipt" : "workspace"}
      {...props}
      library={library.data}
      refresh={() => refresh({ cancelRefetch: false })}
      imports={
        enabled
          ? {
              open: importing,
              start: () => {
                props.menu?.close();
                setImporting(true);
                void recent.refetch();
              },
              close: () => setImporting(false),
              jobs: recent.data ?? [],
              error: recent.error,
              retry: () => {
                void recent.refetch();
              },
              loading: recent.isPending,
            }
          : undefined
      }
    />
  );
}

export interface ImportActivity {
  open: boolean;
  start: () => void;
  close: () => void;
  jobs: Job[];
  error: Error | null;
  retry: () => void;
  loading: boolean;
}

const pending: Record<Progress["phase"], string> = {
  retrieve: "Looking for matching passages…",
  rerank: "Sorting the closest matches…",
  generate: "Preparing a response…",
  verify: "Checking claims against sources…",
  rewrite: "Trying one alternative search…",
};

function Waiting({ progress }: { progress: Progress | undefined }) {
  return (
    <section className="pending-answer" role="status">
      <span>
        <span className="pending-dot" />
        {progress ? pending[progress.phase] : "Checking available evidence…"}
      </span>
      {!!progress?.claims.length && (
        <div>
          <strong>Draft · awaiting verification</strong>
          {progress.claims.map((text, i) => (
            <p key={i}>{text}</p>
          ))}
        </div>
      )}
    </section>
  );
}

function Workbench({
  cover,
  guide,
  setGuide,
  earlier,
  setEarlier,
  selected,
  onSelect,
  changeRole,
  finding,
  setFinding,
  menu,
  setMenu,
  library,
  refresh,
  imports,
}: SessionProps & {
  library: Recording;
  refresh: () => Promise<unknown>;
  imports: ImportActivity | undefined;
}) {
  const [active, setActive] = useState<Scenario>(() =>
    findScenario(cover ? "compare" : selected),
  );
  const [selection, setSelection] = useState<{
    source: Selection;
    catalog: string;
  }>();
  const viewer = useRef<HTMLDialogElement>(null);
  const guideButton = useRef<HTMLButtonElement>(null);
  const article = useRef<HTMLElement>(null);
  const panels = usePanels();
  const isSmall = useSyncExternalStore(
    subscribe,
    () => matchMedia(narrow).matches,
    () => true,
  );
  const [full, setFull] = useState(false);
  const sourcePanel = useRef<HTMLElement>(null);
  const restoreExpand = useRef(false);
  useEffect(() => {
    // The full-size viewer replaces the sidebar, including its launch button.
    if (!full && restoreExpand.current) {
      restoreExpand.current = false;
      sourcePanel.current
        ?.querySelector<HTMLButtonElement>("button.expand")
        ?.focus({ preventScroll: true });
    }
  }, [full]);
  const [inspect, setInspect] = useState(false);
  const [checking, setChecking] = useState(false);
  const [progress, setProgress] = useState<{
    snapshot: string;
    value: Progress;
  }>();
  const catalog = library.documents
    .map((doc) => doc.id + ":" + doc.status)
    .join(".");
  const [externalCatalog, setExternalCatalog] = useState("");
  const snapshot = active.external ? externalCatalog : catalog;

  const answer = useQuery({
    queryKey: [
      "question",
      library.persona,
      active.request,
      active.external,
      snapshot,
    ],
    queryFn: async ({ signal }) => {
      try {
        return await ask(library, active, signal, (value) =>
          setProgress({ snapshot, value }),
        );
      } catch (reason) {
        // A publisher may have committed between loading the vault and retrieval.
        // A new inventory reruns only local queries. External consent is one-shot.
        if (reason instanceof LibraryChanged && !signal.aborted && !replay)
          await refresh();
        throw reason;
      }
    },
    refetchOnReconnect: false,
    ...(active.external ? { gcTime: 0 } : {}),
  });
  const primary = answer.data?.result.evidence.at(
    answer.data.review?.table_lookup || (active.slug === "compare" && earlier)
      ? 0
      : -1,
  );
  const related = answer.data && relatedExtract(answer.data);
  const gate = answer.data?.review?.gate;
  const dateScope =
    active.request.scope?.mode === "version" &&
    active.request.scope.effective_on
      ? active.request.scope
      : undefined;
  const datedPolicy =
    dateScope &&
    library.documents.find(
      (doc) =>
        doc.family === dateScope.family && doc.version === dateScope.version,
    );
  const liveResult =
    answer.data?.trace.embedding === "live" ||
    answer.data?.review?.response?.mode === "live";
  const longQuestion =
    gate === "too_long" &&
    !answer.data?.trace.ranking.some((r) => r.passages.length);
  const correction =
    gate === "conflict"
      ? "Check the selected editions"
      : longQuestion
        ? "Shorter question needed"
        : undefined;
  const latest =
    snapshot === catalog
      ? newerPolicy(library.documents, active.request.scope)
      : undefined;
  const allowances =
    active.slug === "compare" && answer.data
      ? allowanceRules(answer.data, library.documents)
      : undefined;
  const alternate =
    library.persona === "hr_security" ? "employee" : "hr_security";
  const focused =
    (selection?.catalog === snapshot ? selection.source : undefined) ??
    (primary ? { doc: primary.source.document, match: primary } : undefined);

  function choose(next: Scenario) {
    menu?.close();
    setInspect(false);
    setChecking(false);
    setProgress(undefined);
    article.current?.scrollTo(0, 0);
    if (isSmall) window.scrollTo(0, 0);
    setSelection(undefined);
    if (next.external) setExternalCatalog(catalog);
    setActive(next);
    if (next.slug !== "custom") onSelect(next.slug);
  }

  function expand() {
    setFull(true);
    viewer.current?.showModal();
  }

  function view(source: Selection) {
    menu?.close();
    setSelection({ source, catalog: snapshot });
    if (isSmall) expand();
  }
  function navigate(to: Destination) {
    switch (to.kind) {
      case "role":
        changeRole(to.item);
        break;
      case "document": {
        const match = answer.data?.result.evidence.find(
          (e) => e.source.document.id === to.item.id,
        );
        view({
          doc: to.item,
          ...(match ? { match } : {}),
          ...(to.effectiveOn ? { effectiveOn: to.effectiveOn } : {}),
        });
        break;
      }
      case "question":
        choose(to.item);
        break;
      case "report":
        openReport(to.item);
        break;
    }
  }
  function toggle() {
    choose({
      ...active,
      request: {
        ...active.request,
        omit_earlier_evidence: !active.request.omit_earlier_evidence,
      },
    });
  }
  if (cover) {
    if (answer.isError)
      return (
        <Failure error={answer.error} retry={() => void answer.refetch()} />
      );
    if (!answer.data)
      return (
        <div className="loading" role="status">
          Checking the limits in both policies…
        </div>
      );
    return (
      <ExpenseFile
        rules={allowances}
        earlier={earlier}
        setEarlier={setEarlier}
        onCompare={() => onSelect("compare")}
      />
    );
  }
  const nav = (
    <Navigation
      library={library}
      chosen={active}
      choose={choose}
      view={view}
      focusId={focused?.doc.id}
      startImport={() => imports?.start()}
      running={imports?.jobs.filter(pendingImport).length ?? 0}
    />
  );
  const inspector = (
    <Inspector
      selection={focused}
      history={
        snapshot === catalog
          ? {
              documents: library.documents,
              evidence: answer.data?.result.evidence ?? [],
              show: (source) => setSelection({ source, catalog: snapshot }),
            }
          : undefined
      }
      close={() => viewer.current?.close()}
      expanded={full}
      onExpand={() => {
        if (full) viewer.current?.close();
        else {
          restoreExpand.current = true;
          expand();
        }
      }}
    />
  );

  const fileNumber =
    scenarios.findIndex((item) => item.slug === active.slug) + 1;
  const FileIcon = symbols[active.slug] ?? FileText;
  const source = focused?.doc;
  return (
    <main
      className="workbench"
      style={panels?.style}
      data-file={active.slug}
      data-edition={source?.status}
    >
      <div className="file-tab index-tab" aria-hidden="true">
        <BookOpen size={15} /> Index
      </div>
      <div className="file-tab answer-tab" key={active.slug} aria-hidden="true">
        <FileIcon size={15} />{" "}
        {fileNumber
          ? String(fileNumber).padStart(2, "0") + " / " + active.label
          : "Custom search"}
      </div>
      <div className="file-tab original-tab" aria-hidden="true">
        <FileText size={14} />{" "}
        {source ? source.code + " / v" + source.version : "Source"}
      </div>
      {finding && (
        <QuickFind
          library={library}
          family={focused?.doc.family}
          close={() => setFinding(false)}
          select={navigate}
        />
      )}
      {imports?.open && (
        <Imports
          activity={imports}
          library={library}
          openFile={(doc) => {
            imports.close();
            view({ doc });
          }}
        />
      )}
      <nav className="sidebar" aria-label="Policy navigation" id="policy-vault">
        {nav}
      </nav>
      {panels?.vault}
      <dialog
        ref={setMenu}
        className="nav-drawer"
        aria-label="Choose a question or policy"
      >
        <button
          className="icon clear-menu"
          onClick={() => menu?.close()}
          aria-label="Close menu"
        >
          <X size={21} />
        </button>
        {nav}
      </dialog>
      <article className="answer-panel" id="policy-answer" ref={article}>
        <div className="answer-body" key={active.request.question}>
          <header className="question-header">
            <button
              className="mobile-choice"
              aria-label="Quick find"
              aria-haspopup="dialog"
              onClick={focusTrigger(() => setFinding(true))}
            >
              <Search size={15} /> Quick find
            </button>
            {replay && (
              <span className="eyebrow desktop-crumb">
                {active.request.scope?.mode === "compare"
                  ? "Compare versions"
                  : "Policy question"}
              </span>
            )}
            <button
              ref={guideButton}
              className="guide-toggle"
              aria-expanded={guide}
              aria-controls={guide ? "question-guide" : undefined}
              onClick={() => setGuide(!guide)}
            >
              <BookOpen size={15} />
              {guide ? "Close guide" : "Quick guide"}
            </button>
            {!replay && (
              <span className="mode">
                <span />
                {liveResult
                  ? "Live Gemini"
                  : active.external && !answer.data
                    ? "Gemini requested"
                    : "Local search"}
              </span>
            )}
          </header>
          {guide && (
            <QuestionGuide
              active={active}
              choose={choose}
              close={() => {
                setGuide(false);
                guideButton.current?.focus({ preventScroll: true });
              }}
            />
          )}
          <h1>
            {active.request.question.replaceAll("remote-work", "remote‑work")}
          </h1>
          {dateScope?.effective_on &&
            datedPolicy &&
            gate !== "conflict" &&
            answer.data && (
              <p className="calendar-selected">
                <CalendarRange size={16} />{" "}
                <span>
                  {datedPolicy.title} · v{datedPolicy.version} on{" "}
                  <time dateTime={dateScope.effective_on}>
                    {displayDate(dateScope.effective_on)}
                  </time>
                </span>
              </p>
            )}
          {active.external && externalCatalog !== catalog && (
            <p className="snapshot-note" role="status">
              The library changed. This answer uses the editions available at
              the time of your question.
            </p>
          )}
          {latest && answer.data && gate !== "conflict" && (
            <div className="snapshot-note older-edition" role="status">
              <span>
                {dateScope
                  ? "The current edition took effect on " +
                    displayDate(latest.effective_from) +
                    "."
                  : active.request.scope?.mode === "compare"
                    ? "Both editions have been superseded."
                    : "This edition has been superseded."}
              </span>
              <button onClick={focusTrigger(() => view({ doc: latest }))}>
                Open current v{latest.version} <ArrowRight size={14} />
              </button>
            </div>
          )}
          {answer.isError ? (
            <Failure
              error={answer.error}
              local={Boolean(active.external)}
              retry={() => {
                setProgress(undefined);
                if (active.external) {
                  choose({
                    slug: active.slug,
                    request: active.request,
                    label: active.label,
                  });
                  return;
                }
                void answer.refetch();
              }}
            />
          ) : answer.data ? (
            <Finding
              correction={correction}
              result={answer.data.result}
              focusId={focused?.match?.source.passage_id}
              rule={answer.data.review?.evidence_rule}
              related={related}
              action={
                allowances && (
                  <PurchaseCheck
                    rules={allowances}
                    earlier={earlier}
                    library={library}
                    catalog={catalog}
                  />
                )
              }
              item={active}
              onFocus={(match) => view({ doc: match.source.document, match })}
            />
          ) : (
            <Waiting
              progress={
                progress?.snapshot === snapshot ? progress.value : undefined
              }
            />
          )}
          {answer.data && active.slug === "access" && (
            <div className="explanation role-example">
              <UserRound size={17} />
              <div>
                <p>
                  Switch roles to see how access to the policy changes this
                  answer.
                </p>
                <button
                  className="text-link"
                  onClick={() => changeRole(alternate)}
                >
                  Try as {people[alternate]} <ArrowRight size={15} />
                </button>
              </div>
            </div>
          )}
          {!active.external && (
            <RemoveEvidence item={active} onToggle={toggle} />
          )}
          {answer.data && (
            <div className="answer-inspect">
              {(!correction ||
                answer.data.trace.ranking.some((r) => r.passages.length)) && (
                <button
                  className="inspect-link"
                  aria-haspopup="dialog"
                  onClick={focusTrigger(() => setInspect(true))}
                >
                  <ScanSearch size={16} /> How we searched{" "}
                  <ArrowUpRight size={14} />
                </button>
              )}
              {answer.data.review && (
                <button
                  className="inspect-link"
                  aria-haspopup="dialog"
                  onClick={focusTrigger(() => setChecking(true))}
                >
                  <ListChecks size={16} />
                  Check the answer <ArrowUpRight size={14} />
                </button>
              )}
              {checking && answer.data.review && (
                <AnswerChecks
                  inspection={answer.data}
                  close={() => setChecking(false)}
                  show={(match) => {
                    setChecking(false);
                    view({ doc: match.source.document, match });
                  }}
                />
              )}
              {inspect && (
                <Retrieval
                  question={active.request.question}
                  inspection={answer.data}
                  close={() => setInspect(false)}
                />
              )}
            </div>
          )}
        </div>
        {answer.data && <FileSketch file={active.slug} />}
        {!replay && (
          <SearchForm
            family={active.request.scope?.family ?? focused?.doc.family}
            recover={
              correction || related ? active.request.question : undefined
            }
            editTerm={
              longQuestion ? active.request.question : related?.terms[0]
            }
            documents={library.documents}
            catalog={catalog}
            choose={choose}
            live={library.live}
          />
        )}
        {replay && (
          <footer className="replay-note">
            <Check size={14} /> Saved demo · {scenarios.length} questions about
            fictional policies. No live AI calls.
          </footer>
        )}
      </article>
      {panels?.answer}
      <aside className="source-panel" ref={sourcePanel}>
        {!isSmall && !full && inspector}
      </aside>
      <dialog
        ref={viewer}
        className="source-modal"
        aria-label="Document viewer"
        onClose={(event) => {
          // A nested date picker can close while the document remains open.
          if (event.target === event.currentTarget && !event.currentTarget.open)
            setFull(false);
        }}
      >
        {full && inspector}
      </dialog>
    </main>
  );
}
