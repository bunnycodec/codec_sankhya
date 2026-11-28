import { ArrowDown, ArrowUp, ChartColumn, ChartLine, ChartPie, Copy, Highlighter, ListChecks, Plus, Trash2, X } from "lucide-react";
import { CHART_PALETTE, duplicateChart, removeChart, updateChart } from "../model/chart";
import { selectChart } from "../grid/ChartLayer";
import type { ChartSpec, ChartType } from "../model/types";
import { useEffect, useState, type ReactNode } from "react";
import { rangeOf } from "../model/address";
import { CF_KINDS, CF_RAMP, CF_STYLES, addRule, describeRule, moveRule, removeRule, updateRule } from "../model/cf";
import { parseRange, rangeText } from "../model/ranges";
import { selectActiveSheet, selectSelection, useWorkbook } from "../model/store";
import { FILL_COLOURS, TEXT_COLOURS, swatch } from "../model/style";
import type { CfKind, CfRule, Validation, ValidationKind } from "../model/types";
import { VALIDATION_KINDS, addValidation, listItems, removeValidation, updateValidation } from "../model/validation";
import { useTheme } from "../theme/ThemeProvider";
import { closePanel, usePanel } from "./panels";
import "./data.css";

/** Side panels for the sheet's conditional formatting rules and validation rules. */
export function RulesPanel() {
  const panel = usePanel((s) => s.panel);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !(e.target as HTMLElement).closest?.(".rp-form")) closePanel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  if (panel === "cf") return <CfPanel />;
  if (panel === "dv") return <DvPanel />;
  if (panel === "chart") return <ChartPanel />;
  return null;
}

const selectionText = () => {
  const s = useWorkbook.getState();
  const sel = selectSelection(s);
  return rangeText(rangeOf(sel.anchor, sel.focus));
};

function Shell({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <aside className="vp rp" aria-label={title}>
      <header className="vp-head">
        {icon}
        <h2>{title}</h2>
        <button
          className="vp-x"
          aria-label="Close"
          onClick={() => {
            closePanel();
            useWorkbook.getState().focusGrid();
          }}
        >
          <X size={15} />
        </button>
      </header>
      {children}
    </aside>
  );
}

function RangeField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const bad = !parseRange(value);
  return (
    <label className="rp-field">
      <span>Apply to</span>
      <div className="rp-range">
        <input className={bad ? "is-bad" : ""} value={value} spellCheck={false} onChange={(e) => onChange(e.target.value.toUpperCase())} />
        <button type="button" className="btn-ghost" title="Use the selected cells" onClick={() => onChange(selectionText())}>
          Use selection
        </button>
      </div>
    </label>
  );
}

// ---------- conditional formatting ----------

interface CfDraft {
  id?: string;
  range: string;
  kind: CfKind;
  a: string;
  b: string;
  style: CfRule["style"];
}

function CfPanel() {
  const rules = useWorkbook((s) => selectActiveSheet(s).rules) ?? [];
  const sheetId = useWorkbook((s) => s.activeSheetId);
  const [draft, setDraft] = useState<CfDraft | null>(null);
  useEffect(() => setDraft(null), [sheetId]);

  const fresh = (): CfDraft => ({ range: selectionText(), kind: "gt", a: "", b: "", style: CF_STYLES[0].style });

  return (
    <Shell icon={<Highlighter size={15} strokeWidth={1.75} />} title="Conditional formatting">
      {draft ? (
        <CfForm draft={draft} setDraft={setDraft} done={() => setDraft(null)} />
      ) : (
        <>
          <button className="vp-save" onClick={() => setDraft(fresh())}>
            <Plus size={14} strokeWidth={2} /> New rule
          </button>
          <p className="vp-note">Colour cells by their values. When rules overlap, the higher one wins.</p>
          <div className="vp-list">
            {rules.length === 0 && <p className="vp-empty">No rules on this sheet yet.</p>}
            {rules.map((r, i) => (
              <div
                key={r.id}
                className="rp-item"
                role="button"
                tabIndex={0}
                onClick={() => setDraft({ id: r.id, range: rangeText(r.range), kind: r.kind, a: r.a ?? "", b: r.b ?? "", style: r.style })}
              >
                <StyleChip kind={r.kind} style={r.style} />
                <div className="rp-text">
                  <span>{describeRule(r)}</span>
                  <em>{rangeText(r.range)}</em>
                </div>
                <div className="rp-tools" onClick={(e) => e.stopPropagation()}>
                  <button title="Higher priority" aria-label="Move up" disabled={i === 0} onClick={() => moveRule(r.id, -1)}>
                    <ArrowUp size={13} />
                  </button>
                  <button title="Lower priority" aria-label="Move down" disabled={i === rules.length - 1} onClick={() => moveRule(r.id, 1)}>
                    <ArrowDown size={13} />
                  </button>
                  <button title="Delete rule" aria-label="Delete rule" onClick={() => removeRule(r.id)}>
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </Shell>
  );
}

function StyleChip({ kind, style }: { kind: CfKind; style: CfRule["style"] }) {
  const { resolved } = useTheme();
  if (kind === "bar" || kind === "scale") {
    const c = swatch(TEXT_COLOURS, style.fill ?? "teal", resolved);
    return (
      <span className={`rp-chip rp-chip--${kind}`} style={{ ["--c" as string]: c }}>
        <i />
        <i />
        <i />
      </span>
    );
  }
  return (
    <span
      className="rp-chip"
      style={{
        background: swatch(FILL_COLOURS, style.fill, resolved) ?? "var(--surface)",
        color: swatch(TEXT_COLOURS, style.color, resolved) ?? "var(--ink)",
        fontWeight: style.b ? 700 : 560,
      }}
    >
      Aa
    </span>
  );
}

function CfForm({ draft, setDraft, done }: { draft: CfDraft; setDraft: (d: CfDraft) => void; done: () => void }) {
  const kind = CF_KINDS.find((k) => k.id === draft.kind)!;
  const ramp = draft.kind === "bar" || draft.kind === "scale";
  const range = parseRange(draft.range);
  const needs = kind.inputs >= 1 && !draft.a.trim() ? "a" : kind.inputs === 2 && !draft.b.trim() ? "b" : null;
  const set = (patch: Partial<CfDraft>) => setDraft({ ...draft, ...patch });
  const { resolved } = useTheme();

  const save = () => {
    if (!range || needs) return;
    const rule = {
      range,
      kind: draft.kind,
      ...(kind.inputs >= 1 && { a: draft.a.trim() }),
      ...(kind.inputs === 2 && { b: draft.b.trim() }),
      style: ramp ? { fill: draft.style.fill && CF_RAMP.includes(draft.style.fill) ? draft.style.fill : "teal" } : draft.style,
    };
    if (draft.id) updateRule({ ...rule, id: draft.id });
    else addRule(rule);
    done();
  };

  return (
    <form
      className="rp-form"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), done())}
    >
      <h3>{draft.id ? "Edit rule" : "New rule"}</h3>
      <RangeField value={draft.range} onChange={(range) => set({ range })} />
      <label className="rp-field">
        <span>Format cells if</span>
        <select value={draft.kind} onChange={(e) => set({ kind: e.target.value as CfKind })}>
          {CF_KINDS.map((k) => (
            <option key={k.id} value={k.id}>
              {k.label}
            </option>
          ))}
        </select>
      </label>
      {kind.inputs >= 1 && (
        <div className="rp-pair">
          <input autoFocus value={draft.a} placeholder={kind.hint ?? (kind.inputs === 2 ? "From" : "Value")} spellCheck={false} onChange={(e) => set({ a: e.target.value })} />
          {kind.inputs === 2 && (
            <>
              <span>and</span>
              <input value={draft.b} placeholder="To" spellCheck={false} onChange={(e) => set({ b: e.target.value })} />
            </>
          )}
        </div>
      )}
      <div className="rp-field">
        <span>{ramp ? "Colour" : "Formatting"}</span>
        {ramp ? (
          <div className="rp-ramp">
            {CF_RAMP.map((id) => (
              <button
                type="button"
                key={id}
                aria-label={id}
                className={(draft.style.fill ?? "teal") === id ? "is-on" : ""}
                style={{ background: swatch(TEXT_COLOURS, id, resolved) }}
                onClick={() => set({ style: { fill: id } })}
              />
            ))}
          </div>
        ) : (
          <div className="rp-styles">
            {CF_STYLES.map((p) => (
              <button
                type="button"
                key={p.id}
                title={p.label}
                aria-label={p.label}
                className={sameStyle(draft.style, p.style) ? "is-on" : ""}
                onClick={() => set({ style: p.style })}
              >
                <StyleChip kind="gt" style={p.style} />
              </button>
            ))}
          </div>
        )}
      </div>
      {(draft.kind === "overdue" || draft.kind === "today" || draft.kind === "next7") && (
        <p className="rp-hint">Works on dates typed as DD/MM/YYYY (or formatted as Date).</p>
      )}
      <div className="ask-actions">
        <button type="button" className="btn-ghost" onClick={done}>
          Cancel
        </button>
        <button type="submit" className="btn-primary" disabled={!range || !!needs}>
          {draft.id ? "Save" : "Add rule"}
        </button>
      </div>
    </form>
  );
}

const sameStyle = (a: CfRule["style"], b: CfRule["style"]) => a.fill === b.fill && a.color === b.color && !!a.b === !!b.b;

// ---------- data validation ----------

interface DvDraft {
  id?: string;
  range: string;
  kind: ValidationKind;
  items: string;
  fromCells: boolean;
  cells: string;
  min: string;
  max: string;
  whole: boolean;
  strict: boolean;
}

function describeValidation(v: Validation, items: string[]): string {
  switch (v.kind) {
    case "list":
      return items.length ? `Dropdown: ${items.slice(0, 4).join(", ")}${items.length > 4 ? "…" : ""}` : "Dropdown (no items)";
    case "checkbox":
      return "Checkbox";
    case "number":
      return `${v.whole ? "Whole number" : "Number"}${limits(v)}`;
    case "date":
      return `Date${limits(v)}`;
    case "length":
      return `Text length${limits(v)}`;
  }
}

const limits = (v: Validation) => (v.min && v.max ? ` ${v.min} – ${v.max}` : v.min ? ` ≥ ${v.min}` : v.max ? ` ≤ ${v.max}` : "");

function DvPanel() {
  const workbook = useWorkbook((s) => s.workbook);
  const sheet = useWorkbook(selectActiveSheet);
  const list = sheet.validations ?? [];
  const [draft, setDraft] = useState<DvDraft | null>(null);
  useEffect(() => setDraft(null), [sheet.id]);

  const fresh = (): DvDraft => ({ range: selectionText(), kind: "list", items: "", fromCells: false, cells: "", min: "", max: "", whole: false, strict: true });
  const startNew = usePanel((s) => s.startNew);
  useEffect(() => {
    if (!startNew) return;
    setDraft(fresh());
    usePanel.setState({ startNew: false });
  }, [startNew]);

  return (
    <Shell icon={<ListChecks size={15} strokeWidth={1.75} />} title="Data validation">
      {draft ? (
        <DvForm draft={draft} setDraft={setDraft} done={() => setDraft(null)} />
      ) : (
        <>
          <button className="vp-save" onClick={() => setDraft(fresh())}>
            <Plus size={14} strokeWidth={2} /> New rule
          </button>
          <p className="vp-note">Dropdown lists, checkboxes and limits on what can be typed.</p>
          <div className="vp-list">
            {list.length === 0 && <p className="vp-empty">No validation on this sheet yet.</p>}
            {list.map((v) => (
              <div
                key={v.id}
                className="rp-item"
                role="button"
                tabIndex={0}
                onClick={() => {
                  const fromCells = !!v.source?.startsWith("=");
                  setDraft({
                    id: v.id,
                    range: rangeText(v.range),
                    kind: v.kind,
                    items: fromCells ? "" : listItems(workbook, sheet, v).join("\n"),
                    fromCells,
                    cells: fromCells ? v.source!.slice(1) : "",
                    min: v.min ?? "",
                    max: v.max ?? "",
                    whole: !!v.whole,
                    strict: v.strict,
                  });
                }}
              >
                <span className="rp-kind">{VALIDATION_KINDS.find((k) => k.id === v.kind)!.label[0]}</span>
                <div className="rp-text">
                  <span>{describeValidation(v, listItems(workbook, sheet, v))}</span>
                  <em>
                    {rangeText(v.range)}
                    {v.kind !== "checkbox" && (v.strict ? " · rejects invalid" : " · flags invalid")}
                  </em>
                </div>
                <div className="rp-tools" onClick={(e) => e.stopPropagation()}>
                  <button title="Remove" aria-label="Remove validation" onClick={() => removeValidation(v.id)}>
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </Shell>
  );
}

function DvForm({ draft, setDraft, done }: { draft: DvDraft; setDraft: (d: DvDraft) => void; done: () => void }) {
  const set = (patch: Partial<DvDraft>) => setDraft({ ...draft, ...patch });
  const range = parseRange(draft.range);
  const cellsOk = !draft.fromCells || /^\s*(('[^']+'|[A-Za-z_][\w.]*)!)?\$?[A-Za-z]{1,2}\$?\d+(:\$?[A-Za-z]{1,2}\$?\d+)?\s*$/.test(draft.cells);
  const listOk = draft.kind !== "list" || (draft.fromCells ? cellsOk && !!draft.cells.trim() : !!draft.items.trim());
  const ok = !!range && listOk;

  const save = () => {
    if (!ok) return;
    const v: Omit<Validation, "id"> = {
      range: range!,
      kind: draft.kind,
      strict: draft.kind === "checkbox" ? true : draft.strict,
      ...(draft.kind === "list" && {
        source: draft.fromCells ? "=" + draft.cells.trim() : draft.items.split(/\n/).map((x) => x.trim()).filter(Boolean).join("\n"),
      }),
      ...((draft.kind === "number" || draft.kind === "date" || draft.kind === "length") && {
        ...(draft.min.trim() && { min: draft.min.trim() }),
        ...(draft.max.trim() && { max: draft.max.trim() }),
      }),
      ...(draft.kind === "number" && draft.whole && { whole: true }),
    };
    if (draft.id) updateValidation({ ...v, id: draft.id });
    else addValidation(v);
    done();
  };

  const placeholders = draft.kind === "date" ? ["From (DD/MM/YYYY)", "To"] : ["Minimum", "Maximum"];

  return (
    <form
      className="rp-form"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), done())}
    >
      <h3>{draft.id ? "Edit validation" : "New validation"}</h3>
      <RangeField value={draft.range} onChange={(range) => set({ range })} />
      <label className="rp-field">
        <span>Allow</span>
        <select value={draft.kind} onChange={(e) => set({ kind: e.target.value as ValidationKind })}>
          {VALIDATION_KINDS.map((k) => (
            <option key={k.id} value={k.id}>
              {k.label}
            </option>
          ))}
        </select>
      </label>

      {draft.kind === "list" && (
        <>
          <div className="rp-seg" role="radiogroup">
            <button type="button" className={!draft.fromCells ? "is-on" : ""} onClick={() => set({ fromCells: false })}>
              Type items
            </button>
            <button type="button" className={draft.fromCells ? "is-on" : ""} onClick={() => set({ fromCells: true })}>
              Use cells
            </button>
          </div>
          {draft.fromCells ? (
            <input
              autoFocus
              className={cellsOk ? "" : "is-bad"}
              value={draft.cells}
              placeholder="e.g. H2:H8 or Lists!A1:A10"
              spellCheck={false}
              onChange={(e) => set({ cells: e.target.value })}
            />
          ) : (
            <textarea
              autoFocus
              rows={5}
              value={draft.items}
              placeholder={"One item per line\nTo do\nIn progress\nDone"}
              spellCheck={false}
              onChange={(e) => set({ items: e.target.value })}
            />
          )}
        </>
      )}

      {(draft.kind === "number" || draft.kind === "date" || draft.kind === "length") && (
        <div className="rp-pair">
          <input value={draft.min} placeholder={placeholders[0]} spellCheck={false} onChange={(e) => set({ min: e.target.value })} />
          <span>to</span>
          <input value={draft.max} placeholder={placeholders[1]} spellCheck={false} onChange={(e) => set({ max: e.target.value })} />
        </div>
      )}
      {draft.kind === "number" && (
        <label className="rp-toggle">
          <input type="checkbox" checked={draft.whole} onChange={(e) => set({ whole: e.target.checked })} /> Whole numbers only
        </label>
      )}
      {draft.kind === "checkbox" ? (
        <p className="rp-hint">
          Each cell shows a checkbox; ticked stores TRUE. Click or press Space to tick. Count ticks with =COUNTIF(range, TRUE).
        </p>
      ) : (
        <label className="rp-toggle">
          <input type="checkbox" checked={draft.strict} onChange={(e) => set({ strict: e.target.checked })} /> Reject invalid entries
          <em>{draft.strict ? "" : "(they're accepted and marked)"}</em>
        </label>
      )}
      <div className="ask-actions">
        <button type="button" className="btn-ghost" onClick={done}>
          Cancel
        </button>
        <button type="submit" className="btn-primary" disabled={!ok}>
          {draft.id ? "Save" : "Add"}
        </button>
      </div>
    </form>
  );
}

// ---------- chart ----------

const CHART_TYPES: { id: ChartType; label: string; icon: typeof ChartColumn }[] = [
  { id: "bar", label: "Bar", icon: ChartColumn },
  { id: "line", label: "Line", icon: ChartLine },
  { id: "pie", label: "Pie", icon: ChartPie },
];

function ChartPanel() {
  const chartId = usePanel((s) => s.chartId);
  const spec = useWorkbook((s) => selectActiveSheet(s).charts?.find((c) => c.id === chartId));
  const { resolved } = useTheme();
  useEffect(() => {
    if (!spec) closePanel();
  }, [spec]);
  if (!spec) return null;
  const set = (patch: Partial<ChartSpec>) => updateChart(spec.id, patch);

  return (
    <Shell icon={<ChartColumn size={15} strokeWidth={1.75} />} title="Chart">
      <div className="rp-form" key={spec.id}>
        <div className="rp-seg rp-seg--3" role="radiogroup" aria-label="Chart type">
          {CHART_TYPES.map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={spec.type === t.id} className={spec.type === t.id ? "is-on" : ""} onClick={() => set({ type: t.id, ...(t.id === "pie" && { legend: true }) })}>
              <t.icon size={14} strokeWidth={1.75} /> {t.label}
            </button>
          ))}
        </div>
        <CommitField label="Title" value={spec.title ?? ""} placeholder="Add a title" onCommit={(v) => set({ title: v.trim() || undefined })} />
        <CommitField
          label="Data"
          value={rangeText(spec.range)}
          mono
          validate={(v) => !!parseRange(v)}
          onCommit={(v) => {
            const range = parseRange(v);
            if (range) set({ range });
          }}
          action={{ label: "Use selection", run: () => set({ range: parseRange(selectionText())! }) }}
        />
        <div className="rp-field">
          <span>Options</span>
          {spec.type === "bar" && (
            <>
              <Toggle on={!!spec.horizontal} label="Horizontal bars" set={(v) => set({ horizontal: v || undefined })} />
              <Toggle on={!!spec.stacked} label="Stack series" set={(v) => set({ stacked: v || undefined })} />
            </>
          )}
          {spec.type === "line" && (
            <>
              <Toggle on={!!spec.smooth} label="Smooth lines" set={(v) => set({ smooth: v || undefined })} />
              <Toggle on={!!spec.area} label="Fill area" set={(v) => set({ area: v || undefined })} />
              {spec.area && <Toggle on={!!spec.stacked} label="Stack series" set={(v) => set({ stacked: v || undefined })} />}
            </>
          )}
          {spec.type === "pie" && <Toggle on={!!spec.donut} label="Doughnut" set={(v) => set({ donut: v || undefined })} />}
          <Toggle on={!!spec.legend} label="Show legend" set={(v) => set({ legend: v || undefined })} />
        </div>
        <div className="rp-field">
          <span>Colours</span>
          <div className="rp-ramp">
            {CHART_PALETTE.slice(0, 6).map((id) => (
              <button
                type="button"
                key={id}
                aria-label={`Start with ${id}`}
                className={(spec.colour ?? "teal") === id ? "is-on" : ""}
                style={{ background: swatch(TEXT_COLOURS, id, resolved) }}
                onClick={() => set({ colour: id === "teal" ? undefined : id })}
              />
            ))}
          </div>
        </div>
        <p className="rp-hint">
          A text first column becomes the labels; a header row names each series. Drag the chart to move it, its corners to resize.
        </p>
        <div className="ask-actions rp-chart-actions">
          <button type="button" className="btn-ghost" onClick={() => selectChart(duplicateChart(spec.id))}>
            <Copy size={14} /> Duplicate
          </button>
          <button
            type="button"
            className="btn-ghost is-danger"
            onClick={() => {
              removeChart(spec.id);
              useWorkbook.getState().focusGrid();
            }}
          >
            <Trash2 size={14} /> Delete
          </button>
        </div>
      </div>
    </Shell>
  );
}

function Toggle({ on, label, set }: { on: boolean; label: string; set: (v: boolean) => void }) {
  return (
    <label className="rp-toggle">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /> {label}
    </label>
  );
}

/** A text field that writes on Enter / blur (one undo step), not per keystroke. */
function CommitField({
  label,
  value,
  placeholder,
  mono,
  validate,
  onCommit,
  action,
}: {
  label: string;
  value: string;
  placeholder?: string;
  mono?: boolean;
  validate?: (v: string) => boolean;
  onCommit: (v: string) => void;
  action?: { label: string; run: () => void };
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const bad = validate ? !validate(v) : false;
  const commit = () => {
    if (!bad && v !== value) onCommit(v);
    if (bad) setV(value);
  };
  const input = (
    <input
      className={`${bad ? "is-bad" : ""} ${mono ? "rp-num" : ""}`}
      value={v}
      placeholder={placeholder}
      spellCheck={false}
      onChange={(e) => setV(mono ? e.target.value.toUpperCase() : e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
        if (e.key === "Escape") {
          setV(value);
          e.stopPropagation();
        }
      }}
    />
  );
  return (
    <label className="rp-field">
      <span>{label}</span>
      {action ? (
        <div className="rp-range">
          {input}
          <button type="button" className="btn-ghost" onClick={action.run}>
            {action.label}
          </button>
        </div>
      ) : (
        input
      )}
    </label>
  );
}
