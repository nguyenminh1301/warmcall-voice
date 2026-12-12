import type { ReactNode } from 'react';

interface ToolEventProps {
  /** One plain-language line, for example "Noted for the care team". */
  children: ReactNode;
  time?: string;
}

export function ToolEvent({ time, children }: ToolEventProps) {
  return (
    <div className="wc-event" role="note">
      <span style={{ fontWeight: 500 }}>
        {children}
        {time !== undefined && time !== '' && ` · ${time}`}
      </span>
    </div>
  );
}
