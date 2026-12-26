/** A blurred spoiler: the student presses it to see the text. */
export function Spoiler({
  text,
  label,
  onReveal,
}: {
  text: string;
  label: string;
  onReveal: () => void;
}) {
  // The name comes from the hidden label, not aria-label: the blurred text is
  // visible but must not be read out (it is the answer).
  return (
    <button type="button" className="tt-reveal" onClick={onReveal} data-tip="Press to reveal">
      <span className="tt-sr-only">{label}</span>
      <code aria-hidden="true">{text}</code>
    </button>
  );
}
