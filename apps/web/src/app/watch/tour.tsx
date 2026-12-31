"use client";

import { useRef, useState } from "react";
import {
  BookOpen,
  Captions,
  ChevronDown,
  Download,
  Play,
  VolumeX,
} from "lucide-react";

const chapters = [
  {
    start: 0,
    title: "Check the current limit",
    text: "An employee asks about the monthly remote-work allowance. CiteVault shows $300. The highlighted row on page 2 of the current policy gives the category, currency and period.",
  },
  {
    start: 6.75,
    title: "Compare the two editions",
    text: "The previous PDF shows $500 per month. On January 1, 2026, the cap fell to $300. The two rows support a decrease of $200, or 40%.",
  },
  {
    start: 11.75,
    title: "Try a $420 purchase",
    text: "Assume no prior spending in either month. The purchase leaves $80 available on December 31. One day later, $120 exceeds the new limit. The calculation checks the cap only. Claim approval is separate.",
  },
  {
    start: 19.5,
    title: "Find the purchase date rule",
    text: "A paragraph above the table says to use the purchase date. Retrieval X-Ray shows it moving from tenth place after rank fusion to second after reranking. The allowance row selected the section, which also brought in this paragraph.",
  },
  {
    start: 27.75,
    title: "Remove the earlier source",
    text: "With the earlier edition excluded, CiteVault still shows the current $300 cap. It withdraws the comparison and the purchase calculator because both editions are required.",
  },
  {
    start: 32,
    title: "Switch from Employee to HR",
    text: "An employee asks when a sealed case must be escalated. The available policies provide insufficient evidence. The HR view answers the same question with a six-hour deadline and highlights the row naming the Juniper desk. These public views simulate roles.",
  },
];

const folder = (process.env.NEXT_PUBLIC_BASE_PATH ?? "") + "/watch/";

// Repeat the video's embedded text at reading size on narrow screens.
const cues = [
  [0, "Which limit applies to a $420 receipt?"],
  [3.5, "Page 2 sets the monthly cap at $300."],
  [6.75, "On Jan 1, 2026, the cap fell from $500 to $300."],
  [11.75, "Try a $420 purchase."],
  [13.5, "December 31 leaves $80 to spare."],
  [16.5, "One day later, the same receipt is $120 over."],
  [19.5, "The policy says to use the purchase date."],
  [22.75, "How did the date rule rank?"],
  [25, "Reranking moved it from 10th to 2nd."],
  [27.75, "Without v1, only the current limit remains."],
  [32, "Can an employee see the escalation deadline?"],
  [35.75, "HR can verify the six-hour deadline."],
] as const;

function stamp(seconds: number) {
  return "0:" + String(Math.round(seconds)).padStart(2, "0");
}

function Cover({ play }: { play: () => void }) {
  return (
    <button
      className="watch-cover"
      onClick={play}
      aria-label="Play tour (40-second walkthrough)"
    >
      <span className="cover-caption" aria-hidden="true">
        <span className="cover-code">
          NORTHSTAR<span> LABS</span> · HR-104
        </span>
        <span className="cover-title">
          One receipt.
          <br />
          <em>Two limits.</em>
        </span>
        <span className="cover-play">
          <Play size={16} fill="currentColor" /> Play tour
        </span>
      </span>
      <span className="cover-papers" aria-hidden="true">
        <span className="cover-paper old">
          <span>Dec 31, 2025</span>
          <strong>$500</strong>
        </span>
        <span className="cover-paper">
          <span>Jan 1, 2026</span>
          <strong>$300</strong>
          Monthly limit
        </span>
      </span>
    </button>
  );
}

export function Tour() {
  const video = useRef<HTMLVideoElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [time, setTime] = useState(0);
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const chapter =
    chapters.findLast((item) => item.start <= time) ?? chapters[0];
  const caption = cues.findLast(([start]) => start <= time)?.[1];
  async function jump(start: number, fromCover = false) {
    const player = video.current;
    const frame = stage.current;
    if (!frame || !player) return;
    if (frame.getBoundingClientRect().top < 0)
      frame.scrollIntoView({ block: "start" });
    setTime(start);
    if (failed) return;
    setStarted(true);
    if (fromCover) {
      requestAnimationFrame(() => player.focus({ preventScroll: true }));
    }
    try {
      player.currentTime = start;
      await player.play();
    } catch (reason) {
      // Changing chapters or pressing pause can interrupt a pending play().
      if (reason instanceof DOMException && reason.name === "AbortError")
        return;
      if (player.error || player.networkState === player.NETWORK_NO_SOURCE) {
        setFailed(true);
        setTime(start);
      } else setBlocked(true);
    }
  }

  return (
    <>
      <div className="watch-grid">
        <figure>
          <div className="tour-stage" ref={stage}>
            {!started && !failed && <Cover play={() => void jump(0, true)} />}
            <video
              ref={video}
              hidden={failed}
              width={1920}
              height={1080}
              aria-label="CiteVault policy walkthrough"
              aria-describedby="tour-note"
              controls
              muted
              playsInline
              preload="none"
              poster={folder + "cover.webp"}
              onTimeUpdate={(event) => {
                if (!failed) setTime(event.currentTarget.currentTime);
              }}
              onSeeked={(event) => setTime(event.currentTarget.currentTime)}
              onPlaying={() => setBlocked(false)}
              onError={(event) => {
                if (event.currentTarget === event.target) setFailed(true);
              }}
            >
              <source src={folder + "walkthrough.mp4"} type="video/mp4" />
              <source
                src={folder + "walkthrough.webm"}
                type="video/webm"
                onError={() => setFailed(true)}
              />
            </video>
            {failed && chapter && (
              <div className="reading-chapter" aria-live="polite">
                <span className="numeric">{stamp(chapter.start)}</span>
                <h2>{chapter.title}</h2>
                <p>{chapter.text}</p>
              </div>
            )}
            {started && !failed && (
              <p className="watch-caption" aria-hidden="true">
                {caption}
              </p>
            )}
          </div>
          <figcaption>
            <span id="tour-note">
              <span className="numeric">0:40</span>
              <span>
                <Captions size={17} /> English captions
              </span>
              <span>
                <VolumeX size={15} /> Silent
              </span>
            </span>
            <a
              href={folder + "walkthrough.mp4"}
              download="CiteVault.mp4"
              aria-label="Download the MP4"
            >
              <Download size={15} /> MP4
            </a>
          </figcaption>
          {(failed || blocked) && (
            <p className="playback-note" role="status">
              {failed
                ? "Video unavailable. Choose a chapter to read it here or download the MP4."
                : "Press Play in the video to start this chapter."}
            </p>
          )}
        </figure>
        <section className="chapter-list" aria-labelledby="chapters">
          <h2 id="chapters">Chapters</h2>
          <ol>
            {chapters.map(({ start, title }) => (
              <li key={start}>
                <button
                  aria-current={start === chapter?.start ? "step" : undefined}
                  onClick={() => void jump(start)}
                >
                  <span className="numeric">{stamp(start)}</span>
                  <span>{title}</span>
                  {failed ? (
                    <BookOpen size={16} />
                  ) : (
                    <Play size={14} fill="currentColor" />
                  )}
                </button>
              </li>
            ))}
          </ol>
        </section>
      </div>
      <details className="tour-transcript">
        <summary>
          Read the transcript <ChevronDown size={18} />
        </summary>
        <ol>
          {chapters.map(({ start, title, text }) => (
            <li key={start}>
              <span className="numeric">{stamp(start)}</span>
              <div>
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            </li>
          ))}
        </ol>
      </details>
    </>
  );
}
