import { useEffect, useState } from 'react';
import { COMPANION_LABEL, companionPrefs } from '../game/companion';
import { DEFAULT_APPEARANCE } from '../game/catalog';
import type { CompanionKind } from '../game/types';
import { Avatar } from './Avatar';
import { Card, useProfile, useService } from './common';

/** 共用判斷：這類陪伴提示現在要不要出現。 */
export function useCompanion() {
  return companionPrefs(useProfile());
}

/**
 * 角色陪伴的一句話＋小動畫。這類提示關閉時整個不顯示；
 * 必要資訊（金額、進度、缺口）由呼叫的畫面另外顯示，不放在這裡。
 * 這類提示第一次出現時附「關閉這類提示」。
 */
export function CompanionBubble({ kind, text }: { kind: CompanionKind; text: string }) {
  const svc = useService();
  const profile = useProfile();
  const prefs = companionPrefs(profile);
  // 只在這次出現時判斷是不是第一次，標記已看過後按鈕仍留在這一則上
  const [first] = useState(() => !prefs.seen[kind]);
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (prefs[kind] && first) void svc.markCompanionSeen(kind);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (closed)
    return (
      <p className="companion-off small muted" role="status">
        已關閉這類提示，可在「設定 → 角色陪伴」重新開啟。
      </p>
    );
  if (!prefs[kind]) return null;
  return (
    <div className={`companion companion-${kind}`} role="note" aria-label={kind === 'celebrate' ? '角色慶祝' : '角色鼓勵'}>
      <span className="companion-avatar" aria-hidden>
        <Avatar appearance={profile?.appearance ?? DEFAULT_APPEARANCE} view="face" expr={kind === 'celebrate' ? 'happy' : 'normal'} className="companion-img" />
        {kind === 'celebrate' && (
          <span className="companion-sparkles">
            <span>✦</span>
            <span>✧</span>
            <span>✦</span>
          </span>
        )}
      </span>
      <span className="companion-text">
        <span>{text}</span>
        {first && (
          <button
            className="link small companion-close"
            onClick={async () => {
              await svc.setCompanion(kind, false);
              setClosed(true);
            }}
          >
            關閉這類提示
          </button>
        )}
      </span>
    </div>
  );
}

/** 設定 → 角色陪伴：兩個獨立開關。 */
export function CompanionSettings({ onToast }: { onToast: (m: string) => void }) {
  const svc = useService();
  const prefs = useCompanion();
  const kinds: CompanionKind[] = ['celebrate', 'comfort'];
  return (
    <Card title="角色陪伴">
      <ul className="list companion-settings">
        {kinds.map((k) => (
          <li key={k}>
            <label className="switch-row">
              <span>
                {COMPANION_LABEL[k]}
                <small className="muted">{k === 'celebrate' ? '存入撲滿、星星亮起、週結算有結餘時，角色會說一句並開心一下' : '超支或比預計多花時，角色會陪你想下一步'}</small>
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={prefs[k]}
                aria-label={COMPANION_LABEL[k]}
                onChange={async (e) => {
                  const on = e.target.checked;
                  await svc.setCompanion(k, on);
                  onToast(`${COMPANION_LABEL[k]}：${on ? '開啟' : '關閉'}`);
                }}
              />
            </label>
          </li>
        ))}
      </ul>
      <p className="hint">關閉只影響角色的話和動畫。存入金額、目標進度、超支金額、卡費缺口和存檔失敗都會照常顯示。</p>
    </Card>
  );
}
