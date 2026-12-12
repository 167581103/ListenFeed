"use client";

import type { ListeningSegment } from "@/lib/listening-segments";

export function ListeningSheet({
  index,
  total,
  segment,
  revealed,
  notes,
  onClose,
  onPrev,
  onReplay,
  onPrimary,
}: {
  index: number;
  total: number;
  segment: ListeningSegment | null;
  revealed: boolean;
  notes?: string;
  onClose: () => void;
  onPrev: () => void;
  onReplay: () => void;
  onPrimary: () => void;
}) {
  const last = total > 0 && index === total - 1;
  const primary = !segment ? "" : !revealed ? "听懂了" : last ? "完整回听" : "下一句";

  return (
    <section className="listening-sheet" aria-label="精听">
      <header className="listening-top">
        <button type="button" className="account-entry" onClick={onClose}>
          返回
        </button>
        {total > 0 && <span className="card-id">第 {index + 1}/{total} 句</span>}
      </header>
      <div className="listening-body">
        {!segment && <p className="stage-status">这条没有逐句文稿</p>}
        {segment && revealed && (
          <div className="answer">
            {segment.speaker && <p className="speaker">{segment.speaker}</p>}
            <p className="sentence-line">{segment.line}</p>
            {segment.translation && <p className="translation">{segment.translation}</p>}
            {segment.terms && segment.terms.length > 0 && (
              <ul className="terms">
                {segment.terms.map((term) => (
                  <li key={term}>{term}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {revealed && last && notes && <p className="read-notes">{notes}</p>}
      </div>
      {segment && (
        <div className="listening-actions">
          <div className="listening-pair">
            <button type="button" className="secondary-action" onClick={onPrev} disabled={index === 0}>
              上一句
            </button>
            <button type="button" className="secondary-action" onClick={onReplay}>
              重播
            </button>
          </div>
          <button type="button" className="primary-action" onClick={onPrimary}>
            {primary}
          </button>
        </div>
      )}
    </section>
  );
}
