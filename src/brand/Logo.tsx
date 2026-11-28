import { SUTRA } from "./geometry";

interface Props {
  size?: number;
  /** "mark" = accent line on transparent; "tile" = app-icon style rounded square. */
  variant?: "mark" | "tile";
  title?: string;
}

/** The Sankhya "Sutra" logo, themed live via CSS tokens. */
export function Logo({ size = 32, variant = "mark", title = "Sankhya" }: Props) {
  const tile = variant === "tile";
  const ink = tile ? "var(--on-accent)" : "var(--accent)";
  const ring = tile ? "var(--accent)" : "var(--surface)";
  const s = SUTRA;

  return (
    <svg
      width={size}
      height={size}
      viewBox={tile ? "0 0 128 128" : s.markViewBox}
      role="img"
      aria-label={title}
      style={{ display: "block", flex: "none" }}
    >
      {tile && <rect width="128" height="128" rx={s.tileRadius} fill="var(--accent)" />}
      <path d={s.path} fill="none" stroke={ink} strokeWidth={s.stroke} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={s.start.cx} cy={s.start.cy} r={s.start.r} fill={ink} />
      <rect
        x={s.handle.x}
        y={s.handle.y}
        width={s.handle.size}
        height={s.handle.size}
        rx={s.handle.radius}
        fill={ink}
        stroke={ring}
        strokeWidth={s.handle.ring}
      />
    </svg>
  );
}

export function Wordmark({ size = 20 }: { size?: number }) {
  return (
    <span
      style={{
        fontFamily: "var(--font-ui)",
        fontWeight: 620,
        fontSize: size,
        letterSpacing: "-0.025em",
        lineHeight: 1,
        color: "var(--ink)",
      }}
    >
      Sankhya
    </span>
  );
}

/** Icon + wordmark, side by side. */
export function Lockup({ size = 28 }: { size?: number }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: Math.round(size * 0.36) }}>
      <Logo size={size} variant="tile" />
      <Wordmark size={Math.round(size * 0.68)} />
    </span>
  );
}
