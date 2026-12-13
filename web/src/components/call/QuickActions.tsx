import { useState } from 'react';

const ACTIONS = [
  { label: 'Talk to a person', hint: 'Say "Can I talk to a person?"' },
  { label: 'Call me back later', hint: 'Say "Please call me back later."' },
  { label: 'Say that again', hint: 'Say "Can you say that again?"' },
] as const;

/** The call session cannot send requests into a running call, so each button shows the words to say out loud. */
export function QuickActions() {
  const [hint, setHint] = useState<string | null>(null);
  return (
    <div className="w-full">
      <div className="flex flex-wrap justify-center gap-2">
        {ACTIONS.map((action) => (
          <button
            key={action.label}
            type="button"
            onClick={() => {
              setHint(action.hint);
            }}
            className="cursor-pointer rounded-full border border-line bg-white px-4 py-2 text-sm text-ink hover:bg-sand"
          >
            {action.label}
          </button>
        ))}
      </div>
      <p role="status" className="m-0 mt-2 min-h-[22px] text-center text-sm text-muted">
        {hint}
      </p>
    </div>
  );
}
