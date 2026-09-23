'use client';

import { useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { CODE_TABS } from '../content';

export function CodeTabs() {
  const [tab, setTab] = useState(0);
  const [copied, setCopied] = useState(false);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const active = CODE_TABS[tab];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(active.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard is blocked (insecure origin, denied permission). The code is
      // selectable either way, so there is nothing useful to say here.
    }
  };

  return (
    <div className="mkt-code">
      <div className="mkt-code__bar" role="tablist" aria-label="Code examples">
        {CODE_TABS.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`code-tab-${t.id}`}
            aria-selected={i === tab}
            aria-controls="code-panel"
            tabIndex={i === tab ? 0 : -1}
            className="mkt-tab"
            style={{ flex: '0 0 auto' }}
            onClick={() => setTab(i)}
            onKeyDown={(e) => {
              const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
              if (!d) return;
              e.preventDefault();
              const next = (i + d + CODE_TABS.length) % CODE_TABS.length;
              setTab(next);
              tabRefs.current[next]?.focus();
            }}
            data-analytics-id={`code-tab-${t.id}`}
            data-analytics-location="developers"
          >
            {t.label}
          </button>
        ))}

        <button
          type="button"
          className="mkt-iconbtn mkt-code__copy"
          onClick={copy}
          aria-label={`Copy the ${active.label} example`}
          data-analytics-id="code-copy"
          data-analytics-location="developers"
        >
          {copied ? (
            <Check size={16} aria-hidden="true" />
          ) : (
            <Copy size={16} aria-hidden="true" />
          )}
        </button>
        <span className="sr-only" role="status">
          {copied ? 'Copied to clipboard' : ''}
        </span>
      </div>

      <div role="tabpanel" id="code-panel" aria-labelledby={`code-tab-${active.id}`} tabIndex={0}>
        <pre>
          <code>{active.code}</code>
        </pre>
      </div>
    </div>
  );
}
