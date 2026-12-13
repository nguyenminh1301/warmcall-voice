import { Link } from 'react-router';
import { formatClock } from '../../pages/live/format';
import { CloseIcon } from './icons';
import './call.css';

interface CallTopBarProps {
  /** Seconds on the live call; null when no call is connected, which hides the timer pill. */
  seconds: number | null;
  /** Hangs up when a call is live, then leaves for the home page. */
  onClose: () => void;
}

export function CallTopBar({ seconds, onClose }: CallTopBarProps) {
  return (
    <header className="flex items-center gap-3 px-4 py-4 md:px-8 md:py-5">
      <Link to="/" className="inline-flex rounded-md">
        <img src="/brand/logo/warmcall-horizontal.svg" alt="WarmCall, home" className="block h-auto w-[116px] md:w-[130px]" />
      </Link>
      {seconds !== null && (
        <span className="ml-auto inline-flex items-center gap-2 rounded-full border border-line bg-white px-3 py-1 text-[13px] text-ink">
          <span aria-hidden="true" className="call-pulse inline-block size-2 rounded-full bg-ember" />
          Live · {formatClock(seconds)}
        </span>
      )}
      <button
        type="button"
        aria-label={seconds !== null ? 'Hang up and close' : 'Close'}
        onClick={onClose}
        className={`inline-flex size-10 cursor-pointer items-center justify-center rounded-full border border-line bg-white text-ink hover:bg-sand ${seconds === null ? 'ml-auto' : ''}`}
      >
        <CloseIcon />
      </button>
    </header>
  );
}
