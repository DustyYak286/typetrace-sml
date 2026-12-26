import type { NodeId, TopBinding } from '@typetrace/engine';
import { Fragment } from 'react';
import { Spoiler } from './Spoiler';

interface Props {
  readonly bindings: readonly TopBinding[];
  /** Show the derivation of the declaration that bound this name. */
  readonly onShow: (binding: TopBinding) => void;
  /** Whether the student has seen this declaration's answer (types start hidden). */
  readonly isRevealed: (dec: NodeId) => boolean;
  readonly onReveal: (decs: readonly NodeId[]) => void;
  /** Declarations SML/NJ would not bind: it stops at the first error (model/phrases.ts). */
  readonly stopped?: ReadonlySet<NodeId>;
}

/** Said once, above the first type SML/NJ would not bind. */
export const STOP_NOTE =
  'SML/NJ stops at the first error, so it does not bind these; shown so you can keep going.';

const DEC_KEYWORDS = /^(val|con|exception|type|eqtype|datatype|structure|signature|functor)\b/;

/** The line as the REPL would show it (without the value, which we never compute). */
export function bindingLine(b: TopBinding): string {
  if (DEC_KEYWORDS.test(b.printed)) return b.printed;
  switch (b.kind) {
    case 'val':
      return `val ${b.name} : ${b.printed}`;
    case 'con':
      return `con ${b.name} : ${b.printed}`;
    case 'exn':
      return `exception ${b.name} : ${b.printed}`;
    default:
      return `${b.kind} ${b.name} ${b.printed}`.trim();
  }
}

/** The final types, like the REPL's answer after `use`. Hidden until revealed, like the derivation's answer. */
export function Bindings({ bindings, onShow, isRevealed, onReveal, stopped }: Props) {
  if (bindings.length === 0) return null;
  const firstStopped = stopped ? bindings.findIndex((b) => stopped.has(b.dec)) : -1;
  const hidden = [...new Set(bindings.map((b) => b.dec).filter((d) => !isRevealed(d)))];
  return (
    <section className="tt-card tt-bindings" aria-label="Types">
      <div className="tt-bindings-head">
        <h2>Types</h2>
        {hidden.length > 0 && (
          <button type="button" className="tt-link" onClick={() => onReveal(hidden)}>
            Reveal all
          </button>
        )}
      </div>
      <ul>
        {bindings.map((b, i) => (
          <Fragment key={`${b.name}-${i}`}>
            {i === firstStopped && <li className="tt-bindings-stop">{STOP_NOTE}</li>}
            <li className={stopped?.has(b.dec) ? 'tt-binding-stopped' : undefined}>
              {isRevealed(b.dec) ? (
                <button
                  type="button"
                  className="tt-binding"
                  onClick={() => onShow(b)}
                  title="Show how this type was found"
                >
                  <code>{bindingLine(b)}</code>
                </button>
              ) : (
                <Spoiler
                  text={bindingLine(b)}
                  label={`Reveal the type of ${b.name}`}
                  onReveal={() => onReveal([b.dec])}
                />
              )}
            </li>
          </Fragment>
        ))}
      </ul>
    </section>
  );
}
