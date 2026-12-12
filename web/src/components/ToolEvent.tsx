import type { ReactNode } from 'react';

interface ToolEventProps {
  name: string;
  time?: string;
  children?: ReactNode;
}

export function ToolEvent({ name, time, children }: ToolEventProps) {
  return (
    <div className="wc-event" role="note">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span style={{ fontWeight: 500 }}>
          Used tool: {name}
          {time !== undefined && ` · ${time}`}
        </span>
        {children !== undefined && <span style={{ fontSize: 13 }}>{children}</span>}
      </div>
    </div>
  );
}
