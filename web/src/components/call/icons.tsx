import type { ReactNode } from 'react';

function Svg({ children, size = 22 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function MicIcon({ off = false }: { off?: boolean }) {
  return (
    <Svg>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
      {off && <path d="M4 4l16 16" />}
    </Svg>
  );
}

export function SpeakerIcon() {
  return (
    <Svg>
      <path d="M4 10v4h4l5 4V6L8 10z" />
      <path d="M16.5 9a4 4 0 0 1 0 6" />
    </Svg>
  );
}

export function CaptionsIcon() {
  return (
    <Svg>
      <rect x="3" y="5" width="18" height="14" rx="3" />
      <path d="M7 11h4M13 11h4M7 15h6" />
    </Svg>
  );
}

export function PhoneDownIcon() {
  return (
    <Svg>
      <path d="M3 14.5c5-4.5 13-4.5 18 0l-2.2 2.6-3-1.4v-2.4a9 9 0 0 0-5.6 0v2.4l-3 1.4z" />
    </Svg>
  );
}

export function CloseIcon() {
  return (
    <Svg size={18}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Svg>
  );
}

export function PersonIcon() {
  return (
    <Svg>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 20c1-4 4-6 8-6s7 2 8 6" />
    </Svg>
  );
}
