import { useEffect, useState } from "react";

export const reportSections = [
  ["cases", "Case explorer"],
  ["methods", "All methods"],
  ["budget", "Candidate budget"],
  ["answers", "Answers"],
  ["transfer", "New questions"],
] as const;
export type Section = (typeof reportSections)[number][0];
export const initialReaders = [
  "assisted",
  "local",
  "offline",
  "extraction",
] as const;
export const readers = [...initialReaders, "updated"] as const;
export interface FollowUpPosition {
  id: string;
  reader: (typeof readers)[number];
}

export function followUpPath({ id, reader }: FollowUpPosition) {
  return (
    "transfer/" +
    encodeURIComponent(id) +
    (reader === "assisted" ? "" : "/" + reader)
  );
}

export function validCaseId(id: string) {
  return (
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) &&
    !reportSections.some(([name]) => name === id)
  );
}

export interface ReportPosition {
  visible: boolean;
  href: string;
  section: Section;
  sample: string;
  followUp?: FollowUpPosition;
}

export function readPosition(
  previous: ReportPosition | null,
  hash: string,
): ReportPosition | null {
  if (hash !== "#results" && !hash.startsWith("#results/"))
    return previous?.visible ? { ...previous, visible: false } : previous;
  if (previous?.href === hash)
    return previous.visible ? previous : { ...previous, visible: true };

  const part = hash.slice("#results/".length);
  const [name, id, label, ...rest] = part.split("/");
  const reader = readers.find((item) => item === (label ?? "assisted"));
  const link =
    name === "transfer" && id && validCaseId(id) && reader && rest.length === 0
      ? { id, reader }
      : undefined;
  const section = link
    ? "transfer"
    : reportSections.find(([key]) => key === part)?.[0];
  const followUp = link ?? previous?.followUp;
  return {
    visible: true,
    href: hash,
    section: section ?? "cases",
    ...(followUp && { followUp }),
    sample: section
      ? (previous?.sample ?? "lost-laptop")
      : part || "lost-laptop",
  };
}

function syncPosition() {
  window.dispatchEvent(new Event("citevault:report"));
}

// One browser history entry per visit. Switching tabs or selecting a case
// changes the shareable address without adding steps to Back.
export function openReport(href: string) {
  if (href !== "#results" && !href.startsWith("#results/")) return;
  window.history.pushState({ citeVaultVisit: true }, "", href);
  syncPosition();
}

export function showSection(
  section: Section,
  sample: string,
  followUp?: FollowUpPosition,
) {
  const part =
    section === "cases"
      ? sample
      : section === "transfer" && followUp
        ? followUpPath(followUp)
        : section;
  window.history.replaceState(window.history.state, "", "#results/" + part);
  syncPosition();
}

export function closeReport() {
  if (window.history.state?.citeVaultVisit === true) {
    window.history.back();
    return;
  }
  window.history.replaceState(
    window.history.state,
    "",
    location.pathname + location.search,
  );
  syncPosition();
}

export function useReportPosition() {
  const [position, setPosition] = useState<ReportPosition | null>(null);
  useEffect(() => {
    const sync = () => {
      const hash = window.location.hash;
      setPosition((previous) => readPosition(previous, hash));
    };
    sync();
    const events = ["hashchange", "popstate", "citevault:report"];
    for (const event of events) window.addEventListener(event, sync);
    return () => {
      for (const event of events) window.removeEventListener(event, sync);
    };
  }, []);
  return position;
}
