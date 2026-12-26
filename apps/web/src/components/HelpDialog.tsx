import { DERIVATION_RULES, type DerivationRule } from '@typetrace/engine';
import { Icon } from './Icon';
import { useModal } from './useModal';

interface Props {
  readonly open: boolean;
  readonly onClose: () => void;
}

const MAIN_ORDER = (Object.keys(DERIVATION_RULES) as DerivationRule[]).filter(
  (r) => DERIVATION_RULES[r].number !== null,
);
const EXTRA_ORDER = (Object.keys(DERIVATION_RULES) as DerivationRule[]).filter(
  (r) => DERIVATION_RULES[r].number === null,
);

/** How to read a derivation, the rules, and the keyboard shortcuts. */
export function HelpDialog({ open, onClose }: Props) {
  const ref = useModal(open);

  return (
    <dialog
      ref={ref}
      className="tt-help"
      aria-labelledby="tt-help-title"
      onClose={onClose}
      onClick={(e) => {
        // A click on the backdrop (the dialog element itself) closes it.
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="tt-help-body">
        <header>
          <h2 id="tt-help-title">How to read a derivation</h2>
          <button type="button" className="tt-icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <p>
          TypeTrace works out the type of each declaration one numbered fact per line, with why it
          holds next to it. <code>(6) 'a = int</code> means “line 6 learned that <code>'a</code> is{' '}
          <code>int</code>”, and “from (2) (5)” names the lines it follows from (click them to jump
          there).
        </p>
        <ul className="tt-help-tips">
          <li>The code each line is about lights up in the editor.</li>
          <li>Hover over any part of the code to see its type.</li>
          <li>Hover over a line to see why it holds; the current line explains it in full.</li>
          <li>Hover over a type variable to light up everywhere it appears.</li>
          <li>
            <strong>Type variables</strong> lists what each one stands for and what the steps have
            found so far.
          </li>
          <li>
            The types under the code stay blurred until the last step. Press one to see it sooner.
          </li>
        </ul>
        <h3>Why a line holds</h3>
        <ul className="tt-help-rules">
          {MAIN_ORDER.map((r) => (
            <li key={r}>
              <strong>{DERIVATION_RULES[r].title}.</strong> {DERIVATION_RULES[r].summary}
            </li>
          ))}
        </ul>
        <details>
          <summary>Other reasons you may see</summary>
          <ul className="tt-help-rules">
            {EXTRA_ORDER.map((r) => (
              <li key={r}>
                <strong>{DERIVATION_RULES[r].title}.</strong> {DERIVATION_RULES[r].summary}
              </li>
            ))}
          </ul>
        </details>
        <h3>Keyboard</h3>
        <table className="tt-keys">
          <tbody>
            <tr>
              <td>
                <kbd>→</kbd> / <kbd>←</kbd>
              </td>
              <td>Next / previous step</td>
            </tr>
            <tr>
              <td>
                <kbd>Home</kbd> / <kbd>End</kbd>
              </td>
              <td>First / last step</td>
            </tr>
            <tr>
              <td>
                <kbd>]</kbd> / <kbd>[</kbd>
              </td>
              <td>Next / previous declaration</td>
            </tr>
            <tr>
              <td>
                <kbd>Esc</kbd> then <kbd>Tab</kbd>
              </td>
              <td>Leave the code editor (Tab indents while you type)</td>
            </tr>
            <tr>
              <td>
                <kbd>?</kbd>
              </td>
              <td>This help</td>
            </tr>
          </tbody>
        </table>
        <p className="tt-muted">Step keys work whenever the code editor does not have the focus.</p>
      </div>
    </dialog>
  );
}
