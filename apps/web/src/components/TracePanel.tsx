import {
  DERIVATION_RULES,
  type DecTrace,
  type DerivationRule,
  type DerivationRuleInfo,
} from '@typetrace/engine';
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Section } from '../model/sections';
import { factParts, traceNamer, validRefs, type FactParts } from '../model/trace';
import { Icon } from './Icon';
import { TypeText } from './TypeText';

interface Props {
  readonly trace: DecTrace;
  /** Current line, 1-based. */
  readonly step: number;
  readonly onStep: (step: number) => void;
  /** Show lines after the current one (otherwise they are revealed one by one). */
  readonly showAll: boolean;
  readonly onShowAll: (showAll: boolean) => void;
  /** The line being pointed at (hovered line or "from (n)" reference), or null. */
  readonly preview: number | null;
  readonly onPreview: (line: number | null) => void;
  /** Open the explanation of a type error (index into CheckResult.diagnostics). */
  readonly onOpenDiagnostic: (index: number) => void;
  /** Clause headers for a `fun` with several clauses (one per line), or null. */
  readonly sections: readonly Section[] | null;
}

/** Facts longer than this (in characters) wrap, so the reasons keep their column. */
const FACT_COLUMN_MAX = 40;

function Fact({ parts, clash }: { parts: FactParts; clash: boolean }) {
  return (
    <span className={`tt-fact ${clash ? 'tt-fact-clash' : ''}`}>
      {parts.leftIsCode ? (
        <code className="tt-fact-code">{parts.left}</code>
      ) : (
        <TypeText className="tt-fact-type" text={parts.left} />
      )}{' '}
      <span className="tt-fact-rel">{parts.relation}</span>{' '}
      <TypeText className="tt-fact-type" text={parts.right} />
    </span>
  );
}

/** The rule's description; tolerant of a rule the engine knows but this page does not. */
function ruleInfo(rule: DerivationRule): DerivationRuleInfo {
  return (
    (DERIVATION_RULES as Partial<Record<string, DerivationRuleInfo>>)[rule] ?? {
      number: null,
      title: rule.replace(/-/g, ' '),
      summary: '',
    }
  );
}

/** One derivation : (n) fact, then why it holds and the lines it uses. */
export function TracePanel({
  trace,
  step,
  onStep,
  showAll,
  onShowAll,
  preview,
  onPreview,
  onOpenDiagnostic,
  sections,
}: Props) {
  const namer = useMemo(() => traceNamer(trace), [trace]);
  // Print every line once per trace, with one namer, so names stay stable.
  const parts = useMemo(() => trace.lines.map((l) => factParts(l.fact, namer)), [trace, namer]);
  // One width for the fact column of every line, so the reasons line up.
  const factWidth = useMemo(() => {
    const longest = Math.max(
      0,
      ...parts.map((p) => p.left.length + p.relation.length + p.right.length + 2),
    );
    return Math.min(longest, FACT_COLUMN_MAX);
  }, [parts]);
  const total = trace.lines.length;
  const current = trace.lines[step - 1];
  const listRef = useRef<HTMLOListElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  // The hovered line's rule, drawn over the panel (the list would clip it at its edge).
  const [tip, setTip] = useState<{ line: number; top: number } | null>(null);

  // Keep the current line (and its clause header) in view, scrolling the list, not the page.
  useEffect(() => {
    setTip(null);
    const list = listRef.current;
    const el = list?.querySelector<HTMLElement>('[data-current="true"]');
    if (!list || !el) return;
    const header = el.previousElementSibling as HTMLElement | null;
    const top = header?.classList.contains('tt-sec') ? header.offsetTop : el.offsetTop;
    const bottom = el.offsetTop + el.offsetHeight;
    const pad = 8;
    if (top - pad < list.scrollTop) list.scrollTop = top - pad;
    else if (bottom + pad > list.scrollTop + list.clientHeight)
      list.scrollTop = bottom + pad - list.clientHeight;
  }, [step, trace, showAll]);

  const showTip = (line: number, li: HTMLElement) => {
    const panel = panelRef.current;
    // The current line spells its rule out already.
    if (!panel || line === step) return setTip(null);
    setTip({ line, top: li.getBoundingClientRect().top - panel.getBoundingClientRect().top });
  };
  const tipLine = tip ? trace.lines[tip.line - 1] : undefined;

  const visible = showAll ? trace.lines : trace.lines.slice(0, step);

  if (total === 0) {
    return (
      <p className="tt-muted">
        There is nothing to infer in this declaration, so there are no steps.
      </p>
    );
  }

  // What a screen reader announces after each move: the line itself, not only its number.
  const currentParts = parts[step - 1];
  const announcement =
    current && currentParts
      ? `Step ${step} of ${total}: ${currentParts.left} ${currentParts.relation === '≠' ? 'cannot equal' : currentParts.relation} ${currentParts.right}. ` +
        `${current.note}. ` +
        (current.from.length ? `From ${current.from.map((n) => `(${n})`).join(', ')}. ` : '') +
        ruleInfo(current.rule).title
      : '';

  return (
    <section className="tt-trace" ref={panelRef} aria-label={`Derivation of ${trace.title}`}>
      <div className="tt-stepper" role="group" aria-label="Step through the derivation">
        <button
          type="button"
          onClick={() => onStep(1)}
          disabled={step <= 1}
          aria-label="First step"
          title="First step (Home)"
        >
          <Icon name="first" />
        </button>
        <button
          type="button"
          className="tt-step-back"
          onClick={() => onStep(Math.max(1, step - 1))}
          disabled={step <= 1}
          title="Back (←)"
        >
          <Icon name="back" /> Back
        </button>
        <span className="tt-step-count">
          Step <strong>{step}</strong> of {total}
        </span>
        <span className="tt-sr-only" aria-live="polite">
          {announcement}
        </span>
        <button
          type="button"
          className="tt-step-next"
          onClick={() => onStep(Math.min(total, step + 1))}
          disabled={step >= total}
          title="Next (→)"
        >
          Next <Icon name="next" />
        </button>
        <button
          type="button"
          onClick={() => onStep(total)}
          disabled={step >= total}
          aria-label="Last step"
          title="Last step (End)"
        >
          <Icon name="last" />
        </button>
        <label className="tt-showall">
          <input type="checkbox" checked={showAll} onChange={(e) => onShowAll(e.target.checked)} />
          Show all lines
        </label>
      </div>
      <div className="tt-progress" aria-hidden="true">
        <span style={{ width: `${(100 * step) / total}%` }} />
      </div>

      <ol
        className="tt-lines"
        ref={listRef}
        onMouseLeave={() => {
          onPreview(null);
          setTip(null);
        }}
        onScroll={() => setTip(null)}
        style={{ '--fact-w': `${factWidth + 5}ch` } as CSSProperties}
      >
        {visible.map((line, i) => {
          const state = line.index === step ? 'current' : line.index < step ? 'done' : 'future';
          const clash = line.fact.kind === 'clash';
          const refs = [...validRefs(line, trace)].sort((a, b) => a - b);
          const p = parts[line.index - 1] as FactParts;
          const rule = ruleInfo(line.rule);
          const section = sections?.[line.index - 1];
          const newSection =
            section && (i === 0 || sections?.[line.index - 2]?.key !== section.key);
          return (
            <Fragment key={line.index}>
              {newSection && (
                <li className={`tt-sec ${state === 'future' ? 'tt-sec-future' : ''}`}>
                  {section.label}
                  {section.code && <code>{section.code}</code>}
                </li>
              )}
              <li
                className={[
                  'tt-line',
                  `tt-line-${state}`,
                  clash || line.fact.kind === 'name-error' ? 'tt-line-clash' : '',
                  preview === line.index ? 'tt-line-preview' : '',
                ].join(' ')}
                data-current={state === 'current'}
                data-line={line.index}
                onMouseEnter={(e) => {
                  onPreview(line.index);
                  showTip(line.index, e.currentTarget);
                }}
                onFocus={(e) => showTip(line.index, e.currentTarget)}
                onBlur={() => setTip(null)}
              >
                <button
                  type="button"
                  className="tt-line-main"
                  onClick={() => onStep(line.index)}
                  aria-current={state === 'current' ? 'step' : undefined}
                >
                  <span className="tt-num">({line.index})</span> <Fact parts={p} clash={clash} />
                </button>
                <span className="tt-why">
                  {line.note}
                  {refs.length > 0 && (
                    <span className="tt-refs">
                      {' '}
                      <span className="tt-refs-from">from</span>{' '}
                      {refs.map((n) => (
                        <button
                          type="button"
                          key={n}
                          className="tt-ref"
                          onClick={() => onStep(n)}
                          onMouseEnter={() => onPreview(n)}
                          onMouseLeave={() => onPreview(line.index)}
                          onFocus={() => onPreview(n)}
                          onBlur={() => onPreview(null)}
                          aria-label={`Go to step ${n}`}
                        >
                          ({n})
                        </button>
                      ))}
                    </span>
                  )}
                  {(line.fact.kind === 'clash' || line.fact.kind === 'name-error') && (
                    <>
                      {' '}
                      <button
                        type="button"
                        className="tt-link"
                        onClick={() =>
                          onOpenDiagnostic((line.fact as { diagnostic: number }).diagnostic)
                        }
                      >
                        Why?
                      </button>
                    </>
                  )}
                </span>
                {state === 'current' ? (
                  <p className="tt-line-rule">
                    <strong>{rule.title}.</strong> {rule.summary}
                  </p>
                ) : (
                  <span className="tt-sr-only">, {rule.title}</span>
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
      {tip && tipLine && (
        <span key={tip.line} className="tt-rule" style={{ top: tip.top }} aria-hidden="true">
          {ruleInfo(tipLine.rule).title}
        </span>
      )}
    </section>
  );
}
