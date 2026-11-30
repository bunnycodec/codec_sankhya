import { FileUp, FolderOpen, Monitor, Moon, MoreHorizontal, Plus, Search, Sun } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Logo, Lockup } from "../brand/Logo";
import {
  createWorkbook,
  duplicateWorkbook,
  openWorkbook,
  refreshFiles,
  renameWorkbook,
  revealWorkbook,
  trashWorkbook,
  useSession,
  type FileCard,
} from "../io/session";
import { inTauri, pickFolder, setFolder, type PickedFolder } from "../io/storage";
import type { Mode } from "../theme/palettes";
import type { ThemeTokens } from "../theme/palettes";
import { useTheme } from "../theme/ThemeProvider";
import { ContextMenuHost, ToastHost, openMenu, showToast, type MenuEntry } from "./overlays";
import { runImport } from "./commands";
import "./home.css";
import "./versions.css";

/** The start screen: every workbook in the workbooks folder, newest first. */
export function Home() {
  const files = useSession((s) => s.files);
  const loading = useSession((s) => s.loadingFiles);
  const folder = useSession((s) => s.folder);
  const [query, setQuery] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [picked, setPicked] = useState<PickedFolder | null>(null);
  const missing = folder !== null && !folder.found;

  useEffect(() => {
    void refreshFiles();
    document.title = "Sankhya";
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        void createWorkbook();
      } else if (e.metaKey && !e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        void runImport();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? files.filter((f) => f.name.toLowerCase().includes(q)) : files;
  }, [files, query]);

  const create = () => void createWorkbook().catch((e) => showToast(String(e?.message ?? e)));
  const open = (name: string) => void openWorkbook(name).catch((e) => showToast(String(e?.message ?? e)));

  const changeFolder = async () => {
    try {
      const p = await pickFolder();
      if (!p) return;
      if (p.workbooksHere > 0) setPicked(p);
      else await applyFolder(p, false);
    } catch (e) {
      showToast(String((e as Error)?.message ?? e));
    }
  };

  const menuFor = (f: FileCard): MenuEntry[] => [
    { label: "Open", onSelect: () => open(f.name) },
    { label: "Rename", onSelect: () => setRenaming(f.name) },
    { label: "Duplicate", onSelect: () => void duplicateWorkbook(f.name) },
    ...(inTauri() ? [{ label: "Show in Finder", onSelect: () => void revealWorkbook(f.name) }] : []),
    "sep",
    {
      label: "Move to Trash",
      danger: true,
      onSelect: async () => {
        const { undo } = await trashWorkbook(f.name);
        showToast(`Moved “${f.name}” to Trash`, { label: "Undo", run: () => void undo() });
      },
    },
  ];

  return (
    <div className="home">
      <header className="home-bar" data-tauri-drag-region>
        <Lockup size={26} />
        <label className="home-search">
          <Search size={14} strokeWidth={1.75} />
          <input
            placeholder="Search workbooks"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search workbooks"
            spellCheck={false}
          />
        </label>
        <AppearanceButton />
      </header>

      <main className="home-main">
        <div className="home-head">
          <h1>Workbooks</h1>
          {files.length > 0 && <span className="home-count">{files.length}</span>}
          <div className="home-head-actions">
            <button className="btn-ghost" title="Import an Excel (.xlsx) or Sankhya file  ⌘O" onClick={() => void runImport()}>
              <FileUp size={15} strokeWidth={1.75} /> Import…
            </button>
            <button className="btn-primary" onClick={create}>
              <Plus size={15} strokeWidth={2} /> New workbook
            </button>
          </div>
        </div>

        {folder && (
          <div className="home-folder">
            <FolderOpen size={14} strokeWidth={1.75} />
            <button className="home-folder-path" title={`${folder.path}\nClick to show in Finder`} disabled={missing} onClick={() => void revealWorkbook()}>
              {folder.display}
            </button>
            <span aria-hidden>·</span>
            <button className="home-folder-change" onClick={() => void changeFolder()}>
              Change…
            </button>
          </div>
        )}

        {missing ? (
          <div className="home-empty">
            <FolderOpen size={48} strokeWidth={1.25} />
            <h2>Can’t find your workbooks folder</h2>
            <p>
              Sankhya keeps your workbooks in {folder.display}, but that folder isn’t there right now. If it’s on an external drive, connect
              it and try again. If you moved or renamed it, choose it again.
            </p>
            <div className="home-empty-actions">
              <button className="btn-primary" onClick={() => void changeFolder()}>
                <FolderOpen size={15} strokeWidth={1.75} /> Choose folder…
              </button>
              <button className="btn-ghost" onClick={() => void refreshFiles()}>
                Try again
              </button>
            </div>
          </div>
        ) : !loading && files.length === 0 ? (
          <div className="home-empty">
            <Logo size={64} />
            <h2>Your workbooks live here</h2>
            <p>Every workbook saves itself as you work{folder ? `, in ${folder.display}` : ""}.</p>
            <div className="home-empty-actions">
              <button className="btn-primary" onClick={create}>
                <Plus size={15} strokeWidth={2} /> Create your first workbook
              </button>
              <button className="btn-ghost" onClick={() => void runImport()}>
                <FileUp size={15} strokeWidth={1.75} /> Import an Excel file…
              </button>
            </div>
          </div>
        ) : (
          <div className="home-grid">
            <button className="wb-card wb-new" onClick={create}>
              <Plus size={24} strokeWidth={1.5} />
              <span>New workbook</span>
              <kbd>⌘N</kbd>
            </button>
            {shown.map((f) => (
              <article
                key={f.name}
                className="wb-card"
                tabIndex={0}
                onClick={() => renaming !== f.name && open(f.name)}
                onKeyDown={(e) => e.key === "Enter" && renaming !== f.name && open(f.name)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  openMenu(e, menuFor(f));
                }}
              >
                <Preview file={f} />
                <footer>
                  {renaming === f.name ? (
                    <RenameField name={f.name} done={() => setRenaming(null)} />
                  ) : (
                    <div className="wb-meta">
                      <span className="wb-name">{f.name}</span>
                      <span className="wb-sub">
                        {when(f.modified)} · {f.sheets} {f.sheets === 1 ? "sheet" : "sheets"}
                      </span>
                    </div>
                  )}
                  <button
                    className="wb-more"
                    aria-label={`More actions for ${f.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      const r = e.currentTarget.getBoundingClientRect();
                      openMenu({ clientX: r.left, clientY: r.bottom + 4 }, menuFor(f));
                    }}
                  >
                    <MoreHorizontal size={16} />
                  </button>
                </footer>
              </article>
            ))}
            {query && shown.length === 0 && <p className="home-none">No workbooks match “{query}”.</p>}
          </div>
        )}
      </main>
      {picked && <MoveDialog picked={picked} from={folder?.display ?? ""} done={() => setPicked(null)} />}
      <ContextMenuHost />
      <ToastHost />
    </div>
  );
}

// ---------- changing the workbooks folder ----------

const plural = (n: number) => `${n} workbook${n === 1 ? "" : "s"}`;

async function applyFolder(p: PickedFolder, move: boolean) {
  try {
    const r = await setFolder(move);
    await refreshFiles();
    if (r.skipped.length) {
      showToast(
        `Moved ${plural(r.moved.length)}. ${r.skipped.join(", ")} stayed in the old folder, because ${p.display} already has a workbook with that name.`,
      );
    } else showToast(move ? `Moved ${plural(r.moved.length)} to ${p.display}` : `Workbooks now live in ${p.display}`);
  } catch (e) {
    showToast(String((e as Error)?.message ?? e));
  }
}

/** Asked when the current folder has workbooks: move them, or leave them be. */
function MoveDialog({ picked, from, done }: { picked: PickedFolder; from: string; done: () => void }) {
  const n = picked.workbooksHere;
  const go = (move: boolean) => {
    done();
    void applyFolder(picked, move);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && done();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [done]);
  return (
    <div className="ask-backdrop" onMouseDown={(e) => e.target === e.currentTarget && done()}>
      <div className="ask move-dlg" role="dialog" aria-label="Move your workbooks">
        <h2>Move your workbooks?</h2>
        <p>
          You have {plural(n)} in {from}. Move {n === 1 ? "it" : "them"}, with version history, to <strong>{picked.display}</strong>?
        </p>
        <p className="move-dlg-hint">If you leave them, they stay where they are and won’t show up here.</p>
        <div className="ask-actions">
          <button className="btn-ghost" onClick={done}>
            Cancel
          </button>
          <button className="btn-ghost" onClick={() => go(false)}>
            Leave them
          </button>
          <button className="btn-primary" autoFocus onClick={() => go(true)}>
            Move {plural(n)}
          </button>
        </div>
      </div>
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "Today, 14:30" · "Yesterday, 09:12" · "25/12/2026" */
export function when(ms: number): string {
  const d = new Date(ms);
  const today = new Date();
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (sameDay(d, today)) return `Today, ${time}`;
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (sameDay(d, y)) return `Yesterday, ${time}`;
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function RenameField({ name, done }: { name: string; done: () => void }) {
  const [value, setValue] = useState(name);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const commit = async () => {
    const err = await renameWorkbook(name, value);
    if (err) {
      showToast(err);
      ref.current?.focus();
    } else done();
  };
  return (
    <input
      ref={ref}
      className="wb-rename"
      value={value}
      aria-label="Workbook name"
      spellCheck={false}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") void commit();
        if (e.key === "Escape") done();
      }}
      onBlur={done}
    />
  );
}

const MODE_ICON = { auto: Monitor, light: Sun, dark: Moon } as const;
const NEXT_MODE: Record<Mode, Mode> = { auto: "light", light: "dark", dark: "auto" };

export function AppearanceButton() {
  const { mode, setMode } = useTheme();
  const Icon = MODE_ICON[mode];
  return (
    <button className="tbar-btn" title={`Appearance: ${mode} (click to change)`} aria-label={`Appearance: ${mode}`} onClick={() => setMode(NEXT_MODE[mode])}>
      <Icon size={15} strokeWidth={1.75} />
    </button>
  );
}

// ---------- preview thumbnail ----------

// Drawn at a generous size and scaled by CSS to the card width (aspect kept).
const W = 320;
const H = 168;

function Preview({ file }: { file: FileCard }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { tokens } = useTheme();
  useLayoutEffect(() => {
    const c = ref.current!;
    const dpr = window.devicePixelRatio || 1;
    c.width = W * dpr;
    c.height = H * dpr;
    paint(c.getContext("2d")!, file, dpr, tokens);
  }, [file, tokens]);
  return <canvas ref={ref} className="wb-thumb" aria-hidden />;
}

function paint(ctx: CanvasRenderingContext2D, f: FileCard, dpr: number, t: ThemeTokens) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = t.surface;
  ctx.fillRect(0, 0, W, H);
  const cw = 44;
  const rh = 13;
  ctx.strokeStyle = t.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= W; x += cw) (ctx.moveTo(x + 0.5, 0), ctx.lineTo(x + 0.5, H));
  for (let y = 0; y <= H; y += rh) (ctx.moveTo(0, y + 0.5), ctx.lineTo(W, y + 0.5));
  ctx.stroke();
  ctx.font = '500 7.5px "Inter Variable", -apple-system, sans-serif';
  ctx.textBaseline = "middle";
  f.preview.forEach((row, r) =>
    row.forEach((text, c) => {
      if (!text || c * cw > W) return;
      const numeric = /^[-₹\d.,%/:]+$/.test(text);
      ctx.fillStyle = r === 0 ? t.ink : t.inkMuted;
      ctx.textAlign = numeric ? "right" : "left";
      ctx.save();
      ctx.beginPath();
      ctx.rect(c * cw + 1, r * rh, cw - 2, rh);
      ctx.clip();
      ctx.fillText(text, numeric ? (c + 1) * cw - 3 : c * cw + 3, r * rh + rh / 2 + 0.5);
      ctx.restore();
    }),
  );
  // Sheet colour accent along the top edge.
  ctx.fillStyle = f.colour ?? t.accent;
  ctx.fillRect(0, 0, W, 3);
}
