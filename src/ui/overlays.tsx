import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { useWorkbook } from "../model/store";
import "./overlays.css";

/** App-wide right-click menu and toasts (one host each, rendered by AppShell). */

// ---------- context menu ----------

export type MenuEntry =
  | { label: string; keys?: string; danger?: boolean; disabled?: boolean; onSelect: () => void }
  | { custom: ReactNode }
  | "sep";

interface MenuState {
  menu: { x: number; y: number; items: MenuEntry[] } | null;
}
const useMenu = create<MenuState>()(() => ({ menu: null }));

export function openMenu(at: { clientX: number; clientY: number }, items: MenuEntry[]) {
  useMenu.setState({ menu: { x: at.clientX, y: at.clientY, items } });
}
export const closeMenu = () => useMenu.setState({ menu: null });

export function ContextMenuHost() {
  const menu = useMenu((s) => s.menu);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });

  useLayoutEffect(() => {
    if (!menu || !ref.current) return;
    const { offsetWidth: w, offsetHeight: h } = ref.current;
    setPos({
      left: Math.min(menu.x, window.innerWidth - w - 8),
      top: menu.y + h > window.innerHeight - 8 ? Math.max(8, menu.y - h) : menu.y,
    });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && closeMenu();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeMenu();
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", closeMenu);
    window.addEventListener("wheel", closeMenu, { passive: true });
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", closeMenu);
      window.removeEventListener("wheel", closeMenu);
    };
  }, [menu]);

  if (!menu) return null;
  return createPortal(
    <div ref={ref} className="ctx" style={pos} role="menu" onContextMenu={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
      {menu.items.map((item, i) =>
        item === "sep" ? (
          <div key={i} className="ctx-sep" role="separator" />
        ) : "custom" in item ? (
          <div key={i} className="ctx-custom">
            {item.custom}
          </div>
        ) : (
          <button
            key={i}
            role="menuitem"
            className={`ctx-item ${item.danger ? "is-danger" : ""}`}
            disabled={item.disabled}
            onClick={() => {
              closeMenu();
              item.onSelect();
              useWorkbook.getState().focusGrid();
            }}
          >
            <span>{item.label}</span>
            {item.keys && <kbd>{item.keys}</kbd>}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}

// ---------- toasts ----------

interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}
const useToasts = create<{ toasts: Toast[] }>()(() => ({ toasts: [] }));
let nextId = 1;

export function showToast(text: string, action?: Toast["action"]) {
  const id = nextId++;
  useToasts.setState((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, action }] }));
  setTimeout(() => useToasts.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), action ? 6000 : 3500);
}

export function ToastHost() {
  const toasts = useToasts((s) => s.toasts);
  return createPortal(
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast">
          <span>{t.text}</span>
          {t.action && (
            <button
              onClick={() => {
                t.action!.run();
                useToasts.setState((s) => ({ toasts: s.toasts.filter((x) => x.id !== t.id) }));
                useWorkbook.getState().focusGrid();
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>,
    document.body,
  );
}

/** Undo toast used after destructive-but-undoable actions. */
export function undoToast(text: string) {
  showToast(text, { label: "Undo", run: () => useWorkbook.getState().undo() });
}
