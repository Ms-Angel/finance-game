import { useState } from 'react';
import {
  accountArchiveBlock,
  accountDeleteBlock,
  envelopeArchiveBlock,
  envelopeDeleteBlock,
  envelopeLabel,
  envelopeUsage,
  kindChangeBlock,
  KIND_WORD,
  shortId,
} from '../core/manage';
import type { Account, Envelope } from '../core/types';
import { ACCOUNT_ICON, Card, ErrorText, Money, Sheet, useAction, useBalances, useLedger, useService } from './common';
import { envIcon } from './icons';

const ACCOUNT_WORD: Record<Account['kind'], string> = { cash: '現金', bank: '銀行', credit_card: '信用卡' };

/** 識別碼與類型：同名項目用這一列分辨（也可以和本機資料核對）。 */
export function IdLine({ id, kind }: { id: string; kind: string }) {
  return (
    <p className="id-line" aria-label="識別碼與類型">
      <span>
        類型 <strong>{kind}</strong>
      </span>
      <span>
        識別碼 <code title={id}>{shortId(id)}</code>
      </span>
    </p>
  );
}

type Step = null | 'kind' | 'archive' | 'delete';

/** 用途／撲滿的管理：改名、改類型、封存、安全刪除。一律針對這一個 id。 */
export function ManageEnvelope({ envelopeId, onClose, onToast }: { envelopeId: string; onClose: () => void; onToast: (m: string) => void }) {
  const data = useLedger();
  const svc = useService();
  const { error, busy, run } = useAction();
  const env = data.envelopes.find((e) => e.id === envelopeId);
  const [name, setName] = useState(env?.name ?? '');
  const [step, setStep] = useState<Step>(null);
  if (!env) return null;
  const u = envelopeUsage(data, env.id);
  const target = env.kind === 'spending' ? 'piggy' : 'spending';
  const kindBlock = env.kind === 'goal' && data.goals.some((g) => g.envelopeId === env.id) ? null : kindChangeBlock(data, env.id, target);
  const isGoal = data.goals.some((g) => g.envelopeId === env.id);
  const archiveBlock = env.archivedAt ? null : envelopeArchiveBlock(data, env.id);
  const deleteBlock = envelopeDeleteBlock(data, env.id);
  const sameName = data.envelopes.filter((e) => e.id !== env.id && e.name === env.name && e.kind !== 'card_reserve');
  const done = (msg: string) => {
    onToast(msg);
    onClose();
  };

  return (
    <Sheet onClose={onClose} label="管理用途">
      <h2 className="sheet-title">
        {envIcon(env)} {envelopeLabel(env)}
        {env.archivedAt && <small className="tag">已封存</small>}
      </h2>
      <IdLine id={env.id} kind={isGoal ? '儲蓄目標' : KIND_WORD[env.kind]} />
      <p className="hint">
        目前金額 <Money value={u.balance} />・相關紀錄 {u.txLive} 筆{u.txAll > u.txLive ? `（另有 ${u.txAll - u.txLive} 筆已刪除）` : ''}
      </p>
      {sameName.length > 0 && (
        <p className="hint guide-hint" role="note">
          還有 {sameName.length} 個同名項目：{sameName.map((e) => `${envelopeLabel(e)}・識別碼 ${shortId(e.id)}`).join('；')}。這裡只會改識別碼 {shortId(env.id)} 這一項。
        </p>
      )}

      <label className="field-label" htmlFor="env-name">
        名稱
      </label>
      <div className="row">
        <input id="env-name" className="grow" value={name} onChange={(e) => setName(e.target.value)} />
        <button
          className="secondary"
          disabled={busy || name.trim() === env.name || !name.trim()}
          onClick={() => run(() => svc.renameEnvelope(env.id, name)).then((ok) => ok && done(`已改名為「${name.trim()}」`))}
        >
          改名
        </button>
      </div>

      {!isGoal && !env.archivedAt && (
        <div className="manage-block">
          <strong>類型：{KIND_WORD[env.kind]}</strong>
          {kindBlock ? (
            <p className="muted small">{kindBlock}</p>
          ) : step === 'kind' ? (
            <div className="confirm-box" role="group" aria-label="確認改類型">
              <table className="preview-table" aria-label="修改前後">
                <thead>
                  <tr>
                    <th />
                    <th>修改前</th>
                    <th>修改後</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th>類型</th>
                    <td>{KIND_WORD[env.kind]}</td>
                    <td>
                      <strong>{KIND_WORD[target]}</strong>
                    </td>
                  </tr>
                  <tr>
                    <th>餘額</th>
                    <td>${u.balance.toLocaleString()}</td>
                    <td>${u.balance.toLocaleString()}</td>
                  </tr>
                  <tr>
                    <th>相關紀錄</th>
                    <td>{u.txLive} 筆</td>
                    <td>{u.txLive} 筆</td>
                  </tr>
                </tbody>
              </table>
              <p className="small">
                只改「{env.name}」（識別碼 {shortId(env.id)}）這一項的類型，餘額和紀錄都不變。
                {target === 'spending' ? '改好後會出現在「用途與預算」和記一筆的用途裡，可以設定預算。' : '改好後會出現在「撲滿」，不再出現在記一筆的用途裡。'}
              </p>
              <div className="row">
                <button className="secondary grow" onClick={() => setStep(null)}>
                  取消
                </button>
                <button className="primary grow" disabled={busy} onClick={() => run(() => svc.setEnvelopeKind(env.id, target)).then((ok) => ok && done(`「${env.name}」已改成${KIND_WORD[target]}`))}>
                  確認改成{KIND_WORD[target]}
                </button>
              </div>
            </div>
          ) : (
            <button className="link small" onClick={() => setStep('kind')}>
              改成{KIND_WORD[target]}
            </button>
          )}
        </div>
      )}

      <div className="manage-block">
        <strong>封存</strong>
        {env.archivedAt ? (
          <button className="secondary block" disabled={busy} onClick={() => run(() => svc.unarchiveEnvelope(env.id)).then((ok) => ok && done(`已取消封存「${env.name}」`))}>
            取消封存
          </button>
        ) : archiveBlock ? (
          <p className="muted small">{archiveBlock}</p>
        ) : step === 'archive' ? (
          <div className="confirm-box" role="group" aria-label="確認封存">
            <p className="small">封存後不會出現在選單裡，歷史明細照常保留，之後可以在「已封存」取消封存。</p>
            <div className="row">
              <button className="secondary grow" onClick={() => setStep(null)}>
                取消
              </button>
              <button className="primary grow" disabled={busy} onClick={() => run(() => svc.archiveEnvelope(env.id)).then((ok) => ok && done(`已封存「${env.name}」`))}>
                確認封存
              </button>
            </div>
          </div>
        ) : (
          <button className="secondary block" onClick={() => setStep('archive')}>
            封存這一項
          </button>
        )}
      </div>

      <div className="manage-block">
        <strong>刪除</strong>
        {deleteBlock ? (
          <p className="muted small">{deleteBlock}</p>
        ) : step === 'delete' ? (
          <div className="confirm-box danger" role="group" aria-label="確認刪除">
            <p className="small">「{env.name}」沒有任何紀錄，刪除後無法復原。</p>
            <div className="row">
              <button className="secondary grow" onClick={() => setStep(null)}>
                取消
              </button>
              <button className="danger grow" disabled={busy} onClick={() => run(() => svc.deleteEnvelope(env.id)).then((ok) => ok && done(`已刪除「${env.name}」`))}>
                確認刪除
              </button>
            </div>
          </div>
        ) : (
          <button className="link small danger-link" onClick={() => setStep('delete')}>
            刪除（沒有任何紀錄才可以）
          </button>
        )}
      </div>
      <ErrorText error={error} />
    </Sheet>
  );
}

/** 已封存的用途或撲滿；點了可以取消封存。 */
export function ArchivedEnvelopes({ kinds, onToast }: { kinds: Envelope['kind'][]; onToast: (m: string) => void }) {
  const data = useLedger();
  const bal = useBalances();
  const [open, setOpen] = useState(false);
  const [manage, setManage] = useState<string | null>(null);
  const list = data.envelopes.filter((e) => e.archivedAt && kinds.includes(e.kind));
  if (list.length === 0) return null;
  return (
    <Card>
      <button className="link small" onClick={() => setOpen(!open)} aria-expanded={open}>
        已封存（{list.length}）{open ? '▲' : '▼'}
      </button>
      {open && (
        <ul className="list">
          {list.map((e) => (
            <li key={e.id} className="env-row">
              <span>
                {envIcon(e)} {envelopeLabel(e)}
              </span>
              <span className="env-right">
                <Money value={bal.envelope.get(e.id) ?? 0} />
                <button className="link small" onClick={() => setManage(e.id)}>
                  管理
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {manage && <ManageEnvelope envelopeId={manage} onClose={() => setManage(null)} onToast={onToast} />}
    </Card>
  );
}

/** 帳戶的封存與安全刪除（放在「修改帳戶」裡）。 */
export function AccountManage({ account, onDone }: { account: Account; onDone: (msg: string) => void }) {
  const data = useLedger();
  const svc = useService();
  const { error, busy, run } = useAction();
  const [step, setStep] = useState<Step>(null);
  const archiveBlock = account.archivedAt ? null : accountArchiveBlock(data, account.id);
  const deleteBlock = accountDeleteBlock(data, account.id);
  const paidBy = data.accounts.filter((c) => c.card?.payFromAccountId === account.id && !c.archivedAt);
  return (
    <>
      <IdLine id={account.id} kind={ACCOUNT_WORD[account.kind]} />
      <div className="manage-block">
        <strong>封存</strong>
        {account.archivedAt ? (
          <button className="secondary block" disabled={busy} onClick={() => run(() => svc.unarchiveAccount(account.id)).then((ok) => ok && onDone(`已取消封存「${account.name}」`))}>
            取消封存
          </button>
        ) : archiveBlock ? (
          <p className="muted small">{archiveBlock}</p>
        ) : step === 'archive' ? (
          <div className="confirm-box" role="group" aria-label="確認封存帳戶">
            <p className="small">
              封存後不會出現在記一筆和轉帳的帳戶裡，歷史明細照常保留，之後可以取消封存。
              {account.kind === 'credit_card' && '這張卡的「已留作卡費」也一起封存。'}
              {paidBy.length > 0 && `${paidBy.map((c) => c.name).join('、')}的預計繳款帳戶會改回未指定。`}
            </p>
            <div className="row">
              <button className="secondary grow" onClick={() => setStep(null)}>
                取消
              </button>
              <button className="primary grow" disabled={busy} onClick={() => run(() => svc.archiveAccount(account.id)).then((ok) => ok && onDone(`已封存「${account.name}」`))}>
                確認封存
              </button>
            </div>
          </div>
        ) : (
          <button className="secondary block" onClick={() => setStep('archive')}>
            封存這個帳戶
          </button>
        )}
      </div>
      <div className="manage-block">
        <strong>刪除</strong>
        {deleteBlock ? (
          <p className="muted small">{deleteBlock}</p>
        ) : step === 'delete' ? (
          <div className="confirm-box danger" role="group" aria-label="確認刪除帳戶">
            <p className="small">「{account.name}」沒有任何紀錄，刪除後無法復原。</p>
            <div className="row">
              <button className="secondary grow" onClick={() => setStep(null)}>
                取消
              </button>
              <button className="danger grow" disabled={busy} onClick={() => run(() => svc.deleteAccount(account.id)).then((ok) => ok && onDone(`已刪除「${account.name}」`))}>
                確認刪除
              </button>
            </div>
          </div>
        ) : (
          <button className="link small danger-link" onClick={() => setStep('delete')}>
            刪除（沒有任何紀錄才可以）
          </button>
        )}
      </div>
      <ErrorText error={error} />
    </>
  );
}

/** 已封存的帳戶清單。 */
export function ArchivedAccounts({ onEdit }: { onEdit: (id: string) => void }) {
  const data = useLedger();
  const [open, setOpen] = useState(false);
  const list = data.accounts.filter((a) => a.archivedAt);
  if (list.length === 0) return null;
  return (
    <Card>
      <button className="link small" onClick={() => setOpen(!open)} aria-expanded={open}>
        已封存的帳戶（{list.length}）{open ? '▲' : '▼'}
      </button>
      {open && (
        <ul className="list">
          {list.map((a) => (
            <li key={a.id}>
              <span>
                {ACCOUNT_ICON[a.kind]} {a.name}
              </span>
              <button className="link small" onClick={() => onEdit(a.id)}>
                管理
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
