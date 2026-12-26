import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  EXAMPLES,
  groupExamples,
  loadCorpus,
  searchExamples,
  type Example,
} from '../engine/examples';
import { Icon } from './Icon';
import { useModal } from './useModal';

interface Props {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The example in the editor, if the code is one. */
  readonly current: string | undefined;
  readonly onPick: (example: Example) => void;
}

/** Pick a program to look at: built-in examples first, then the public test corpus. */
export function ExamplesDialog({ open, onClose, current, onPick }: Props) {
  const ref = useModal(open);
  const [query, setQuery] = useState('');
  const [corpus, setCorpus] = useState<readonly Example[] | null>(null);
  const [failed, setFailed] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || corpus) return;
    let live = true;
    setFailed(false);
    loadCorpus().then(
      (c) => live && setCorpus(c),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [open, corpus]);

  useEffect(() => {
    if (open) searchRef.current?.focus();
  }, [open]);

  const matches = useMemo(
    () => searchExamples(corpus ? [...EXAMPLES, ...corpus] : EXAMPLES, query),
    [corpus, query],
  );
  const groups = useMemo(() => groupExamples(matches), [matches]);

  const items = () => [...(listRef.current?.querySelectorAll<HTMLElement>('.tt-ex-item') ?? [])];

  // Arrow keys move between the search box and the results.
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      items()[0]?.focus();
    } else if (e.key === 'Enter' && matches[0]) {
      e.preventDefault();
      onPick(matches[0]);
    }
  };
  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    const next = e.key === 'ArrowDown' ? all[at + 1] : at === 0 ? searchRef.current : all[at - 1];
    next?.focus();
  };

  const count = matches.length;
  return (
    <dialog
      ref={ref}
      className="tt-help tt-examples-dialog"
      aria-labelledby="tt-examples-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="tt-help-body">
        <header>
          <h2 id="tt-examples-title">Examples</h2>
          <button type="button" className="tt-icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <div className="tt-ex-search">
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKey}
            placeholder="Search: map, datatype, real, functor…"
            aria-label="Search examples"
            aria-describedby="tt-ex-count"
          />
          <p id="tt-ex-count" className="tt-muted" aria-live="polite">
            {query.trim()
              ? `${count} ${count === 1 ? 'example matches' : 'examples match'}`
              : `${count} examples`}
            {!corpus && !failed && ' (loading more…)'}
          </p>
        </div>
        <div className="tt-ex-list" ref={listRef} onKeyDown={onListKey}>
          {groups.map((g) => (
            <section key={g.group} aria-labelledby={`tt-ex-${slug(g.group)}`}>
              <h3 id={`tt-ex-${slug(g.group)}`}>{g.group}</h3>
              <ul>
                {g.items.map((ex) => (
                  <li key={ex.id}>
                    <button
                      type="button"
                      className="tt-ex-item"
                      data-example={ex.id}
                      aria-current={ex.id === current ? 'true' : undefined}
                      onClick={() => onPick(ex)}
                    >
                      <span className="tt-ex-head">
                        <span className="tt-ex-label">{ex.label}</span>
                        {ex.id === current && <span className="tt-ex-topic">Showing</span>}
                      </span>
                      {ex.description && <span className="tt-ex-desc">{ex.description}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {count === 0 && <p className="tt-muted">No example matches “{query.trim()}”.</p>}
          {failed && (
            <p className="tt-muted">
              The test programs could not be loaded. Check your connection and open this again.
            </p>
          )}
        </div>
      </div>
    </dialog>
  );
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
