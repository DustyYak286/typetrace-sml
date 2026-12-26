import type { DecTrace } from '@typetrace/engine';
import { useMemo } from 'react';
import { replRenaming, typeVarRows, type Phrase, type TypeVarRow } from '../model/typevars';
import { TypeText } from './TypeText';

interface Props {
  readonly trace: DecTrace;
  readonly step: number;
  readonly onStep: (step: number) => void;
  /** How SML/NJ prints the declaration's type (for the renaming note at the end), if known. */
  readonly printed: string | null;
}

function PhraseText({ phrase }: { phrase: Phrase }) {
  return <>{phrase.map((p, i) => (typeof p === 'string' ? p : <code key={i}>{p.code}</code>))}</>;
}

function StandsFor({ row, onStep }: { row: TypeVarRow; onStep: (step: number) => void }) {
  if (row.subject === null && row.role === null) {
    return (
      <span className="tt-vars-role">
        first appears in{' '}
        <button
          type="button"
          className="tt-ref"
          onClick={() => onStep(row.introduced)}
          aria-label={`Go to step ${row.introduced}`}
        >
          ({row.introduced})
        </button>
      </span>
    );
  }
  return (
    <>
      {row.subject !== null && <code>{row.subject}</code>}
      {row.subject !== null && row.role !== null && ', '}
      {row.role !== null && (
        <span className="tt-vars-role">
          <PhraseText phrase={row.role} />
        </span>
      )}
    </>
  );
}

function Value({ row }: { row: TypeVarRow }) {
  // ''a: only types that admit equality (not real, not functions).
  const which = row.name.startsWith("''") ? 'any equality type' : 'any type';
  switch (row.value.kind) {
    case 'unknown':
      return <span className="tt-vars-unknown">not known yet</span>;
    case 'polymorphic':
      return <span className="tt-vars-poly">{which}: stays polymorphic</span>;
    case 'written':
      return <span className="tt-vars-poly">{which}: must stay polymorphic</span>;
    case 'same':
      return (
        <>
          same as <TypeText text={row.value.as} />
        </>
      );
    case 'type':
      return <TypeText className="tt-fact-type" text={row.value.text} />;
  }
}

/** Every type variable of the derivation: what it stands for, and what we know about it so far. */
export function TypeVarTable({ trace, step, onStep, printed }: Props) {
  const rows = useMemo(() => typeVarRows(trace, step), [trace, step]);
  const renaming = useMemo(
    () => (step >= trace.lines.length && printed !== null ? replRenaming(trace, printed) : null),
    [trace, step, printed],
  );
  return (
    <section className="tt-vars" aria-label="Type variables">
      <h3>Type variables</h3>
      {rows.length === 0 ? (
        <p className="tt-muted">None so far.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">
                <span className="tt-sr-only">Variable</span>
              </th>
              <th scope="col">stands for</th>
              <th scope="col">known so far</th>
              <th scope="col">step</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.id}
                className={[
                  r.touched ? 'tt-vars-touched' : '',
                  r.value.kind === 'same' ? 'tt-vars-same' : '',
                ].join(' ')}
              >
                <th scope="row">
                  <TypeText text={r.name} />
                </th>
                <td>
                  <StandsFor row={r} onStep={onStep} />
                </td>
                <td>
                  <Value row={r} />
                </td>
                <td>
                  {r.resolvedAt !== null && (
                    <button
                      type="button"
                      className="tt-ref"
                      onClick={() => onStep(r.resolvedAt as number)}
                      aria-label={`Go to step ${r.resolvedAt}`}
                    >
                      ({r.resolvedAt})
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {renaming && (
        <p className="tt-vars-final">
          SML/NJ prints the answer as <TypeText text={renaming.printed} />: it renames{' '}
          {renaming.renames.map((r, i) => (
            <span key={r.from}>
              {i > 0 && (i === renaming.renames.length - 1 ? ' and ' : ', ')}
              <TypeText text={r.from} /> to <TypeText text={r.to} />
            </span>
          ))}
          .
        </p>
      )}
    </section>
  );
}
