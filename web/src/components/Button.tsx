import type { ButtonHTMLAttributes } from 'react';
import { cx } from './cx';

export type ButtonVariant = 'default' | 'primary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function buttonClass(variant: ButtonVariant = 'default', size: ButtonSize = 'md'): string {
  return cx(
    'wc-btn',
    variant === 'primary' && 'wc-btn-primary',
    variant === 'ghost' && 'wc-btn-ghost',
    variant === 'danger' && 'wc-btn-danger',
    size === 'lg' && 'wc-btn-lg',
    size === 'sm' && 'wc-btn-sm',
  );
}

export function Button({ variant, size, className, type = 'button', ...rest }: ButtonProps) {
  return <button type={type} className={cx(buttonClass(variant, size), className)} {...rest} />;
}

export function IconButton({ className, type = 'button', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { 'aria-label': string }) {
  return <button type={type} className={cx('wc-icon-btn', className)} {...rest} />;
}
