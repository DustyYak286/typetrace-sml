/**
 * Editor look. Colours come from CSS variables (styles.css), so the editor
 * follows the page's light or dark theme without being rebuilt.
 */
import { HighlightStyle } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';

export const smlHighlightStyle = HighlightStyle.define([
  { tag: t.keyword, color: 'var(--syn-keyword)', fontWeight: '600' },
  { tag: t.comment, color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: [t.string, t.special(t.string)], color: 'var(--syn-string)' },
  { tag: t.number, color: 'var(--syn-number)' },
  { tag: t.typeName, color: 'var(--syn-type)' },
  { tag: t.special(t.typeName), color: 'var(--syn-tyvar)', fontStyle: 'italic' },
  { tag: [t.atom, t.className], color: 'var(--syn-constructor)' },
  { tag: t.namespace, color: 'var(--syn-namespace)' },
  { tag: t.definition(t.variableName), color: 'var(--syn-definition)', fontWeight: '600' },
  { tag: t.operator, color: 'var(--syn-operator)' },
  { tag: [t.punctuation, t.bracket], color: 'var(--syn-punctuation)' },
]);

export const editorTheme = EditorView.theme({
  '&': {
    color: 'var(--fg)',
    backgroundColor: 'var(--surface)',
    fontSize: '15px',
    height: '100%',
  },
  '.cm-scroller': {
    fontFamily: 'var(--font-mono)',
    lineHeight: '1.6',
  },
  '.cm-content': { caretColor: 'var(--fg)', padding: '8px 0' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--fg)' },
  '&.cm-focused': { outline: 'none' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection':
    { backgroundColor: 'var(--selection)' },
  '.cm-gutters': {
    backgroundColor: 'var(--surface)',
    color: 'var(--muted)',
    border: 'none',
    borderRight: '1px solid var(--line)',
  },
  '.cm-activeLine': { backgroundColor: 'var(--active-line)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--active-line)', color: 'var(--fg)' },
  '&.cm-focused .cm-matchingBracket': {
    backgroundColor: 'var(--bracket-match)',
    outline: 'none',
  },
  '.cm-tooltip': {
    border: '1px solid var(--line)',
    backgroundColor: 'var(--surface-raised)',
    color: 'var(--fg)',
    borderRadius: '8px',
    boxShadow: 'var(--shadow)',
  },
});
