import { useId, type InputHTMLAttributes } from 'react';
import { cx } from './cx';

interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  label: string;
  help?: string;
  error?: string;
}

export function TextField({ label, help, error, className, ...rest }: TextFieldProps) {
  const id = useId();
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const describedBy = [help !== undefined && helpId, error !== undefined && errorId].filter(Boolean).join(' ');
  return (
    <div className="wc-field">
      <label className="wc-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className={cx('wc-input', error !== undefined && 'wc-input-invalid', className)}
        aria-invalid={error !== undefined || undefined}
        aria-describedby={describedBy === '' ? undefined : describedBy}
        {...rest}
      />
      {help !== undefined && (
        <span id={helpId} className="wc-help">
          {help}
        </span>
      )}
      {error !== undefined && (
        <span id={errorId} className="wc-error">
          {error}
        </span>
      )}
    </div>
  );
}
