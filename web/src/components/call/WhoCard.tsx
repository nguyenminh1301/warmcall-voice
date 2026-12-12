import { formatClock } from '../../pages/live/format';
import { PersonIcon } from './icons';
import './call.css';

export interface Coordinator {
  /** Display name, or null when the call data does not say who joined. */
  name: string | null;
  photo: string | null;
}

interface WhoCardProps {
  mode: 'wren' | 'handoff' | 'person';
  seconds: number;
  muted: boolean;
  coordinator: Coordinator;
}

function WrenMark({ size = 56 }: { size?: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-sand"
      style={{ width: size, height: size }}
    >
      <img src="/brand/logo/warmcall-symbol.svg" alt="" className="size-[60%]" />
    </span>
  );
}

function PersonPhoto({ coordinator, ring }: { coordinator: Coordinator; ring: boolean }) {
  const ringClass = ring ? 'ring-[3px] ring-[#16a34a] ring-offset-2' : '';
  if (coordinator.photo !== null) {
    return (
      <img
        src={coordinator.photo}
        alt={coordinator.name ?? 'Care coordinator'}
        className={`size-14 shrink-0 rounded-full object-cover ${ringClass}`}
      />
    );
  }
  return (
    <span
      role="img"
      aria-label="Care coordinator"
      className={`inline-flex size-14 shrink-0 items-center justify-center rounded-full bg-sand text-ink ${ringClass}`}
    >
      <PersonIcon />
    </span>
  );
}

function Tag({ children }: { children: string }) {
  return <span className="rounded-full bg-sand px-2.5 py-0.5 text-xs text-ink">{children}</span>;
}

/** "Who you're talking to": Wren by default, the coordinator while a transfer is in progress, then the person. */
export function WhoCard({ mode, seconds, muted, coordinator }: WhoCardProps) {
  const who = coordinator.name ?? 'Care coordinator';
  return (
    <section aria-labelledby="who-h" className="w-full rounded-card border border-line bg-white p-5 text-left">
      <h2 id="who-h" className="m-0 mb-3 text-[13px] font-medium text-muted">
        Who you're talking to
      </h2>
      {mode === 'wren' && (
        <div className="flex items-center gap-4">
          <WrenMark />
          <div className="min-w-0 flex-1">
            <p className="m-0 flex flex-wrap items-center gap-2 text-xl leading-7 text-ink">
              Wren <Tag>AI assistant</Tag>
            </p>
            <p className="m-0 text-sm text-muted">On the call · {formatClock(seconds)}</p>
            <div aria-hidden="true" className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-sand">
              <div className="call-level h-full w-full rounded-full bg-ember" data-quiet={muted ? 'true' : 'false'} />
            </div>
          </div>
        </div>
      )}
      {mode === 'handoff' && (
        <div>
          <div className="flex items-center gap-3">
            <WrenMark />
            <span aria-hidden="true" className="flex gap-1">
              {[0, 1, 2].map((n) => (
                <span key={n} className="call-dot size-1.5 rounded-full bg-faint" style={{ animationDelay: `${String(n * 0.15)}s` }} />
              ))}
            </span>
            <PersonPhoto coordinator={coordinator} ring={false} />
          </div>
          <p className="m-0 mt-3 flex flex-wrap items-center gap-2 text-xl leading-7 text-ink">
            {coordinator.name === null ? 'Bringing in a care coordinator' : `Bringing in ${coordinator.name.split(' ')[0] ?? coordinator.name}`}
            <Tag>Care coordinator</Tag>
          </p>
          <div
            role="progressbar"
            aria-label="Connecting you to a person"
            className="relative mt-3 h-1.5 w-full overflow-hidden rounded-full bg-sand"
          >
            <div className="call-progress absolute inset-y-0 left-0 w-2/5 rounded-full bg-ember" />
          </div>
          <p className="m-0 mt-2 text-sm text-muted">Wren stays with you until {coordinator.name?.split(' ')[0] ?? 'they'} answer{coordinator.name === null ? '' : 's'}.</p>
        </div>
      )}
      {mode === 'person' && (
        <div className="flex items-center gap-4">
          <PersonPhoto coordinator={coordinator} ring />
          <div className="min-w-0 flex-1">
            <p className="m-0 flex flex-wrap items-center gap-2 text-xl leading-7 text-ink">
              {who} <Tag>Person</Tag>
            </p>
            <p className="m-0 text-sm text-muted">Care coordinator · {formatClock(seconds)}</p>
          </div>
        </div>
      )}
    </section>
  );
}
