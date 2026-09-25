'use client';

import { forwardRef, type ButtonHTMLAttributes } from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: 'btn--primary',
  secondary: 'btn--secondary',
  ghost: 'btn--ghost',
  danger: 'btn--danger',
};

/* `md` is the 36px reference button; `sm` drops to the 28px icon-button height
   for dense toolbars; `lg` is the 40px page-header primary action. */
const SIZE_CLASS: Record<ButtonSize, string> = {
  sm: 'btn--sm',
  md: '',
  lg: 'btn--lg',
};

/**
 * Every pressable surface is a rounded rect. The only filled control is
 * `primary`, in brand amber with #0A0B0D text in both themes.
 *
 * No scale-on-hover and no shadow — a button that grows under the cursor
 * moves its neighbours.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'secondary',
      size = 'md',
      loading = false,
      disabled,
      className = '',
      children,
      type = 'button',
      ...props
    },
    ref
  ) => {
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        className={`btn ${VARIANT_CLASS[variant]} ${SIZE_CLASS[size]} ${className}`}
        {...props}
      >
        {loading && (
          <span
            aria-hidden="true"
            className="inline-block rounded-full border-[1.5px] border-current border-t-transparent animate-spin"
            style={{ width: 12, height: 12 }}
          />
        )}
        {children}
      </button>
    );
  }
);

Button.displayName = 'Button';
