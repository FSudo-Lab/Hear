import { useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Small single-series charts in plain HTML (no chart library).
 * One validated hue (#1D6FB8 on white: passes lightness, chroma, 3:1 contrast),
 * bars <= 24px with 4px rounded data-ends square at the baseline, 2px gaps,
 * hairline grid, hover/focus tooltip on every mark, and a table view.
 */
const BAR = "#1D6FB8";
type Row = { label: string; value: number };

function Tip({
  show,
  children,
  className,
}: {
  show: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  if (!show) return null;
  return (
    <span
      role="tooltip"
      className={cn(
        "pointer-events-none absolute z-10 max-w-[min(16rem,calc(100vw-2rem))] whitespace-normal rounded-lg bg-foreground px-2.5 py-1.5 text-xs font-medium text-background shadow-lg",
        className,
      )}
    >
      {children}
    </span>
  );
}

const pct = (v: number, total: number) => (total ? `${Math.round((v / total) * 100)}%` : "0%");

/** Ranked horizontal bars: label on the left, value at the tip. */
export function HBarChart({
  rows,
  total,
  empty = "No data for this range.",
}: {
  rows: Row[];
  total: number;
  empty?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  if (!rows.length) return <p className="py-6 text-sm text-muted-foreground">{empty}</p>;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className="space-y-0.5">
      {rows.map((r, i) => (
        <li key={r.label} className="grid grid-cols-[minmax(96px,42%)_1fr] items-center gap-3">
          <span className="line-clamp-2 text-sm leading-tight text-foreground" title={r.label}>
            {r.label}
          </span>
          <div
            className="relative flex h-8 items-center outline-none"
            tabIndex={0}
            aria-label={`${r.label}: ${r.value} (${pct(r.value, total)})`}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
          >
            <span
              className="h-5 rounded-r-[4px] transition-[filter] focus-visible:outline-none"
              style={{
                width: `max(${(r.value / max) * 82}%, 3px)`,
                background: BAR,
                filter: hover !== null && hover !== i ? "saturate(0.35) opacity(0.55)" : undefined,
              }}
            />
            <span className="ml-2 text-sm font-semibold tabular-nums text-foreground">
              {r.value}
            </span>
            <Tip show={hover === i} className="-top-8 left-0">
              {r.label}: {r.value} · {pct(r.value, total)} of reports
            </Tip>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Columns over time from one baseline; labels the peak and the latest value, tooltip for the rest. */
export function ColumnChart({ rows, unit = "reports" }: { rows: Row[]; unit?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(...rows.map((r) => r.value), 0);
  const top = Math.max(1, Math.ceil(max / 2) * 2);
  const ticks = [top, top / 2, 0];
  const peak = rows.findIndex((r) => r.value === max && max > 0);
  return (
    <div className="grid grid-cols-[auto_1fr] gap-x-2">
      <div className="relative h-44 text-right text-[11px] tabular-nums text-muted-foreground">
        {ticks.map((t) => (
          <span
            key={t}
            className="absolute right-0 -translate-y-1/2"
            style={{ top: `${100 - (t / top) * 100}%` }}
          >
            {t}
          </span>
        ))}
      </div>
      <div className="relative h-44">
        {ticks.map((t) => (
          <span
            key={t}
            aria-hidden
            className="absolute inset-x-0 h-px bg-border"
            style={{ top: `${100 - (t / top) * 100}%` }}
          />
        ))}
        <div className="absolute inset-0 flex items-end justify-around gap-[2px] px-1">
          {rows.map((r, i) => {
            const showLabel = i === peak || i === rows.length - 1;
            return (
              <div
                key={r.label}
                tabIndex={0}
                aria-label={`${r.label}: ${r.value} ${unit}`}
                className="relative flex h-full flex-1 flex-col items-center justify-end outline-none focus-visible:rounded-md focus-visible:ring-2 focus-visible:ring-ring"
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              >
                {showLabel && r.value > 0 && (
                  <span className="mb-1 text-xs font-semibold tabular-nums">{r.value}</span>
                )}
                <span
                  className="w-full max-w-6 rounded-t-[4px] transition-[filter]"
                  style={{
                    height: `${(r.value / top) * 100}%`,
                    minHeight: r.value ? 3 : 0,
                    background: BAR,
                    filter:
                      hover !== null && hover !== i ? "saturate(0.35) opacity(0.55)" : undefined,
                  }}
                />
                <Tip show={hover === i} className="bottom-full mb-1">
                  {r.label}: {r.value} {unit}
                </Tip>
              </div>
            );
          })}
        </div>
      </div>
      <span />
      <div className="flex justify-around px-1 pt-1.5 text-[11px] text-muted-foreground">
        {rows.map((r) => (
          <span key={r.label} className="min-w-0 flex-1 truncate px-0.5 text-center">
            {r.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Accessible table view of the same rows. */
export function DataTable({ rows, total, label }: { rows: Row[]; total: number; label: string }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-border text-left text-xs text-muted-foreground">
          <th className="py-2 font-semibold">{label}</th>
          <th className="py-2 text-right font-semibold">Reports</th>
          <th className="py-2 text-right font-semibold">Share</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.label} className="border-b border-border last:border-0">
            <td className="py-2">{r.label}</td>
            <td className="py-2 text-right tabular-nums">{r.value}</td>
            <td className="py-2 text-right tabular-nums text-muted-foreground">
              {pct(r.value, total)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
