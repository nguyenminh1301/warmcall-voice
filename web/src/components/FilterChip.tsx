import type { ButtonHTMLAttributes } from 'react';
import { cx } from './cx';

interface FilterChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-pressed'> {
  pressed: boolean;
}

export function FilterChip({ pressed, className, type = 'button', ...rest }: FilterChipProps) {
  return <button type={type} className={cx('wc-chip', 'wc-chip-plain', className)} aria-pressed={pressed} {...rest} />;
}
