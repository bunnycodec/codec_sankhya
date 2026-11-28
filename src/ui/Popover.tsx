import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * A soft floating panel anchored under a toolbar button. Closes on outside
 * click, Escape, or when an item calls `close()`. Mouse-down never steals
 * focus from the grid, so keyboard work continues uninterrupted.
 */
export function Popover({
  button,
  title,
  className = "",
  active = false,
  children,
}: {
  button: ReactNode;
  title: string;
  className?: string;
  active?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const b = btnRef.current!.getBoundingClientRect();
    const w = panelRef.current?.offsetWidth ?? 220;
    setPos({ left: Math.min(b.left, window.innerWidth - w - 8), top: b.bottom + 6 });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!panelRef.current?.contains(e.target as Node) && !btnRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={btnRef}
        className={`${className} ${open || active ? "is-on" : ""}`}
        title={title}
        aria-label={title}
        aria-haspopup="menu"
        aria-expanded={open}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((o) => !o)}
      >
        {button}
      </button>
      {open &&
        createPortal(
          <div ref={panelRef} className="pop" style={pos} role="menu" onMouseDown={(e) => e.preventDefault()}>
            {children(() => setOpen(false))}
          </div>,
          document.body,
        )}
    </>
  );
}
