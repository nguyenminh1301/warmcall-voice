import { cx } from './cx';

interface AvatarProps {
  name: string;
  /** Photo URL; guests and family use initials. */
  src?: string | null;
  size?: 'sm' | 'md' | 'lg';
  /** 1 to 4 picks the soft fill for initials. */
  tone?: 1 | 2 | 3 | 4;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '?';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return (first + last).toUpperCase();
}

export function Avatar({ name, src, size = 'md', tone = 1 }: AvatarProps) {
  const sizeClass = cx(size === 'lg' && 'wc-avatar-lg', size === 'sm' && 'wc-avatar-sm');
  if (src) {
    return (
      <img
        className={cx('wc-avatar', sizeClass)}
        src={src}
        alt={name}
        style={{ objectFit: 'cover', background: 'var(--avatar-2)' }}
      />
    );
  }
  return (
    <span className={cx('wc-avatar', tone > 1 && `wc-avatar-${tone}`, sizeClass)} role="img" aria-label={name}>
      {initials(name)}
    </span>
  );
}
