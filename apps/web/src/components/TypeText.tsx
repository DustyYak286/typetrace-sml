import { typePieces } from '../model/trace';

/**
 * A printed type with its type variables marked, so they get their own
 * colour and light up together when one of them is hovered (see App).
 */
export function TypeText({ text, className }: { text: string; className?: string }) {
  return (
    <code className={className}>
      {typePieces(text).map((p, i) =>
        p.tyvar ? (
          <span key={i} className="tt-tv" data-tv={p.text}>
            {p.text}
          </span>
        ) : (
          p.text
        ),
      )}
    </code>
  );
}
