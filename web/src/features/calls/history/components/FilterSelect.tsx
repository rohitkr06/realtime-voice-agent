'use client';

import type { SelectHTMLAttributes } from 'react';
import { ChevronDown } from 'lucide-react';

/** Filter-bar select: 38px, --line2 border, radius 9, with a trailing chevron. */
export function FilterSelect({ className = '', style, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="select-wrap">
      <select
        className={`select ${className}`}
        style={{ width: 'auto', minWidth: 120, ...style }}
        {...props}
      />
      <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
    </span>
  );
}
