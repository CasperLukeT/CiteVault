import {
  useEffect,
  useState,
  useSyncExternalStore,
  type MouseEvent,
} from "react";
import { zPersona } from "./generated/zod.gen";
import type { Persona } from "./policy";

export const reportSections = [
  ["cases", "Examples"],
  ["methods", "Search methods"],
  ["budget", "Search speed"],
  ["answers", "Answer quality"],
  ["transfer", "New questions"],
  ["scale", "Role access"],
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

export const indexMethods = [
  "exact",
  "off_40",
  "strict_40",
  "strict_160",
  "relaxed_160",
  "relaxed_160_pool_100",
] as const;
export interface ScalePosition {
  role: Persona;
  method: (typeof indexMethods)[number];
}

export function scalePath({ role, method }: ScalePosition) {
  return "scale/" + role + "/" + method;
}

function scaleRoute(parts: string[]): ScalePosition | undefined {
  const [name, role, label] = parts;
  if (name !== "scale" || parts.length !== 3) return;
  const persona = zPersona.safeParse(role);
  const method = indexMethods.find((m) => label === m);
  if (persona.success && method) return { role: persona.data, method };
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
  scale?: ScalePosition;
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
  const parts = part.split("/");
  const [name, id, label, ...rest] = parts;
  const selection = scaleRoute(parts);
  const reader = readers.find((item) => item === (label ?? "assisted"));
  const link =
    name === "transfer" && id && validCaseId(id) && reader && rest.length === 0
      ? { id, reader }
      : undefined;
  const target = selection ? "scale" : link ? "transfer" : part;
  const section = reportSections.find(([key]) => key === target)?.[0];
  const followUp = link ?? previous?.followUp;
  const scale = selection ?? previous?.scale;
  return {
    visible: true,
    href: hash,
    section: section ?? "cases",
    ...(followUp && { followUp }),
    ...(scale && { scale }),
    sample:
      section || hash === "#results"
        ? (previous?.sample ?? "lost-laptop")
        : part || "lost-laptop",
  };
}

function syncPosition() {
  window.dispatchEvent(new Event("citevault:report"));
}

function subscribeRoute(sync: () => void) {
  const events = ["hashchange", "popstate", "citevault:report"];
  for (const event of events) window.addEventListener(event, sync);
  return () => {
    for (const event of events) window.removeEventListener(event, sync);
  };
}

function claimView() {
  const hash = window.location.hash;
  if (hash === "#claim/report") return "report";
  if (hash === "#claim/library") return "library";
  if (
    !hash ||
    hash === "#claim" ||
    (hash.startsWith("#results") && window.history.state?.fromClaim === true)
  )
    return "desk";
  return null;
}
export function useClaimView() {
  return useSyncExternalStore(subscribeRoute, claimView, () => "desk" as const);
}

export function visitClaims(event: MouseEvent<HTMLAnchorElement>) {
  if (
    event.button ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.shiftKey
  )
    return;
  event.preventDefault();
  event.currentTarget.focus({ preventScroll: true });
  window.history.pushState({ fromDesk: true }, "", event.currentTarget.hash);
  syncPosition();
}
export function backToDesk() {
  if (window.history.state?.fromDesk) {
    window.history.back();
    return;
  }
  window.history.replaceState(window.history.state, "", "#claim");
  syncPosition();
}

function isCover() {
  const hash = window.location.hash;
  return (
    claimView() !== null ||
    hash === "#receipt" ||
    (hash.startsWith("#results") && window.history.state?.fromReceipt === true)
  );
}

export function useCover() {
  return useSyncExternalStore(subscribeRoute, isCover, () => true);
}

export function visitReport(event: MouseEvent<HTMLAnchorElement>) {
  if (
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.shiftKey ||
    event.button !== 0
  )
    return;
  event.preventDefault();
  event.currentTarget.focus({ preventScroll: true });
  openReport(event.currentTarget.hash);
}

// One browser history entry per visit. Switching tabs or selecting a case
// changes the shareable address without adding steps to Back.
export function openReport(href: string) {
  if (href !== "#results" && !href.startsWith("#results/")) return;
  window.history.pushState(
    {
      citeVaultVisit: true,
      fromReceipt: isCover(),
      fromClaim: claimView() !== null,
    },
    "",
    href,
  );
  syncPosition();
}

export function showSection(
  section: Section,
  sample: string,
  position: Pick<ReportPosition, "followUp" | "scale">,
) {
  let part: string = section;
  if (section === "cases") part = sample;
  if (section === "transfer" && position.followUp)
    part = followUpPath(position.followUp);
  if (section === "scale" && position.scale) part = scalePath(position.scale);
  window.history.replaceState(window.history.state, "", "#results/" + part);
  syncPosition();
}

export function showOverview() {
  window.history.replaceState(window.history.state, "", "#results");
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
    location.pathname + location.search + "#workspace",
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
    return subscribeRoute(sync);
  }, []);
  return position;
}
