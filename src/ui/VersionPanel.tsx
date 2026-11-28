import { Bookmark, Clock, Copy, RotateCcw, X } from "lucide-react";
import { useEffect, useState } from "react";
import { create } from "zustand";
import { listVersions, openVersionAsCopy, restoreVersion, saveVersion, useSession } from "../io/session";
import { parseVersionName, type FileInfo } from "../io/storage";
import { useWorkbook } from "../model/store";
import { showToast } from "./overlays";
import "./versions.css";

const pad = (n: number) => String(n).padStart(2, "0");
const day = (t: number) => {
  const d = new Date(t);
  const today = new Date();
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
};
const time = (t: number) => `${pad(new Date(t).getHours())}:${pad(new Date(t).getMinutes())}`;

/** Side panel: named + automatic snapshots of the open workbook. */
export function VersionPanel() {
  const [versions, setVersions] = useState<FileInfo[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const close = () => useSession.setState({ versionsOpen: false });

  const reload = () => void listVersions().then(setVersions);
  useEffect(reload, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const groups = new Map<string, { file: string; time: number; label: string | null }[]>();
  for (const v of versions ?? []) {
    const p = parseVersionName(v.name);
    const key = day(p.time);
    groups.set(key, [...(groups.get(key) ?? []), { file: v.name, ...p }]);
  }

  return (
    <aside className="vp" aria-label="Version history">
      <header className="vp-head">
        <Clock size={15} strokeWidth={1.75} />
        <h2>Version history</h2>
        <button className="vp-x" aria-label="Close" onClick={close}>
          <X size={15} />
        </button>
      </header>
      <button
        className="vp-save"
        onClick={async () => {
          const label = await askName("Name this version", "e.g. Before Q4 review");
          if (label === null) return;
          await saveVersion(label || "Saved version");
          showToast("Version saved");
          reload();
        }}
      >
        <Bookmark size={14} strokeWidth={1.75} /> Save this version…
        <kbd>⌘S</kbd>
      </button>
      <p className="vp-note">Sankhya keeps a snapshot every 10 minutes while you work, and when you close the workbook.</p>
      <div className="vp-list">
        {versions && versions.length === 0 && <p className="vp-empty">No versions yet.</p>}
        {[...groups].map(([label, items]) => (
          <section key={label}>
            <h3>{label}</h3>
            {items.map((v) => (
              <div key={v.file} className={`vp-item ${picked === v.file ? "is-on" : ""}`} onClick={() => setPicked(v.file)}>
                <span className="vp-time">{time(v.time)}</span>
                <span className={v.label ? "vp-label" : "vp-auto"}>{v.label ?? "Autosaved"}</span>
                {picked === v.file && (
                  <div className="vp-actions">
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        await restoreVersion(v.file);
                        showToast(`Restored the version from ${time(v.time)} — your previous state was kept as a version`);
                        reload();
                      }}
                    >
                      <RotateCcw size={13} /> Restore
                    </button>
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        await openVersionAsCopy(v.file, `${day(v.time)} ${time(v.time)}`.replace(/\//g, "-"));
                      }}
                    >
                      <Copy size={13} /> Open as copy
                    </button>
                  </div>
                )}
              </div>
            ))}
          </section>
        ))}
      </div>
    </aside>
  );
}

// ---------- small naming dialog ----------

interface Ask {
  title: string;
  placeholder: string;
  resolve: (v: string | null) => void;
}
const useAsk = create<{ ask: Ask | null }>()(() => ({ ask: null }));

export function askName(title: string, placeholder = ""): Promise<string | null> {
  return new Promise((resolve) => useAsk.setState({ ask: { title, placeholder, resolve } }));
}

export function AskHost() {
  const ask = useAsk((s) => s.ask);
  const [value, setValue] = useState("");
  useEffect(() => setValue(""), [ask]);
  if (!ask) return null;
  const done = (v: string | null) => {
    useAsk.setState({ ask: null });
    ask.resolve(v);
    useWorkbook.getState().focusGrid();
  };
  return (
    <div className="ask-backdrop" onMouseDown={(e) => e.target === e.currentTarget && done(null)}>
      <form
        className="ask"
        onSubmit={(e) => {
          e.preventDefault();
          done(value.trim());
        }}
      >
        <label>{ask.title}</label>
        <input
          autoFocus
          value={value}
          placeholder={ask.placeholder}
          maxLength={60}
          spellCheck={false}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && done(null)}
        />
        <div className="ask-actions">
          <button type="button" className="btn-ghost" onClick={() => done(null)}>
            Cancel
          </button>
          <button type="submit" className="btn-primary">
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
