import { X } from "lucide-react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { useId } from "react";
import { useModal } from "@/lib/dialog";

export function Sheet({
  title,
  kind,
  close,
  children,
  tools,
}: {
  title: string;
  kind: string;
  close: () => void;
  children: ReactNode;
  tools?: ReactNode;
}) {
  const ref = useModal();
  const id = useId();
  return createPortal(
    <dialog
      ref={ref}
      className={"cv-sheet cv-" + kind}
      aria-labelledby={id}
      onCancel={(event) => {
        if (event.currentTarget === event.target) {
          event.preventDefault();
          close();
        }
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        )
          close();
      }}
    >
      <header className="cv-sheet-title">
        <h2 id={id}>{title}</h2>
        {tools}
        <button
          type="button"
          className="cv-square"
          aria-label="Close"
          onClick={close}
        >
          <X size={20} />
        </button>
      </header>
      <div className="cv-body">{children}</div>
    </dialog>,
    document.body,
  );
}
