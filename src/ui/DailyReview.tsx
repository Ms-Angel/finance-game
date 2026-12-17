import { useEffect, useMemo, useState } from 'react';
import { addDays, shortDate } from '../core/dates';
import { dayReview } from '../core/dailyReview';
import { COMPANION_TEXT } from '../game/companion';
import { CompanionBubble } from './Companion';
import { Money, useLedger, useService } from './common';

/**
 * 這台裝置上，回顧卡的狀態（只記日期，不進備份）：
 * - shownFor：哪一天的回顧已經出現過（同一天重開不再播角色慶祝）
 * - dismissedFor：哪一天的回顧已按「知道了」收起
 */
const KEY = 'fg.dailyReview';
interface ReviewState {
  shownFor?: string;
  dismissedFor?: string;
}
function readState(): ReviewState {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as ReviewState;
  } catch {
    return {};
  }
}
function writeState(patch: ReviewState) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...readState(), ...patch }));
  } catch {
    /* 無法寫入時只是下次可能再播一次 */
  }
}

/**
 * 首頁「昨天回顧」：換日後第一次開 App 出現。
 * 預算、實際支出與達標結果一律顯示；角色慶祝或安慰只在第一次出現時播（依開關）。
 * 補記或修改昨天的交易，結果會跟著重算，但不重播慶祝。
 */
export function DailyReviewCard() {
  const data = useLedger();
  const svc = useService();
  const date = addDays(svc.today(), -1);
  const review = useMemo(() => dayReview(data, date), [data, date]);
  // 開啟時就決定這次要不要播角色（之後結果更新也不重播）
  const [firstShow] = useState(() => readState().shownFor !== date);
  const [dismissed, setDismissed] = useState(() => readState().dismissedFor === date);
  // 第一次看到時的結果；之後補記讓結果改變，也不換成另一種角色提示
  const [initial] = useState(() => (review.kind === 'result' ? review.achieved : null));
  const shown = review.kind !== 'skip';
  useEffect(() => {
    if (shown) writeState({ shownFor: date });
  }, [shown, date]);

  if (review.kind === 'skip' || dismissed) return null;
  const label = `昨天回顧（${shortDate(date)}）`;
  return (
    <section className="card review-card" aria-label={label}>
      <div className="review-head">
        <strong>{label}</strong>
        {review.kind === 'result' && review.achieved && (
          <span className="review-badge" aria-label="達標徽記">
            🏅 達標
          </span>
        )}
      </div>
      {review.kind === 'no-spending' ? (
        <p className="review-line">
          昨天沒有支出紀錄<small className="muted">（日常預算 <Money value={review.budget} />）</small>
        </p>
      ) : (
        <>
          <p className="review-line">
            預算 <Money value={review.budget} />・實際支出 <Money value={review.spent} />
          </p>
          <p className={`review-result ${review.achieved ? 'good' : 'over'}`}>
            {review.achieved
              ? review.spent === review.budget
                ? '剛好花完，達標'
                : `達標，還剩 $${(review.budget - review.spent).toLocaleString()}`
              : `超出 $${review.over.toLocaleString()}`}
          </p>
          {review.lines.length > 1 && (
            <ul className="review-lines small muted">
              {review.lines.map((l) => (
                <li key={l.envelopeId}>
                  {l.name}：預算 ${l.budget.toLocaleString()}・支出 ${l.spent.toLocaleString()}
                </li>
              ))}
            </ul>
          )}
          {firstShow && review.achieved === initial &&
            (review.achieved ? (
              <CompanionBubble kind="celebrate" text={COMPANION_TEXT.yesterdayAchieved()} />
            ) : (
              <CompanionBubble kind="comfort" text={COMPANION_TEXT.yesterdayOver(review.over)} />
            ))}
        </>
      )}
      <button
        className="link small"
        onClick={() => {
          writeState({ dismissedFor: date });
          setDismissed(true);
        }}
      >
        知道了
      </button>
    </section>
  );
}
