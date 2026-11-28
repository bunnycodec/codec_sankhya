import { useLayoutEffect, useRef, useState } from "react";
import { a1, cellKey, rangeA1, rangeOf } from "../model/address";
import { step } from "../model/nav";
import { selectActiveSheet, selectSelection, useWorkbook } from "../model/store";
import { AssistPopup, useFormulaAssist } from "./FormulaAssist";

/** Name box + formula bar. Editing here edits the active cell live. */
export function FormulaBar() {
  const sheet = useWorkbook(selectActiveSheet);
  const sel = useWorkbook(selectSelection);
  const editing = useWorkbook((s) => s.editing);
  const inputRef = useRef<HTMLInputElement>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);

  const range = rangeOf(sel.anchor, sel.focus);
  const isRange = range.r0 !== range.r1 || range.c0 !== range.c1;
  const raw = sheet.cells[cellKey(sel.anchor.r, sel.anchor.c)]?.raw ?? "";
  const barEditing = editing?.source === "bar" ? editing : null;
  const value = editing ? editing.value : raw.split("\n")[0];
  const assist = useFormulaAssist(barEditing?.value ?? "", barEditing?.caret);

  // Keep the caret where pointing / autocomplete put it.
  useLayoutEffect(() => {
    const el = inputRef.current!;
    if (!barEditing) return;
    if (barEditing.caret !== undefined && document.activeElement === el && el.selectionStart !== barEditing.caret)
      el.setSelectionRange(barEditing.caret, barEditing.caret);
    setAnchor(el.getBoundingClientRect());
  }, [barEditing?.value, barEditing?.caret]);

  const apply = (v: string, caret: number) => useWorkbook.getState().updateEdit(v, caret);

  const finish = (move: boolean, shift = false) => {
    const s = useWorkbook.getState();
    const pos = s.commitEdit();
    if (pos && move) {
      const next = step(pos, shift ? "up" : "down");
      s.select({ anchor: next, focus: next });
    }
    s.focusGrid();
  };

  return (
    <div className="formula-bar">
      <span className="fb-ref" title={isRange ? rangeA1(range) : a1(sel.anchor)}>
        {a1(sel.anchor)}
      </span>
      <span className="fb-fx">fx</span>
      <input
        ref={inputRef}
        className="fb-input"
        placeholder="Type a value or =formula"
        aria-label="Formula"
        value={value}
        spellCheck={false}
        onFocus={() => {
          const s = useWorkbook.getState();
          if (!s.editing) s.startEdit({ pos: sel.anchor, value: raw, mode: "edit", source: "bar" });
          else if (s.editing.source === "cell") s.startEdit({ ...s.editing, source: "bar" });
        }}
        onChange={(e) => apply(e.target.value, e.target.selectionStart ?? e.target.value.length)}
        onSelect={(e) => {
          // Ignore reports from a stale element (React fires onSelect during keydown).
          const el = e.currentTarget;
          const c = el.selectionStart ?? 0;
          const ed = useWorkbook.getState().editing;
          if (ed?.source === "bar" && el.value === ed.value && c !== ed.caret) useWorkbook.getState().patchEdit({ caret: c });
        }}
        onKeyDown={(e) => {
          if (assist.onKeyDown(e, apply)) return;
          if (e.key === "Enter") {
            e.preventDefault();
            finish(true, e.shiftKey);
          } else if (e.key === "Tab") {
            e.preventDefault();
            finish(false);
          } else if (e.key === "Escape") {
            e.preventDefault();
            useWorkbook.getState().cancelEdit();
            useWorkbook.getState().focusGrid();
          }
        }}
        onBlur={() => {
          if (useWorkbook.getState().editing?.source === "bar") useWorkbook.getState().commitEdit();
        }}
      />
      {barEditing && <AssistPopup assist={assist} anchor={anchor} onPick={(i) => assist.pick(i, apply)} />}
    </div>
  );
}
