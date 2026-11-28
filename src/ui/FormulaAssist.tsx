import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { callAtCaret, suggest, tokenAtCaret, type FnInfo } from "../engine/functions";
import "./assist.css";

/**
 * Formula help while typing: function suggestions (↑ ↓ to choose, Tab or
 * Return to insert, Esc to dismiss) and a signature hint showing which
 * argument the caret is in.
 */

export interface Assist {
  items: FnInfo[];
  index: number;
  call: { fn: FnInfo; arg: number } | null;
  /** Returns true when the key was handled (the editor should not act on it). */
  onKeyDown: (e: React.KeyboardEvent, apply: (value: string, caret: number) => void) => boolean;
  pick: (i: number, apply: (value: string, caret: number) => void) => void;
}

export function useFormulaAssist(value: string, caret: number | undefined): Assist {
  const [index, setIndex] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<string | null>(null);
  const at = caret ?? value.length;
  const tok = tokenAtCaret(value, at);
  const items = tok && dismissedAt !== value ? suggest(tok.token) : [];
  const call = items.length ? null : callAtCaret(value, at);

  useEffect(() => setIndex(0), [tok?.token]);

  const pick = (i: number, apply: (v: string, c: number) => void) => {
    const fn = items[i];
    if (!fn || !tok) return;
    const next = value.slice(0, tok.start) + fn.name + "(" + value.slice(at);
    apply(next, tok.start + fn.name.length + 1);
  };

  const onKeyDown: Assist["onKeyDown"] = (e, apply) => {
    if (!items.length) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const d = e.key === "ArrowDown" ? 1 : -1;
      setIndex((i) => (i + d + items.length) % items.length);
    } else if (e.key === "Tab" || e.key === "Enter") {
      pick(index, apply);
    } else if (e.key === "Escape") {
      setDismissedAt(value);
    } else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  };

  return { items, index: Math.min(index, Math.max(0, items.length - 1)), call, onKeyDown, pick };
}

export function AssistPopup({
  assist,
  anchor,
  onPick,
}: {
  assist: Assist;
  anchor: DOMRect | null;
  onPick: (i: number) => void;
}) {
  if (!anchor || (!assist.items.length && !assist.call)) return null;
  const style = { left: Math.round(anchor.left), top: Math.round(anchor.bottom + 4) };

  return createPortal(
    assist.items.length ? (
      <ul className="assist" style={style} role="listbox" onMouseDown={(e) => e.preventDefault()}>
        {assist.items.map((fn, i) => (
          <li
            key={fn.name}
            role="option"
            aria-selected={i === assist.index}
            className={i === assist.index ? "is-on" : ""}
            onMouseDown={(e) => {
              e.preventDefault();
              onPick(i);
            }}
          >
            <span className="assist-name">{fn.name}</span>
            <span className="assist-about">{fn.about}</span>
          </li>
        ))}
        <li className="assist-foot" aria-hidden>
          ↑↓ choose · Tab insert · Esc close
        </li>
      </ul>
    ) : (
      <div className="assist-hint" style={style} role="tooltip">
        <b>{assist.call!.fn.name}</b>(
        {assist.call!.fn.args.map((a, i) => (
          <span key={i}>
            {i > 0 && ", "}
            <span className={i === Math.min(assist.call!.arg, assist.call!.fn.args.length - 1) ? "assist-arg" : ""}>{a}</span>
          </span>
        ))}
        )<div className="assist-about">{assist.call!.fn.about}</div>
      </div>
    ),
    document.body,
  );
}
