import './app-pages.css';

export interface MoodDay {
  /** YYYY-MM-DD */
  date: string;
  mood: number | null;
  status: string | null;
  calls: number;
}

const WIDTH = 560;
const HEIGHT = 170;
const PAD = { left: 28, right: 16, top: 14, bottom: 30 };

function dayLabel(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) return date;
  return new Date(year, month - 1, day).toLocaleDateString('en-US', { weekday: 'short' });
}

function statusColor(status: string | null): string {
  if (status === 'ok') return 'var(--chart-good)';
  if (status === 'urgent') return 'var(--danger)';
  if (status === 'attention' || status === 'concern') return 'var(--warning)';
  return 'var(--line-strong)';
}

function statusWord(status: string | null): string {
  if (status === 'ok') return 'doing well';
  if (status === 'urgent') return 'needs a person';
  if (status === 'attention' || status === 'concern') return 'needs follow-up';
  return 'no check-in';
}

/** Mood from 1 (low) to 5 (great) for each day of the week, with a dot coloured by that day's wellbeing status. */
export function MoodChart({ days }: { days: MoodDay[] }) {
  const innerW = WIDTH - PAD.left - PAD.right;
  const innerH = HEIGHT - PAD.top - PAD.bottom;
  const x = (index: number) => PAD.left + (days.length <= 1 ? innerW / 2 : (index * innerW) / (days.length - 1));
  const y = (mood: number) => PAD.top + innerH - ((mood - 1) / 4) * innerH;

  const segments: string[] = [];
  let current: string[] = [];
  days.forEach((day, index) => {
    if (day.mood === null) {
      if (current.length > 1) segments.push(current.join(' '));
      current = [];
    } else {
      current.push(`${String(x(index))},${String(y(day.mood))}`);
    }
  });
  if (current.length > 1) segments.push(current.join(' '));

  const summary = days
    .map((day) => `${dayLabel(day.date)}: ${day.mood === null ? 'no mood recorded' : `mood ${String(day.mood)} of 5`}, ${statusWord(day.status)}`)
    .join('; ');

  return (
    <figure style={{ margin: 0 }}>
      <svg viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`} width="100%" role="img" aria-label={`Mood by day this week. ${summary}`}>
        {[1, 3, 5].map((level) => (
          <g key={level}>
            <line x1={PAD.left} x2={WIDTH - PAD.right} y1={y(level)} y2={y(level)} stroke="var(--line)" strokeWidth={1} />
            <text x={PAD.left - 8} y={y(level) + 4} textAnchor="end" fontSize={11} fill="var(--ink-faint)">
              {level}
            </text>
          </g>
        ))}
        {segments.map((points) => (
          <polyline key={points} points={points} fill="none" stroke="var(--ember)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {days.map((day, index) => (
          <g key={day.date}>
            {day.mood !== null && <circle cx={x(index)} cy={y(day.mood)} r={6} fill={statusColor(day.status)} stroke="var(--surface)" strokeWidth={2} />}
            <text x={x(index)} y={HEIGHT - 10} textAnchor="middle" fontSize={11} fill="var(--ink-muted)">
              {dayLabel(day.date)}
            </text>
          </g>
        ))}
      </svg>
      <figcaption className="ap-small">Mood from 1 (low) to 5 (great). Dot colour: green doing well, amber needs follow-up, red needs a person, grey no check-in.</figcaption>
    </figure>
  );
}
