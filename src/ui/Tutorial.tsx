import { useState } from 'react';
import { nextTask, tutorialStatus, type TutorialTaskStatus } from '../game/tutorial';
import type { TutorialTaskId } from '../game/types';
import { Sheet, useLedger, useProfile, useService } from './common';

export const COMPANION_OFF_HINT = '角色的慶祝與鼓勵提示，可以在「設定 → 角色陪伴」關閉。';

const STATE_LABEL: Record<TutorialTaskStatus['state'], string> = {
  done: '完成',
  todo: '待完成',
  later: '稍後再做',
  skipped: '已跳過',
};
const STATE_MARK: Record<TutorialTaskStatus['state'], string> = { done: '✓', todo: '○', later: '◷', skipped: '–' };

export function useTutorial() {
  const data = useLedger();
  const profile = useProfile();
  const list = tutorialStatus(data, profile);
  const done = list.filter((t) => t.state === 'done').length;
  return { list, done, next: nextTask(list), profile };
}

/** 首頁的新手任務卡：進度、下一步，可以稍後或打開完整清單。 */
export function TutorialCard({ onGo, onOpen, onLater }: { onGo: (id: TutorialTaskId) => void; onOpen: () => void; onLater: () => void }) {
  const { list, done, next } = useTutorial();
  if (!next) return null;
  const firstTodo = list.find((t) => t.id === 'first' && t.state !== 'done');
  return (
    <section className="card tutorial-card" aria-label="新手任務">
      <header className="card-head">
        <h2>新手任務 {done}/{list.length}</h2>
        <button className="link small" onClick={onOpen}>
          看全部 ›
        </button>
      </header>
      <div className="tut-progress" aria-hidden>
        <span style={{ width: `${(done / list.length) * 100}%` }} />
      </div>
      <p className="tut-next">
        <span className="muted small">下一步</span>
        <strong>{next.title}</strong>
        <small className="muted">{next.desc}</small>
      </p>
      <div className="row">
        <button className="primary" onClick={() => onGo(next.id)}>
          {next.go}
        </button>
        {firstTodo && next.id !== 'first' && (
          <button className="secondary" onClick={() => onGo('first')}>
            記我的第一筆
          </button>
        )}
      </div>
      <button className="link small tut-later" onClick={onLater}>
        稍後繼續
      </button>
    </section>
  );
}

/** 完整任務清單：每項可前往、稍後、跳過；完成的可以重看；設定也能打開。 */
export function TutorialSheet({
  onClose,
  onGo,
  onLater,
  onCompanion,
}: {
  onClose: () => void;
  onGo: (id: TutorialTaskId) => void;
  /** 稍後繼續：收起清單，首頁這次先不顯示 */
  onLater: () => void;
  onCompanion: () => void;
}) {
  const svc = useService();
  const { list, done, next, profile } = useTutorial();
  const [open, setOpen] = useState<TutorialTaskId | undefined>(next?.id);
  const listSkipped = profile?.tutorial?.list === 'skipped';
  const onHome = !listSkipped && !!(profile?.tutorial?.intro === 'mine' || profile?.tutorial?.intro === 'practice' || profile?.tutorial?.list === 'shown');

  return (
    <Sheet onClose={onClose} label="新手任務清單">
      <h2 className="sheet-title">新手任務 {done}/{list.length}</h2>
      <p className="muted small">每一項都可以跳過、稍後再做，完成的也能重看。</p>
      <ul className="tut-list">
        {list.map((t, i) => {
          const expanded = open === t.id;
          return (
            <li key={t.id} className={`tut-item ${t.state}`} aria-label={`${i + 1} ${t.title}：${STATE_LABEL[t.state]}`}>
              <button className="tut-head" aria-expanded={expanded} onClick={() => setOpen(expanded ? undefined : t.id)}>
                <span className="tut-mark" aria-hidden>
                  {STATE_MARK[t.state]}
                </span>
                <span className="tut-title">
                  {i + 1}. {t.title}
                </span>
                <span className="tut-state">{STATE_LABEL[t.state]}</span>
              </button>
              {expanded && (
                <div className="tut-body">
                  <p className="small">{t.desc}</p>
                  <div className="row wrap">
                    {t.state === 'skipped' ? (
                      <button className="secondary" onClick={() => svc.setTutorialTask(t.id, undefined)}>
                        恢復這項
                      </button>
                    ) : (
                      <button className="primary" onClick={() => onGo(t.id)}>
                        {t.state === 'done' ? `重看：${t.go.replace('我看懂了，', '')}` : t.go}
                      </button>
                    )}
                    {(t.state === 'todo' || t.state === 'later') && (
                      <>
                        {t.state === 'todo' && (
                          <button className="secondary" onClick={() => svc.setTutorialTask(t.id, 'later')}>
                            稍後
                          </button>
                        )}
                        <button className="link small" onClick={() => svc.setTutorialTask(t.id, 'skipped')}>
                          跳過
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <p className="hint companion-off" role="note">
        {COMPANION_OFF_HINT}{' '}
        <button className="link small" onClick={onCompanion}>
          前往設定
        </button>
      </p>
      <div className="row">
        <button className="secondary" onClick={onLater}>
          稍後繼續
        </button>
        {onHome ? (
          <button
            className="link small"
            onClick={async () => {
              await svc.setTutorialList('skipped');
              onClose();
            }}
          >
            跳過清單，不在首頁顯示
          </button>
        ) : (
          next && (
            <button
              className="link small"
              onClick={async () => {
                await svc.setTutorialList('shown');
                onClose();
              }}
            >
              放回首頁
            </button>
          )
        )}
      </div>
    </Sheet>
  );
}
