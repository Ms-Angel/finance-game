import { useEffect, useState } from 'react';
import { APPEARANCE, DEFAULT_APPEARANCE, PART_LABEL } from '../game/catalog';
import { greeting, NICKNAME_MAX, nicknameLength, partKey } from '../game/profile';
import type { Appearance, AppearancePart } from '../game/types';
import { Avatar } from './Avatar';
import { preloadAll } from '../game/characterArt';
import { Chip, ErrorText, Sheet, useAction, useProfile, useService } from './common';

const FACE_PARTS: AppearancePart[] = ['eyes', 'nose', 'mouth'];

/** 外觀選擇：五官顯示臉部放大圖，旁邊保留全身預覽。 */
function AppearancePicker({
  parts,
  value,
  onChange,
}: {
  parts: AppearancePart[];
  value: Appearance;
  onChange: (a: Appearance) => void;
}) {
  const [part, setPart] = useState<AppearancePart>(parts[0]);
  useEffect(preloadAll, []);
  const current = parts.includes(part) ? part : parts[0];
  const isFace = FACE_PARTS.includes(current);
  const key = partKey(current);

  return (
    <div className="picker">
      <div className={`preview-pair ${isFace ? 'face-mode' : ''}`}>
        {isFace && <Avatar appearance={value} view="face" className="avatar-face" title="臉部放大預覽" />}
        <Avatar appearance={value} className="avatar-full" title="全身預覽" />
      </div>
      {parts.length > 1 && (
        <div className="seg" role="tablist">
          {parts.map((p) => (
            <button key={p} role="tab" aria-selected={p === current} className={p === current ? 'active' : ''} onClick={() => setPart(p)}>
              {PART_LABEL[p]}
            </button>
          ))}
        </div>
      )}
      <div className="chips option-chips" aria-label={PART_LABEL[current]}>
        {APPEARANCE[current].map((o) => (
          <Chip key={o.id} active={value[key] === o.id} onClick={() => onChange({ ...value, [key]: o.id })}>
            {o.color && <span className="swatch" style={{ background: o.color }} aria-hidden />}
            {o.label}
          </Chip>
        ))}
      </div>
    </div>
  );
}

function NicknameInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const len = nicknameLength(value);
  return (
    <div className="field">
      <label htmlFor="nickname">暱稱（可留白）</label>
      <input id="nickname" value={value} maxLength={40} placeholder="例如：Wind" onChange={(e) => onChange(e.target.value)} />
      <small className={len > NICKNAME_MAX ? 'error' : 'muted'}>
        {len}/{NICKNAME_MAX} 字｜小屋會顯示「{greeting(value)}」
      </small>
    </div>
  );
}

const STEPS = ['hair', 'skin', 'face', 'name'] as const;
const STEP_TITLE: Record<(typeof STEPS)[number], string> = {
  hair: '挑一個髮型',
  skin: '選擇膚色',
  face: '調整五官',
  name: '取個暱稱',
};

/** 初次建立角色：挑髮型 → 選膚色 → 調整五官 → 取暱稱（可略過）→ 進入小屋。 */
export function CharacterCreator({ upgraded }: { upgraded: boolean }) {
  const svc = useService();
  const { error, busy, run } = useAction();
  const [step, setStep] = useState(0);
  const [look, setLook] = useState<Appearance>({ ...DEFAULT_APPEARANCE });
  const [nickname, setNickname] = useState('');
  const s = STEPS[step];

  const finish = (nick: string, a = look) => run(() => svc.completeOnboarding({ appearance: a, nickname: nick }));

  return (
    <div className="creator">
      <header className="creator-head">
        <small className="muted">
          {step + 1} / {STEPS.length}
        </small>
        <h1>{STEP_TITLE[s]}</h1>
        {step === 0 && (
          <p className="muted small">
            {upgraded ? '新版本加入了小屋角色。你的帳戶和紀錄都在，先打造你的角色吧！' : '先打造你的角色，再一起顧好荷包。'}
          </p>
        )}
      </header>

      {s === 'hair' && <AppearancePicker parts={['hair']} value={look} onChange={setLook} />}
      {s === 'skin' && <AppearancePicker parts={['skin']} value={look} onChange={setLook} />}
      {s === 'face' && <AppearancePicker parts={FACE_PARTS} value={look} onChange={setLook} />}
      {s === 'name' && (
        <>
          <div className="preview-pair">
            <Avatar appearance={look} className="avatar-full" />
          </div>
          <NicknameInput value={nickname} onChange={setNickname} />
          <p className="muted small">之後可以從「衣櫃 → 外觀」修改外觀和暱稱。</p>
        </>
      )}

      <ErrorText error={error} />
      <div className="row creator-nav">
        {step > 0 ? (
          <button className="secondary" onClick={() => setStep(step - 1)}>
            上一步
          </button>
        ) : (
          <button className="secondary" disabled={busy} onClick={() => finish('', { ...DEFAULT_APPEARANCE })}>
            用預設造型
          </button>
        )}
        {s !== 'name' ? (
          <button className="primary" onClick={() => setStep(step + 1)}>
            下一步
          </button>
        ) : (
          <button className="primary" disabled={busy} onClick={() => finish(nickname)}>
            {nickname.trim() ? '進入小屋' : '略過，進入小屋'}
          </button>
        )}
      </div>
    </div>
  );
}

/** 衣櫃：可預覽，按「套用」才改變；「取消」回到原本的樣子。 */
export function Wardrobe({ onClose, onToast }: { onClose: () => void; onToast: (m: string) => void }) {
  const svc = useService();
  const profile = useProfile();
  const { error, busy, run } = useAction();
  const original = profile?.appearance ?? { ...DEFAULT_APPEARANCE };
  const [look, setLook] = useState<Appearance>({ ...original });
  const [nickname, setNickname] = useState(profile?.nickname ?? '');
  const [tab, setTab] = useState<'look' | 'outfit' | 'accessory'>('look');
  const dirty = JSON.stringify(look) !== JSON.stringify(original) || nickname.trim() !== (profile?.nickname ?? '');

  const cancel = () => {
    if (dirty && !window.confirm('要放棄這次的變更嗎？')) return;
    onClose();
  };

  return (
    <Sheet onClose={cancel} label="衣櫃">
      <h2 className="sheet-title">衣櫃</h2>
      <div className="seg" role="tablist">
        <button role="tab" aria-selected={tab === 'look'} className={tab === 'look' ? 'active' : ''} onClick={() => setTab('look')}>
          外觀
        </button>
        <button role="tab" aria-selected={tab === 'outfit'} className={tab === 'outfit' ? 'active' : ''} onClick={() => setTab('outfit')}>
          服裝
        </button>
        <button role="tab" aria-selected={tab === 'accessory'} className={tab === 'accessory' ? 'active' : ''} onClick={() => setTab('accessory')}>
          配件
        </button>
      </div>
      {tab === 'look' ? (
        <>
          <AppearancePicker parts={['hair', 'skin', 'eyes', 'nose', 'mouth']} value={look} onChange={setLook} />
          <NicknameInput value={nickname} onChange={setNickname} />
        </>
      ) : (
        <p className="muted placeholder-note">商城開放後，買到的{tab === 'outfit' ? '服裝' : '配件'}會出現在這裡，可以先試穿再套用。</p>
      )}
      <ErrorText error={error} />
      <div className="row">
        <button className="secondary" onClick={cancel}>
          取消
        </button>
        <button
          className="primary"
          disabled={busy || !dirty}
          onClick={async () => {
            if (await run(() => svc.updateAppearance({ appearance: look, nickname }))) {
              onToast('已套用新造型');
              onClose();
            }
          }}
        >
          套用
        </button>
      </div>
    </Sheet>
  );
}
