import type { ReactNode } from 'react';
import { CaptionsIcon, MicIcon, PhoneDownIcon, SpeakerIcon } from './icons';

interface RoundToggleProps {
  label: string;
  pressed: boolean;
  onClick?: () => void;
  disabled?: boolean;
  title?: string;
  children: ReactNode;
}

function RoundToggle({ label, pressed, onClick, disabled = false, title, children }: RoundToggleProps) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={`inline-flex size-[52px] cursor-pointer items-center justify-center rounded-full border border-line disabled:cursor-not-allowed disabled:opacity-50 ${
        pressed ? 'bg-ink text-white' : 'bg-white text-ink hover:bg-sand'
      }`}
    >
      {children}
    </button>
  );
}

interface CallControlsProps {
  muted: boolean;
  onToggleMute: () => void;
  muteDisabled: boolean;
  captionsOn: boolean;
  onToggleCaptions: () => void;
  onEnd: () => void;
}

export function CallControls({ muted, onToggleMute, muteDisabled, captionsOn, onToggleCaptions, onEnd }: CallControlsProps) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-3">
      <RoundToggle label="Mute" pressed={muted} onClick={onToggleMute} disabled={muteDisabled}>
        <MicIcon off={muted} />
      </RoundToggle>
      {/* The browser call has no speaker routing of its own; the device picks the output. */}
      <RoundToggle label="Speaker" pressed={false} disabled title="Your device chooses where the sound plays">
        <SpeakerIcon />
      </RoundToggle>
      <RoundToggle label="Captions" pressed={captionsOn} onClick={onToggleCaptions}>
        <CaptionsIcon />
      </RoundToggle>
      <button
        type="button"
        onClick={onEnd}
        className="inline-flex h-14 cursor-pointer items-center gap-2 rounded-full border-0 bg-[#b91c1c] px-6 text-[15px] font-medium text-white hover:bg-[#991b1b]"
      >
        <PhoneDownIcon />
        End call
      </button>
    </div>
  );
}
