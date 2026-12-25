/** First, last and the pages around the current one; null marks a gap. */
function pageList(current: number, count: number) {
  const wanted = [...new Set([1, current - 1, current, current + 1, count])].filter((page) => page >= 1 && page <= count).sort((a, b) => a - b);
  return wanted.flatMap((page, index) => (index && page - wanted[index - 1] > 1 ? [null, page] : [page]));
}

/** Numbered pages. Nothing is drawn when everything fits on one. */
export default function Pager({ page, count, onTurn, label }: { page: number; count: number; onTurn: (page: number) => void; label: string }) {
  if (count <= 1) return null;
  return (
    <nav className="pager" aria-label={label}>
      <button type="button" className="button button-small" disabled={page <= 1} onClick={() => onTurn(page - 1)}>Previous</button>
      {pageList(page, count).map((item, index) => item === null
        ? <span key={`gap-${index}`} aria-hidden="true">…</span>
        : <button type="button" className="button button-small pager-number" key={item} aria-label={`Page ${item}`} aria-current={item === page ? "page" : undefined} onClick={() => onTurn(item)}>{item}</button>)}
      <button type="button" className="button button-small" disabled={page >= count} onClick={() => onTurn(page + 1)}>Next</button>
    </nav>
  );
}
