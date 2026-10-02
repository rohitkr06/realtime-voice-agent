'use client';

import type { SelectHTMLAttributes } from 'react';
import { Select } from '@/components/ui/Field';

/** Filter-bar select: the app's styled Select, sized to its content. */
export function FilterSelect({ style, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <Select style={{ width: 'auto', minWidth: 140, ...style }} {...props} />;
}
