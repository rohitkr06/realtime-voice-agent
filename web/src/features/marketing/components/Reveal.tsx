'use client';

import { useEffect, useRef, type ElementType, type ReactNode } from 'react';

/**
 * Scroll reveal. One IntersectionObserver per element, disconnected on first
 * hit — cheaper than a shared observer that has to keep a map, and the count
 * here is ~20. The reveal transition itself lives behind
 * `prefers-reduced-motion: no-preference` in marketing.css, so with reduced
 * motion the element is simply visible from the start and this is a no-op.
 */
export function Reveal({
  as: Tag = 'div',
  className = '',
  delay = 0,
  children,
  ...rest
}: {
  as?: ElementType;
  className?: string;
  delay?: number;
  style?: React.CSSProperties;
  children: ReactNode;
} & Record<string, unknown>) {
  const ref = useRef<HTMLElement>(null);
  const style = rest.style as React.CSSProperties | undefined;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // No IO (or reduced motion) → show it and skip the observer entirely.
    if (
      typeof IntersectionObserver === 'undefined' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      el.dataset.in = 'true';
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        el.dataset.in = 'true';
        io.disconnect();
      },
      { rootMargin: '0px 0px -12% 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <Tag
      ref={ref}
      data-in="false"
      className={`mkt-reveal ${className}`.trim()}
      {...rest}
      style={delay ? { ...style, transitionDelay: `${delay}ms` } : style}
    >
      {children}
    </Tag>
  );
}
