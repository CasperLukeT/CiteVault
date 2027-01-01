import { z } from "zod";
import type { Policy } from "./policy";

export function utcToday() {
  return new Date().toISOString().slice(0, 10);
}

const calendarDate = z.iso.date();

function isDay(day: string) {
  return calendarDate.safeParse(day).success && day >= "0001-01-01";
}

// Only published editions enter this timeline. Publication order breaks ties
// when a correction takes effect on the same day. File numbers may have gaps.
export function historyFor(documents: Policy[], family: string) {
  const byDay = new Map<string, Policy>();
  for (const doc of documents) {
    if (
      doc.family !== family ||
      (doc.status !== "active" && doc.status !== "superseded")
    )
      continue;
    const date = doc.effective_from;
    const previous = byDay.get(date);
    if (!previous || doc.version > previous.version) byDay.set(date, doc);
  }
  return [...byDay.values()].sort((a, b) =>
    a.effective_from.localeCompare(b.effective_from),
  );
}

export function editionOn(history: Policy[], day: string, today = utcToday()) {
  if (!isDay(day) || day > today) return;
  const index = history.findLastIndex((doc) => doc.effective_from <= day);
  const doc = history[index];
  if (!doc) return;
  return { doc, next: history[index + 1] };
}

const months = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

// A suggestion for a user to review, never a silent change to a submitted query.
// Numeric dates with an ambiguous month/day order stay in the question.
export function dateSuggestion(text: string) {
  const match =
    /^(.+?)\s+(?:on|as of)\s+(\d{4}-\d{2}-\d{2}|[a-z]+\.? \d{1,2},? \d{4}|\d{1,2} [a-z]+\.? \d{4})([?.]?)$/i.exec(
      text.trim(),
    );
  if (!match?.[1] || !match[2] || match[1].length < 2) return;
  // Picking one endpoint would change the meaning of a comparison.
  if (
    /\b(?:\d{4}[-/]\d|\d{1,2}[-/]\d{1,2}[-/]\d|(?:19|20)\d\d\b)/.test(match[1])
  )
    return;
  const phrase = match[2];
  let day = phrase;
  const [a, b, year] = phrase.toLowerCase().replace(/[.,]/g, "").split(" ");
  if (a && b && year) {
    const [label, number] = /^\d+$/.test(a) ? [b, a] : [a, b];
    const month =
      months.findIndex(
        (m) =>
          m === label ||
          m.slice(0, 3) === label ||
          (label === "sept" && m === "september"),
      ) + 1;
    day =
      year +
      "-" +
      String(month).padStart(2, "0") +
      "-" +
      number.padStart(2, "0");
  }
  if (!isDay(day)) return;
  return { day, question: match[1] + (match[3] ?? "") };
}
