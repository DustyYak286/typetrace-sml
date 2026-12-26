import {
  printType,
  TypeNamer,
  type SourceFile,
  type DecTrace,
  type Diagnostic,
  type EvidenceChain,
  type FixSuggestion,
  type Span,
  type Suspect,
} from '@typetrace/engine';

/** What the student is pointing at inside a diagnostic, to highlight in the code. */
export type DiagnosticPointer =
  | { readonly kind: 'suspect'; readonly span: Span }
  | { readonly kind: 'evidence'; readonly span: Span; readonly side: 'expected' | 'actual' };

interface Props {
  readonly diagnostics: readonly Diagnostic[];
  /** Names used by the linked derivation, shared by the headline and evidence. */
  readonly traces?: readonly DecTrace[];
  readonly source: SourceFile;
  readonly selected: number | null;
  readonly onSelect: (index: number | null) => void;
  readonly onApplyFix: (fix: FixSuggestion) => void;
  readonly onShowInTrace: (diagnostic: Diagnostic) => void;
  readonly onPoint: (pointer: DiagnosticPointer | null) => void;
  /** The student is reading the open explanation (pointer or focus inside it). */
  readonly onReading: (reading: boolean) => void;
  /** Whether the trace for a diagnostic exists (so "Show in derivation" can work). */
  readonly canShowInTrace: (diagnostic: Diagnostic) => boolean;
}

/** Partial so a phase added to the contract later still renders (as "Error"). */
const PHASE_LABEL: Partial<Record<Diagnostic['phase'], string>> = {
  lex: 'Syntax error',
  parse: 'Syntax error',
  elaborate: 'Error',
  type: 'Type error',
  module: 'Module error',
};

function heading(d: Diagnostic): string {
  return d.severity === 'warning' ? 'Warning' : (PHASE_LABEL[d.phase] ?? 'Error');
}

/**
 * Codes whose longer explanation teaches an SML rule the evidence does not
 * (`real n`, `^` joins strings, ...). For the others the explanation retells
 * the evidence, so it starts folded away.
 */
const DETAIL_TEACHES = new Set<Diagnostic['code']>([
  'INT_REAL_MIX',
  'STRING_CONCAT_PLUS',
  'CONS_VS_APPEND',
  'NOT_EQUALITY_TYPE',
  'CIRCULAR_TYPE',
  'RIGID_TYVAR',
  'OVERLOAD_MISMATCH',
  'VALUE_RESTRICTION',
  'POLY_EQUAL',
]);

/** A suspect with the verified fixes that change its code. */
interface Place {
  readonly suspect: Suspect;
  readonly fixes: FixSuggestion[];
}

/** Each fix goes with the suspect it belongs to; the rest are listed on their own. */
export function placesAndFixes(d: Diagnostic): { places: Place[]; others: FixSuggestion[] } {
  const places = [...d.suspects]
    .sort((a, b) => b.score - a.score)
    .map((suspect): Place => ({ suspect, fixes: [] }));
  const others: FixSuggestion[] = [];
  // Never show a fix that was not re-checked (the explainer guarantees this; the UI double-checks).
  for (const fix of d.fixes.filter((f) => f.verified)) {
    // The engine says which suspect a fix belongs to; one that belongs to none
    // (moving a clause, a warning's fix) is listed on its own.
    const suspect = fix.suspect === undefined ? undefined : d.suspects[fix.suspect];
    const place = suspect && places.find((p) => p.suspect === suspect);
    (place ? place.fixes : others).push(fix);
  }
  return { places, others };
}

/**
 * A fix title is its action, then ": " and the code it produces; the engine
 * gives the action on its own (the code itself may hold ": ", as in
 * `1 : int`). Under a suspect whose reason already says what to do, only the
 * code is new.
 */
export function fixParts(
  fix: FixSuggestion,
  rationale: string | null,
): { what: string | null; code: string | null } {
  const action = fix.action;
  if (action === undefined || !fix.title.startsWith(`${action}: `))
    return { what: fix.title, code: null };
  const said = rationale !== null && rationale.replace(/\.$/, '') === action;
  return { what: said ? null : action, code: fix.title.slice(action.length + 2) };
}

function FixRow({
  fix,
  rationale,
  onApply,
}: {
  fix: FixSuggestion;
  rationale: string | null;
  onApply: (fix: FixSuggestion) => void;
}) {
  const { what, code } = fixParts(fix, rationale);
  return (
    <div className="tt-fix">
      <span className={`tt-confidence tt-confidence-${fix.confidence}`}>
        {fix.confidence === 'likely' ? 'Likely fix' : 'Possible fix'}
      </span>
      <span className="tt-fix-title">
        {what}
        {what && code ? ': ' : ''}
        {code && <code>{code}</code>}
      </span>
      <button
        type="button"
        className="tt-apply"
        onClick={() => onApply(fix)}
        title="Re-checked: with this change, this error goes away"
      >
        Apply
      </button>
    </div>
  );
}

function where(src: SourceFile, span: Span): string {
  const a = src.locate(span.start);
  const b = src.locate(Math.max(span.start, span.end - 1));
  return a.line === b.line ? `line ${a.line}` : `lines ${a.line}–${b.line}`;
}

function Evidence({
  side,
  circular = false,
  type,
  chain,
  source,
  onPoint,
}: {
  side: 'expected' | 'actual';
  circular?: boolean;
  type: string;
  chain: EvidenceChain;
  source: SourceFile;
  onPoint: Props['onPoint'];
}) {
  return (
    <div className={`tt-evidence tt-evidence-${side}`}>
      <h3>
        <span className="tt-swatch" aria-hidden="true" />
        {circular
          ? side === 'expected'
            ? 'Type '
            : 'Would have to equal '
          : side === 'expected'
            ? 'Expected '
            : 'Found '}
        <code>{type}</code>
      </h3>
      {/* The steps say it in full; the summary only stands in when there are none. */}
      {chain.steps.length === 0 && <p className="tt-evidence-summary">{chain.summary}</p>}
      {chain.steps.length > 0 && (
        <ol>
          {chain.steps.map((s, i) => (
            <li key={i}>
              <button
                type="button"
                className="tt-evidence-step"
                onMouseEnter={() => onPoint({ kind: 'evidence', span: s.span, side })}
                onMouseLeave={() => onPoint(null)}
                onFocus={() => onPoint({ kind: 'evidence', span: s.span, side })}
                onBlur={() => onPoint(null)}
              >
                <span>{s.text}</span> <span className="tt-where">{where(source, s.span)}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function DiagnosticCard({
  d,
  index,
  open,
  props,
}: {
  d: Diagnostic;
  index: number;
  open: boolean;
  props: Props;
}) {
  const { source, onSelect, onApplyFix, onShowInTrace, onPoint, onReading, canShowInTrace } = props;
  const { places, others } = placesAndFixes(d);
  // Name the top suspect "most likely" only when it clearly leads.
  const leads =
    places.length === 1 ||
    (places.length > 1 && places[0]!.suspect.score - places[1]!.suspect.score >= 0.15);
  const evidence = d.conflict
    ? d.conflict.expectedEvidence.steps.length + d.conflict.actualEvidence.steps.length
    : 0;
  const foldDetail = evidence > 0 && !DETAIL_TEACHES.has(d.code);
  const titleId = `tt-diag-${index}-title`;
  // One namer for both sides, so the same type variable has the same name in each.
  const trace = props.traces?.find((t) => t.dec === d.traceRef?.dec);
  const namer = new TypeNamer(trace?.varNames);
  return (
    <article
      className={`tt-diag tt-diag-${d.severity} ${open ? 'tt-diag-open' : ''}`}
      aria-labelledby={titleId}
      data-code={d.code}
    >
      <button
        type="button"
        className="tt-diag-head"
        aria-expanded={open}
        onClick={() => onSelect(open ? null : index)}
      >
        <span className="tt-diag-kind">
          {heading(d)} · {where(source, d.span)}
        </span>
        <span className="tt-diag-message" id={titleId}>
          {d.message}
        </span>
      </button>

      {open && (
        <div
          className="tt-diag-body"
          onMouseEnter={() => onReading(true)}
          onMouseLeave={() => onReading(false)}
          onFocus={() => onReading(true)}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onReading(false);
          }}
        >
          {d.detail && !foldDetail && <p className="tt-diag-detail">{d.detail}</p>}

          {d.conflict && (
            <div className="tt-conflict">
              <Evidence
                side="expected"
                circular={d.code === 'CIRCULAR_TYPE'}
                type={printType(d.conflict.expected, { namer })}
                chain={d.conflict.expectedEvidence}
                source={source}
                onPoint={onPoint}
              />
              <Evidence
                side="actual"
                circular={d.code === 'CIRCULAR_TYPE'}
                type={printType(d.conflict.actual, { namer })}
                chain={d.conflict.actualEvidence}
                source={source}
                onPoint={onPoint}
              />
            </div>
          )}

          {places.length > 0 && (
            <div className="tt-suspects">
              <h3>Where to look</h3>
              <ol>
                {places.map(({ suspect: s, fixes }, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      className="tt-suspect"
                      onMouseEnter={() => onPoint({ kind: 'suspect', span: s.span })}
                      onMouseLeave={() => onPoint(null)}
                      onFocus={() => onPoint({ kind: 'suspect', span: s.span })}
                      onBlur={() => onPoint(null)}
                    >
                      <span className="tt-suspect-head">
                        <code>{source.slice(s.span).replace(/\s+/g, ' ')}</code>
                        <span className="tt-where">{where(source, s.span)}</span>
                        {i === 0 && leads && <span className="tt-most-likely">most likely</span>}
                      </span>
                      <span className="tt-suspect-why">{s.rationale}</span>
                    </button>
                    {fixes.map((f, j) => (
                      <FixRow key={j} fix={f} rationale={s.rationale} onApply={onApplyFix} />
                    ))}
                  </li>
                ))}
              </ol>
            </div>
          )}

          {others.length > 0 && (
            <div className="tt-fixes">
              <h3>{places.length > 0 ? 'Other fixes' : 'Fixes'}</h3>
              {others.map((f, i) => (
                <FixRow key={i} fix={f} rationale={null} onApply={onApplyFix} />
              ))}
            </div>
          )}

          {d.traceRef && canShowInTrace(d) && (
            <div className="tt-diag-actions">
              <button type="button" className="tt-link" onClick={() => onShowInTrace(d)}>
                Show step {d.traceRef.line} in the derivation
              </button>
            </div>
          )}

          {d.detail && foldDetail && (
            <details className="tt-diag-more">
              <summary>In words</summary>
              <p className="tt-diag-detail">{d.detail}</p>
            </details>
          )}

          {d.smlnjMessage && (
            <details className="tt-smlnj">
              <summary>What SML/NJ says</summary>
              {/* Focusable, so keyboard users can scroll a long message sideways. */}
              <pre tabIndex={0}>{d.smlnjMessage}</pre>
            </details>
          )}
        </div>
      )}
    </article>
  );
}

/** Errors and warnings; the selected one is open and colours its evidence in the code. */
export function Diagnostics(props: Props) {
  const { diagnostics, selected } = props;
  if (diagnostics.length === 0) return null;
  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = diagnostics.length - errors;
  const count = [
    errors > 0 ? `${errors} ${errors === 1 ? 'error' : 'errors'}` : '',
    warnings > 0 ? `${warnings} ${warnings === 1 ? 'warning' : 'warnings'}` : '',
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <section className="tt-diags" aria-label={`Problems: ${count}`}>
      <h2 className="tt-sr-only">Problems</h2>
      {diagnostics.map((d, i) => (
        <DiagnosticCard key={i} d={d} index={i} open={selected === i} props={props} />
      ))}
    </section>
  );
}
