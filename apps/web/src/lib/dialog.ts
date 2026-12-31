import { useLayoutEffect, useRef, type MouseEvent } from "react";

// WebKit does not always focus a clicked button. Native dialogs remember
// the active element at showModal(), so give them a stable return target.
export function focusTrigger(open: () => void) {
  return (event: MouseEvent<HTMLElement>) => {
    event.currentTarget.focus({ preventScroll: true });
    open();
  };
}

// For dialogs that stay open as long as their component is mounted. Close
// before React removes the node, while the browser can still restore focus.
export function useModal() {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  return ref;
}
