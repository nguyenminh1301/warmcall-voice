export interface LatencySegment {
  label: string;
  ms: number;
  /** CSS colour, normally a design token such as var(--chart-good). */
  color: string;
}

interface LatencyBarProps {
  segments: LatencySegment[];
}

/** Stacked bar showing where a reply's time went. Segment widths are proportional to milliseconds. */
export function LatencyBar({ segments }: LatencyBarProps) {
  const total = segments.reduce((sum, s) => sum + s.ms, 0);
  const description = segments.map((s) => `${s.label} ${String(s.ms)} ms`).join(', ');
  return (
    <div className="wc-latency" role="img" aria-label={`Reply time: ${description}`}>
      {segments.map((s) => (
        <span
          key={s.label}
          title={`${s.label}: ${String(s.ms)} ms`}
          style={{ flex: total > 0 ? s.ms / total : 1, background: s.color }}
        />
      ))}
    </div>
  );
}
