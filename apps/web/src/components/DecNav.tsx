import type { DecTrace } from '@typetrace/engine';
import { useEffect, useRef } from 'react';

export type DecStatus = 'ok' | 'error' | 'warning';

interface Props {
  readonly traces: readonly DecTrace[];
  readonly status: readonly DecStatus[];
  readonly current: number;
  readonly onSelect: (index: number) => void;
}

const ICON: Record<DecStatus, string> = { ok: '', error: '✗', warning: '!' };
const STATUS_LABEL: Record<DecStatus, string> = {
  ok: '',
  error: ' (has a type error)',
  warning: ' (has a warning)',
};

/** One button per top-level declaration, for programs with more than one. */
export function DecNav({ traces, status, current, onSelect }: Props) {
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    nav.current
      ?.querySelector<HTMLElement>('[aria-pressed="true"]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [current]);

  if (traces.length <= 1) return null;
  return (
    <nav className="tt-decs" aria-label="Declarations" ref={nav}>
      {traces.map((t, i) => {
        const s = status[i] ?? 'ok';
        return (
          <button
            type="button"
            key={`${t.dec}-${i}`}
            className={`tt-dec tt-dec-${s}`}
            aria-pressed={i === current}
            aria-label={`${t.title}${STATUS_LABEL[s]}`}
            onClick={() => onSelect(i)}
          >
            {ICON[s] && (
              <span className="tt-dec-icon" aria-hidden="true">
                {ICON[s]}
              </span>
            )}
            <code>{t.title}</code>
          </button>
        );
      })}
    </nav>
  );
}
