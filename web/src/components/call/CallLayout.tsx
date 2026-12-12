import type { ReactNode } from 'react';
import { CallTopBar } from './CallTopBar';
import './call.css';

interface CallLayoutProps {
  /** Seconds on the live call, or null when no call is connected. */
  seconds: number | null;
  onClose: () => void;
  /** The call card column. */
  card: ReactNode;
  /** The captions column; omitted on screens without captions. */
  captions?: ReactNode;
}

/** Cream page with the design's own top bar, the card and captions side by side on desktop, and the 988 footer. */
export function CallLayout({ seconds, onClose, card, captions }: CallLayoutProps) {
  return (
    <div className="call-page flex min-h-screen flex-col bg-cream font-sans text-ink">
      <CallTopBar seconds={seconds} onClose={onClose} />
      <main className="mx-auto flex w-full max-w-[1080px] flex-1 flex-col items-stretch gap-6 px-4 pb-8 pt-2 md:flex-row md:items-start md:px-6">
        <div className="flex flex-1 basis-[380px] flex-col items-center gap-5 rounded-panel border border-line bg-white p-5 text-center md:p-8">
          {card}
        </div>
        {captions !== undefined && <div className="flex flex-1 basis-[420px] flex-col gap-3">{captions}</div>}
      </main>
      <footer className="px-4 pb-6 text-center text-[13px] text-muted">
        Need help right now? Call or text <a href="tel:988">988</a>
      </footer>
    </div>
  );
}
