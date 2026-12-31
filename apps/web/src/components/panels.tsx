import {
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import { columns, within, type Preferences, type Range } from "@/lib/panels";
import "./panels.css";

interface Props {
  region: string;
  label: string;
  range: Range;
  change: (value: number | null) => void;
}

function Divider({ region, label, range, change }: Props) {
  const grip = useRef<{ x: number; value: number } | null>(null);
  const { min, max, value } = range;
  function adjust(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 48 : 12;
    let next: number | null;
    switch (event.key) {
      case "ArrowLeft":
        next = value - step;
        break;
      case "ArrowRight":
        next = value + step;
        break;
      case "Home":
        next = min;
        break;
      case "End":
        next = max;
        break;
      case "Enter":
        next = null;
        break;
      default:
        return;
    }
    event.preventDefault();
    change(next === null ? null : within(next, min, max));
  }
  return (
    <div
      role="separator"
      aria-controls={region}
      aria-label={label}
      tabIndex={0}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={value + " pixels"}
      aria-orientation="vertical"
      title={
        label +
        ". Drag or use the arrow keys. Double-click or press Enter to reset."
      }
      className={"panel-divider divider-" + region}
      onKeyDown={adjust}
      onDoubleClick={() => change(null)}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        grip.current = { x: event.clientX, value };
      }}
      onPointerMove={(event) => {
        const start = grip.current;
        if (!start || !event.currentTarget.hasPointerCapture(event.pointerId))
          return;
        change(within(start.value + event.clientX - start.x, min, max));
      }}
      onLostPointerCapture={() => {
        grip.current = null;
      }}
    />
  );
}

function listen(update: () => void) {
  window.addEventListener("resize", update);
  return () => window.removeEventListener("resize", update);
}

export function usePanels() {
  const [preferences, setPreferences] = useState<Preferences>({});
  const width = useSyncExternalStore(
    listen,
    () => document.documentElement.clientWidth,
    () => 0,
  );
  const sizes = columns(width, preferences);
  if (!sizes) return null;
  return {
    style: {
      gridTemplateColumns:
        sizes.vault.value + "px " + sizes.answer.value + "px minmax(0, 1fr)",
    },
    vault: (
      <Divider
        label="Resize policy navigation"
        region="policy-vault"
        range={sizes.vault}
        change={(next) => {
          setPreferences((prev) => ({ ...prev, vault: next }));
        }}
      />
    ),
    answer: (
      <Divider
        label="Resize answer"
        region="policy-answer"
        range={sizes.answer}
        change={(next) => {
          setPreferences((prev) => ({
            ...prev,
            split: next !== null ? next / sizes.available : null,
          }));
        }}
      />
    ),
  };
}
