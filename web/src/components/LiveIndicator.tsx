interface LiveIndicatorProps {
  label?: string;
}

export function LiveIndicator({ label = 'Live' }: LiveIndicatorProps) {
  return (
    <span className="wc-pill wc-pill-live">
      <span className="wc-bead" aria-hidden="true" style={{ width: 8, height: 8 }} />
      {label}
    </span>
  );
}
