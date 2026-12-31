import { useEffect, useState } from "react";

export const reportSections = [
  ["cases", "Case explorer"],
  ["methods", "All methods"],
  ["budget", "Candidate budget"],
  ["answers", "Answers"],
] as const;
export type Section = (typeof reportSections)[number][0];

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
  const section = reportSections.find(([key]) => key === part)?.[0];
  return {
    visible: true,
    href: hash,
    section: section ?? "cases",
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

export function showSection(section: Section, sample: string) {
  const part = section === "cases" ? sample : section;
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
