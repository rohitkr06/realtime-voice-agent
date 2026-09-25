'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const TOAST_MS = 2200;

/**
 * Bottom-centre confirmation toast (2.2s). Per screen rather than global:
 * only the screen that acted knows what to say.
 *
 *   const { toast, showToast } = useToast();
 *   …
 *   showToast('Number copied');
 *   return <>…{toast}</>;
 */
export function useToast() {
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const showToast = useCallback((text: string) => {
    clearTimeout(timer.current);
    setMessage(text);
    timer.current = setTimeout(() => setMessage(null), TOAST_MS);
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);

  const toast =
    message && typeof document !== 'undefined'
      ? createPortal(
          <div className="toast" role="status" aria-live="polite">
            {message}
          </div>,
          document.body,
        )
      : null;

  return { toast, showToast };
}
