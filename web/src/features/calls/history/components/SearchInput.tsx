'use client';

import { forwardRef } from 'react';
import { Search, X } from 'lucide-react';

export const SearchInput = forwardRef<
  HTMLInputElement,
  {
    value: string;
    onChange: (next: string) => void;
    placeholder?: string;
    'aria-label'?: string;
  }
>(function SearchInput(
  { value, onChange, placeholder = 'Search calls…', 'aria-label': ariaLabel = 'Search calls' },
  ref,
) {
  return (
    <div className="search" style={{ maxWidth: 380 }}>
      <Search size={15} strokeWidth={2} aria-hidden />
      <input
        ref={ref}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onChange('')}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-keyshortcuts="/"
        className="input"
      />
      {value ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => onChange('')}
          className="icon-btn focus-inset"
        >
          <X size={14} strokeWidth={2} />
        </button>
      ) : null}
    </div>
  );
});
