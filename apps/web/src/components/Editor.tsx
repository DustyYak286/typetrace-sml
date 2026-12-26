import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { EditorState, StateEffect, StateField, type Range } from '@codemirror/state';
import {
  Decoration,
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  hoverTooltip,
  keymap,
  lineNumbers,
  WidgetType,
  type DecorationSet,
} from '@codemirror/view';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { Span, TextEdit } from '@typetrace/engine';
import { smlLanguage } from '../editor/sml';
import { editorTheme, smlHighlightStyle } from '../editor/theme';
import type { HoverInfo } from '../model/nodes';

export type HighlightTone =
  /** The code the current trace line is about. */
  | 'focus'
  /** A line the student is pointing at (a "from (n)" reference, a hovered line). */
  | 'preview'
  /** Evidence for the expected side of a type conflict. */
  | 'expected'
  /** Evidence for the actual side. */
  | 'actual'
  | 'error'
  | 'warning'
  /** A ranked suspect the student is pointing at. */
  | 'suspect'
  /** Code that plays no part in the error being read. */
  | 'dim';

export interface Highlight {
  readonly span: Span;
  readonly tone: HighlightTone;
}

const setHighlights = StateEffect.define<readonly Highlight[]>();

class PointMarker extends WidgetType {
  constructor(readonly tone: 'error' | 'warning') {
    super();
  }
  override eq(other: PointMarker) {
    return other.tone === this.tone;
  }
  toDOM() {
    const el = document.createElement('span');
    el.className = `tt-point tt-point-${this.tone}`;
    el.setAttribute('aria-hidden', 'true');
    return el;
  }
}

const highlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    let next = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setHighlights)) {
        const len = tr.state.doc.length;
        const ranges: Range<Decoration>[] = [];
        for (const h of e.value) {
          if (h.span.end > len || h.span.start > h.span.end) continue;
          if (h.span.start < h.span.end) {
            ranges.push(
              Decoration.mark({ class: `tt-hl tt-hl-${h.tone}` }).range(h.span.start, h.span.end),
            );
          } else if (h.tone === 'error' || h.tone === 'warning') {
            // A problem at a point (often "expected ... here" at the end of the file).
            ranges.push(
              Decoration.widget({ widget: new PointMarker(h.tone), side: 1 }).range(h.span.start),
            );
          }
        }
        next = Decoration.set(ranges, true);
      }
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

export interface EditorHandle {
  /** Apply edits as one undoable change. */
  applyEdits(edits: readonly TextEdit[]): void;
  /** Scroll so the span is visible (if it is not already). */
  reveal(span: Span): void;
  focus(): void;
}

interface Props {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly highlights: readonly Highlight[];
  /** Type at a position, for the hover tooltip; null when unknown. */
  readonly hover: (pos: number, side: -1 | 1) => HoverInfo | null;
  /** The student clicked in the code at this offset. */
  readonly onPointerSelect?: (pos: number) => void;
}

function hoverDom(info: HoverInfo): HTMLElement {
  const dom = document.createElement('div');
  dom.className = 'tt-hover';
  const code = document.createElement('code');
  code.className = 'tt-hover-code';
  code.textContent = info.text;
  const colon = document.createElement('span');
  colon.className = 'tt-hover-colon';
  colon.textContent = ' : ';
  const type = document.createElement('code');
  type.className = 'tt-hover-type';
  type.textContent = info.type;
  dom.append(code, colon, type);
  return dom;
}

export const Editor = forwardRef<EditorHandle, Props>(function Editor(
  { value, onChange, highlights, hover, onPointerSelect },
  ref,
) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const callbacks = useRef({ onChange, hover, onPointerSelect });
  callbacks.current = { onChange, hover, onPointerSelect };

  useEffect(() => {
    if (!host.current) return;
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          highlightActiveLine(),
          keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
          smlLanguage,
          syntaxHighlighting(smlHighlightStyle),
          editorTheme,
          highlightField,
          EditorView.contentAttributes.of({
            'aria-label': 'SML code. Press Escape then Tab to leave the editor.',
          }),
          hoverTooltip(
            (_view, pos, side) => {
              const info = callbacks.current.hover(pos, side);
              if (!info) return null;
              return {
                pos: info.span.start,
                end: info.span.end,
                above: true,
                create: () => ({ dom: hoverDom(info) }),
              };
            },
            { hoverTime: 250 },
          ),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) callbacks.current.onChange(u.state.doc.toString());
            if (
              u.selectionSet &&
              !u.docChanged &&
              u.transactions.some((tr) => tr.isUserEvent('select.pointer'))
            ) {
              callbacks.current.onPointerSelect?.(u.state.selection.main.head);
            }
          }),
        ],
      }),
    });
    view.current = v;
    return () => {
      v.destroy();
      view.current = null;
    };
    // The editor is created once; `value` changes from outside are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
    }
  }, [value]);

  useEffect(() => {
    view.current?.dispatch({ effects: setHighlights.of(highlights) });
  }, [highlights]);

  useImperativeHandle(
    ref,
    () => ({
      applyEdits(edits) {
        const v = view.current;
        if (!v) return;
        const len = v.state.doc.length;
        const changes = edits
          .filter((e) => e.span.start <= e.span.end && e.span.end <= len)
          .map((e) => ({ from: e.span.start, to: e.span.end, insert: e.newText }))
          .sort((a, b) => a.from - b.from);
        v.dispatch({ changes, userEvent: 'input.fix' });
        v.focus();
      },
      reveal(span) {
        const v = view.current;
        if (!v || span.end > v.state.doc.length) return;
        // Scroll the editor itself, never the page: on a phone the derivation
        // sits below the code, and moving the page would hide the line being read.
        const sc = v.scrollDOM;
        const block = v.lineBlockAt(span.start);
        const top = block.top + v.documentPadding.top;
        const bottom = block.bottom + v.documentPadding.top;
        if (top < sc.scrollTop) sc.scrollTop = Math.max(0, top - block.height);
        else if (bottom > sc.scrollTop + sc.clientHeight)
          sc.scrollTop = bottom - sc.clientHeight + block.height;
        // Long lines do not wrap, so the code may also be off to the side.
        const at = v.coordsAtPos(span.start);
        if (at) {
          const box = sc.getBoundingClientRect();
          const gutter = v.dom.querySelector<HTMLElement>('.cm-gutters')?.offsetWidth ?? 0;
          if (at.left < box.left + gutter || at.right > box.right) {
            sc.scrollLeft += at.left - (box.left + gutter) - 24;
          }
        }
      },
      focus() {
        view.current?.focus();
      },
    }),
    [],
  );

  return <div className="tt-editor" ref={host} />;
});
