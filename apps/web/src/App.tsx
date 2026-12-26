import {
  SourceFile,
  type CheckResult,
  type Diagnostic,
  type FixSuggestion,
  type NodeId,
  type TopBinding,
} from '@typetrace/engine';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bindings } from './components/Bindings';
import { DecNav, type DecStatus } from './components/DecNav';
import { Diagnostics, type DiagnosticPointer } from './components/Diagnostics';
import { Editor, type EditorHandle, type Highlight } from './components/Editor';
import { ExamplesDialog } from './components/ExamplesDialog';
import { HelpDialog } from './components/HelpDialog';
import { Icon } from './components/Icon';
import { TracePanel } from './components/TracePanel';
import { TypeVarTable } from './components/TypeVarTable';
import { DEFAULT_EXAMPLE, exampleForSource, type Example } from './engine/examples';
import {
  complementSpans,
  emptyIndex,
  hoverAt,
  indexProgram,
  topDecAt,
  type ProgramIndex,
} from './model/nodes';
import { whereSmlnjStops } from './model/phrases';
import { clauseSections } from './model/sections';
import { decodeShare, encodeShare, followShare, type ShareState } from './state/share';
import { load, save } from './state/storage';
import { useTheme } from './state/theme';
import { useChecker } from './state/useChecker';

const NO_DIAGNOSTICS: readonly Diagnostic[] = [];
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const diagKey = (d: Diagnostic) => `${d.code}@${d.span.start}`;

function initialState(): ShareState {
  const shared = decodeShare(window.location.hash);
  if (shared) return shared;
  const saved = load('source');
  if (saved !== null && saved.trim() !== '') return { source: saved, dec: 0, step: 1 };
  return { source: DEFAULT_EXAMPLE.source, dec: 0, step: 1 };
}

/** Error/warning status of each declaration, for the navigator. */
function decStatuses(result: CheckResult, index: ProgramIndex): DecStatus[] {
  return result.traces.map((t) => {
    const span = index.topDecs.find((d) => d.id === t.dec)?.span;
    let status: DecStatus = 'ok';
    for (const d of result.diagnostics) {
      const inside =
        d.traceRef?.dec === t.dec ||
        (span !== undefined && span.start <= d.span.start && d.span.end <= span.end);
      if (!inside) continue;
      if (d.severity === 'error') return 'error';
      status = 'warning';
    }
    return status;
  });
}

const THEME_ICON = { system: 'auto', dark: 'moon', light: 'sun' } as const;

export function App() {
  const initial = useMemo(initialState, []);
  const [source, setSource] = useState(initial.source);
  const [nav, setNav] = useState({ dec: initial.dec, step: initial.step });
  const stepMemory = useRef(new Map<number, number>());
  const [showAll, setShowAllState] = useState(() => load('showAll') === '1');
  const [preview, setPreview] = useState<number | null>(null);
  /** undefined: open the first error automatically; null: the student closed it. */
  const [selectedKey, setSelectedKey] = useState<string | null | undefined>(undefined);
  const [pointer, setPointer] = useState<DiagnosticPointer | null>(null);
  const [readingError, setReadingError] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [examplesOpen, setExamplesOpen] = useState(false);
  const [shareNote, setShareNote] = useState<string | null>(null);
  /** Declarations (by title) whose answer the student has seen; answers start hidden. */
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(() => new Set());
  /** The type variable under the pointer: all its occurrences light up. */
  const [hoverTv, setHoverTv] = useState<string | null>(null);
  const [theme, cycleTheme] = useTheme();
  const editor = useRef<EditorHandle>(null);

  const checker = useChecker(source);
  const outcome = checker.outcome;
  const fresh = checker.checkedSource === source;
  const result = outcome?.kind === 'result' ? outcome.result : null;
  const checkedText = checker.checkedSource ?? '';

  const index = useMemo(() => (result ? indexProgram(result.parse.program) : emptyIndex), [result]);
  const srcFile = useMemo(() => new SourceFile(checkedText), [checkedText]);
  const diagnostics: readonly Diagnostic[] = result?.diagnostics ?? NO_DIAGNOSTICS;
  const statuses = useMemo(() => (result ? decStatuses(result, index) : []), [result, index]);

  const traces = result?.traces ?? [];
  const decIndex = clamp(nav.dec, 0, Math.max(0, traces.length - 1));
  const trace = traces[decIndex];
  const step = trace ? clamp(nav.step, 1, Math.max(1, trace.lines.length)) : 1;

  // ---- answers (hidden until the last step, or until the student presses them) ----

  const atEnd = !!trace && step >= trace.lines.length;
  useEffect(() => {
    if (fresh && trace && atEnd && !revealed.has(trace.title)) {
      setRevealed((r) => new Set(r).add(trace.title));
    }
  }, [fresh, trace, atEnd, revealed]);
  const titleOf = (dec: NodeId) => traces.find((t) => t.dec === dec);
  // Nothing to step through (no trace, or a trace with no lines): nothing to hide.
  const isRevealed = (dec: NodeId) => {
    const t = titleOf(dec);
    return !t || t.lines.length === 0 || revealed.has(t.title);
  };
  const reveal = (decs: readonly NodeId[]) =>
    setRevealed((r) => {
      const next = new Set(r);
      for (const d of decs) {
        const t = titleOf(d);
        if (t) next.add(t.title);
      }
      return next;
    });
  const decBindings = trace ? (result?.bindings ?? []).filter((b) => b.dec === trace.dec) : [];
  // The REPL's printing of the name the derivation ends on, for the renaming note.
  const lastFact = trace?.lines[trace.lines.length - 1]?.fact;
  const finalPrinted =
    lastFact?.kind === 'has-scheme'
      ? (decBindings.find((b) => b.name === lastFact.subject.text)?.printed ?? null)
      : null;
  // Where SML/NJ's `use` would stop (the engine checks on, so every mistake shows).
  const stop = useMemo(
    () => (result ? whereSmlnjStops(result.parse.program, checkedText, diagnostics) : null),
    [result, checkedText, diagnostics],
  );
  const sections = useMemo(
    () =>
      result && trace
        ? clauseSections(trace, result.parse.program, index.spans, checkedText)
        : null,
    [result, trace, index, checkedText],
  );

  // Which diagnostic is open.
  let selected: number | null = null;
  if (selectedKey !== null) {
    const byKey = selectedKey ? diagnostics.findIndex((d) => diagKey(d) === selectedKey) : -1;
    const firstError = diagnostics.findIndex((d) => d.severity === 'error');
    selected = byKey >= 0 ? byKey : firstError >= 0 ? firstError : null;
  }

  // ---- navigation -------------------------------------------------------

  const goTo = useCallback(
    (dec: number, step?: number) => {
      setNav((cur) => {
        stepMemory.current.set(cur.dec, cur.step);
        return { dec, step: step ?? stepMemory.current.get(dec) ?? 1 };
      });
      setPreview(null);
    },
    [setNav],
  );
  const setStep = useCallback((s: number) => setNav((cur) => ({ ...cur, step: s })), []);
  const setShowAll = (v: boolean) => {
    setShowAllState(v);
    save('showAll', v ? '1' : '0');
  };

  const loadSource = (text: string) => {
    setSource(text);
    setRevealed(new Set());
    stepMemory.current.clear();
    setNav({ dec: 0, step: 1 });
    setSelectedKey(undefined);
    setPreview(null);
    setPointer(null);
  };

  const loadExample = (ex: Example) => {
    loadSource(ex.source);
    setExamplesOpen(false);
  };

  // Keep the shown code in view when the step changes.
  const focusSpan = fresh && trace ? index.spans.get(trace.lines[step - 1]?.focus[0] ?? -1) : null;
  useEffect(() => {
    if (focusSpan) editor.current?.reveal(focusSpan);
    // Only when the student moves, not on every re-check.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decIndex, step]);

  // ---- URL hash and saved code -------------------------------------------

  const writeHash = useCallback(() => {
    const hash = encodeShare({ source, dec: decIndex, step });
    if (window.location.hash !== hash) {
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${window.location.search}${hash}`,
      );
    }
  }, [source, decIndex, step]);

  useEffect(() => {
    const t = setTimeout(() => {
      writeHash();
      save('source', source);
    }, 300);
    return () => clearTimeout(t);
  }, [writeHash, source]);

  useEffect(() => {
    const onHash = () => {
      const link = followShare(window.location.hash, source);
      if (!link) return;
      // A link to the code already shown still moves to its declaration and step.
      if (link.source !== null) loadSource(link.source);
      setNav({ dec: link.dec, step: link.step });
      setPreview(null);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  });

  const share = async () => {
    writeHash();
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      setShareNote('Link copied. It contains your code and the current step.');
    } catch {
      setShareNote(url);
    }
  };
  useEffect(() => {
    if (shareNote === null) return;
    const t = setTimeout(() => setShareNote(null), 6000);
    return () => clearTimeout(t);
  }, [shareNote]);

  // ---- keyboard ------------------------------------------------------------

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('.cm-editor, input, select, textarea, dialog')) {
        if (e.key === '?' && target.closest('dialog')) setHelpOpen(false);
        return;
      }
      const total = trace?.lines.length ?? 0;
      let handled = true;
      switch (e.key) {
        case 'ArrowRight':
          if (total) setStep(Math.min(total, step + 1));
          break;
        case 'ArrowLeft':
          if (total) setStep(Math.max(1, step - 1));
          break;
        case 'Home':
          if (total) setStep(1);
          break;
        case 'End':
          if (total) setStep(total);
          break;
        case ']':
          if (traces.length) goTo(Math.min(traces.length - 1, decIndex + 1));
          break;
        case '[':
          if (traces.length) goTo(Math.max(0, decIndex - 1));
          break;
        case '?':
          setHelpOpen(true);
          break;
        default:
          handled = false;
      }
      if (handled) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [trace, step, traces.length, decIndex, goTo, setStep]);

  // ---- highlights ------------------------------------------------------------

  const highlights = useMemo<Highlight[]>(() => {
    if (!fresh) return [];
    const hs: Highlight[] = [];
    for (const d of diagnostics) {
      hs.push({ span: d.span, tone: d.severity === 'error' ? 'error' : 'warning' });
    }
    const open = selected !== null ? diagnostics[selected] : undefined;
    if (open?.conflict) {
      for (const s of open.conflict.expectedEvidence.steps)
        hs.push({ span: s.span, tone: 'expected' });
      for (const s of open.conflict.actualEvidence.steps) hs.push({ span: s.span, tone: 'actual' });
    }
    if (trace) {
      for (const id of trace.lines[step - 1]?.focus ?? []) {
        const span = index.spans.get(id);
        if (span) hs.push({ span, tone: 'focus' });
      }
      if (preview !== null && preview !== step) {
        for (const id of trace.lines[preview - 1]?.focus ?? []) {
          const span = index.spans.get(id);
          if (span) hs.push({ span, tone: 'preview' });
        }
      }
    }
    if (pointer) {
      hs.push({ span: pointer.span, tone: pointer.kind === 'suspect' ? 'suspect' : pointer.side });
    }
    // While the student reads an explanation, dim the code that has nothing to do with it.
    if (readingError && open) {
      const keep = [
        open.span,
        ...(open.conflict?.expectedEvidence.steps ?? []).map((s) => s.span),
        ...(open.conflict?.actualEvidence.steps ?? []).map((s) => s.span),
        ...open.suspects.map((s) => s.span),
      ];
      for (const span of complementSpans(keep, checkedText.length)) hs.push({ span, tone: 'dim' });
    }
    return hs;
  }, [
    fresh,
    diagnostics,
    selected,
    trace,
    step,
    preview,
    pointer,
    index,
    readingError,
    checkedText,
  ]);

  const hover = useCallback(
    (pos: number, side: -1 | 1) =>
      fresh && result ? hoverAt(result, index, source, pos, side) : null,
    [fresh, result, index, source],
  );

  const onPointerSelect = (pos: number) => {
    if (!fresh || !result) return;
    const k = topDecAt(index, pos);
    const id = index.topDecs[k]?.id;
    const ti = traces.findIndex((t) => t.dec === id);
    if (ti >= 0 && ti !== decIndex) goTo(ti);
  };

  // ---- diagnostics actions ----------------------------------------------------

  const traceIndexOf = (dec: number) => traces.findIndex((t) => t.dec === dec);
  const onShowInTrace = (d: Diagnostic) => {
    if (!d.traceRef) return;
    const i = traceIndexOf(d.traceRef.dec);
    if (i >= 0) goTo(i, d.traceRef.line);
  };
  const onOpenDiagnostic = (i: number) => {
    const d = diagnostics[i];
    if (!d) return;
    setSelectedKey(diagKey(d));
    requestAnimationFrame(() =>
      document.getElementById(`tt-diag-${i}-title`)?.scrollIntoView?.({ block: 'nearest' }),
    );
  };
  const onApplyFix = (fix: FixSuggestion) => {
    editor.current?.applyEdits(fix.edits);
    setSelectedKey(undefined);
    setPointer(null);
  };
  const onShowBinding = (b: TopBinding) => {
    const i = traceIndexOf(b.dec);
    if (i >= 0) goTo(i, traces[i]?.lines.length ?? 1);
  };

  // ---- render ----------------------------------------------------------------

  const currentExample = exampleForSource(source);

  const status = fresh ? null : 'Checking…';

  return (
    <div className="tt-app">
      <header className="tt-top">
        <div className="tt-brand">
          <span className="tt-logo" aria-hidden="true">
            τ
          </span>
          <div>
            <h1>TypeTrace</h1>
            <p className="tt-tagline">How SML finds a type, step by step</p>
          </div>
        </div>
        <div className="tt-toolbar">
          <button
            type="button"
            className="tt-btn"
            onClick={() => setExamplesOpen(true)}
            aria-haspopup="dialog"
            title={currentExample ? `Examples (showing: ${currentExample.label})` : 'Examples'}
          >
            <Icon name="book" size={16} /> Examples
          </button>
          <button type="button" className="tt-btn" onClick={share}>
            <Icon name="share" size={16} /> Share
          </button>
          <button
            type="button"
            className="tt-icon-btn"
            onClick={cycleTheme}
            aria-label={`Theme: ${theme}. Change theme`}
            title={`Theme: ${theme}`}
          >
            <Icon name={THEME_ICON[theme]} />
          </button>
          <button
            type="button"
            className="tt-icon-btn"
            onClick={() => setHelpOpen(true)}
            aria-label="Help"
            title="Help (?)"
          >
            <Icon name="help" />
          </button>
        </div>
        {shareNote && (
          <div className="tt-toast" role="status">
            {shareNote.startsWith('http') ? (
              <>
                Copy this link:{' '}
                <input
                  readOnly
                  value={shareNote}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-label="Share link"
                />
              </>
            ) : (
              shareNote
            )}
          </div>
        )}
      </header>

      <main className="tt-main">
        <section className="tt-left" aria-label="Code">
          <div className="tt-card tt-editor-card">
            <Editor
              ref={editor}
              value={source}
              onChange={setSource}
              highlights={highlights}
              hover={hover}
              onPointerSelect={onPointerSelect}
            />
            <div className="tt-status" role="status" aria-live="polite">
              {status}
            </div>
          </div>
          {fresh && (
            <Diagnostics
              traces={result?.traces ?? []}
              diagnostics={diagnostics}
              source={srcFile}
              selected={selected}
              onSelect={(i) => {
                setSelectedKey(i === null ? null : diagKey(diagnostics[i] as Diagnostic));
                setPointer(null);
              }}
              onApplyFix={onApplyFix}
              onShowInTrace={onShowInTrace}
              onPoint={setPointer}
              onReading={setReadingError}
              canShowInTrace={(d) => d.traceRef !== null && traceIndexOf(d.traceRef.dec) >= 0}
            />
          )}
          {result && (
            <Bindings
              bindings={result.bindings}
              onShow={onShowBinding}
              isRevealed={isRevealed}
              onReveal={reveal}
              stopped={stop?.decs}
            />
          )}
        </section>

        <section className={`tt-right ${fresh ? '' : 'tt-stale'}`} aria-label="Derivation">
          {outcome === null && <p className="tt-muted">Checking…</p>}
          {outcome?.kind === 'crash' && (
            <div className="tt-card tt-notice tt-notice-crash" role="alert">
              <h2>TypeTrace could not check this program</h2>
              <p>{outcome.message}</p>
              <p className="tt-muted">This is a problem in TypeTrace, not in your code.</p>
            </div>
          )}
          {result && traces.length === 0 && (
            <div className="tt-card tt-notice">
              {result.parse.diagnostics.some((d) => d.severity === 'error') ? (
                <>
                  <h2>Fix the syntax first</h2>
                  <p>
                    SML could not read the code, so there are no types to work out yet. The message
                    on the left says where it got stuck.
                  </p>
                </>
              ) : (
                <>
                  <h2>Nothing to show yet</h2>
                  <p>
                    Write a declaration on the left, for example <code>fun double x = 2 * x</code>.
                  </p>
                </>
              )}
            </div>
          )}
          {result && trace && (
            <div
              className="tt-card tt-derivation"
              onMouseOver={(e) => {
                const tv = (e.target as HTMLElement).closest('[data-tv]')?.getAttribute('data-tv');
                setHoverTv(tv ?? null);
              }}
              onMouseLeave={() => setHoverTv(null)}
            >
              {/* Type variable names are 'a, ''b, ...: safe inside a quoted attribute selector. */}
              {hoverTv && (
                <style>{`.tt-derivation .tt-tv[data-tv="${hoverTv}"] { background: var(--tv-hl); }`}</style>
              )}
              <DecNav traces={traces} status={statuses} current={decIndex} onSelect={goTo} />
              <h2 className="tt-derivation-title">
                <code>{trace.title}</code>
              </h2>
              {stop?.decs.has(trace.dec) && stop.errorDec !== trace.dec && (
                <p className="tt-muted tt-stop-note">
                  SML/NJ stops at the first error (line {stop.line}), so it does not bind this; the
                  steps are shown so you can keep going.
                </p>
              )}
              <TracePanel
                trace={trace}
                step={step}
                onStep={setStep}
                showAll={showAll}
                onShowAll={setShowAll}
                preview={preview}
                onPreview={setPreview}
                onOpenDiagnostic={onOpenDiagnostic}
                sections={sections}
              />
              {/* A declaration with nothing to infer (a signature, say) has no steps to sum up. */}
              {trace.lines.length > 0 && (
                <TypeVarTable trace={trace} step={step} onStep={setStep} printed={finalPrinted} />
              )}
            </div>
          )}
        </section>
      </main>

      <HelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
      <ExamplesDialog
        open={examplesOpen}
        onClose={() => setExamplesOpen(false)}
        current={currentExample?.id}
        onPick={loadExample}
      />
    </div>
  );
}
