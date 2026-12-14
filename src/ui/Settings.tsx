import { useEffect, useState } from 'react';
import { backupFileName, inspectBackup, type ImportCheck, type LedgerSummary } from '../core/backup';
import { formatMoney } from '../core/money';
import { requestPersistentStorage, type PersistStatus } from '../storage/dexieRepository';
import { Card, ErrorText, useAction, useLedger, useProfile, useService } from './common';
import { summarizeProfile } from '../game/profile';
import { currentStartDay, dailySummary } from '../core/week';
import { weekdayLabel } from '../core/dates';
import type { Navigate } from './App';
import { Wardrobe } from './Character';
import { Money, Sheet } from './common';
import { WeekStartSetting } from './Week';

const LAST_EXPORT_KEY = 'fg.lastExportAt';

export function Settings({ onNavigate, onToast }: { onNavigate: Navigate; onToast: (m: string) => void }) {
  const svc = useService();
  const [weekOpen, setWeekOpen] = useState(false);
  const [wardrobe, setWardrobe] = useState(false);
  const [persist, setPersist] = useState<PersistStatus | null>(null);
  const standalone = window.matchMedia('(display-mode: standalone)').matches;
  const data = useLedger();
  const profile = useProfile();

  useEffect(() => {
    requestPersistentStorage().then(setPersist, () => setPersist({ supported: false, persisted: false }));
  }, []);

  return (
    <>
      <h1 className="page-title">設定與備份</h1>

      <section className="card status-card">
        <span className="target-icon" aria-hidden>
          🛡️
        </span>
        <span>
          <strong>本機儲存：{standalone ? 'PWA 已安裝' : '瀏覽器'}（IndexedDB）</strong>
          <small className="muted">上次匯出備份：{lastExportText()}</small>
        </span>
      </section>

      <h2 className="section-label">個人化與週結算規則</h2>
      <ul className="settings-list card">
        <li>
          <button onClick={() => setWeekOpen(true)}>
            <span>週結算起始日</span>
            <span className="setting-value">
              每{weekdayLabel(currentStartDay(data.weekConfigs, svc.today()).pending?.startDay ?? currentStartDay(data.weekConfigs, svc.today()).now)} ›
            </span>
          </button>
        </li>
        <li>
          <button onClick={() => onNavigate('finance', 'budget')}>
            <span>日常預算合計</span>
            <span className="setting-value">
              <Money value={dailySummary(data, svc.currentPeriod()).budget} /> ›
            </span>
          </button>
        </li>
        <li>
          <button onClick={() => onNavigate('finance', 'accounts')}>
            <span>信用卡週期設定</span>
            <span className="setting-value">
              {(() => {
                const cards = data.accounts.filter((a) => !a.archivedAt && a.kind === 'credit_card');
                const set = cards.filter((a) => a.card?.statementDay).length;
                return cards.length ? `已設 ${set}/${cards.length} 張` : '尚無信用卡';
              })()}{' '}
              ›
            </span>
          </button>
        </li>
        <li>
          <button onClick={() => setWardrobe(true)}>
            <span>角色暱稱與外觀</span>
            <span className="setting-value">{profile?.nickname || '未取暱稱'}（修改）›</span>
          </button>
        </li>
        <li>
          <button onClick={() => onToast('新手導覽在 Week 03 加入')}>
            <span>重看「30 秒記帳新手導覽」</span>
            <span className="setting-value muted">Week 03 ›</span>
          </button>
        </li>
      </ul>
      {weekOpen && (
        <Sheet onClose={() => setWeekOpen(false)} label="週結算起始日">
          <WeekStartSetting />
        </Sheet>
      )}
      {wardrobe && <Wardrobe onClose={() => setWardrobe(false)} onToast={onToast} />}

      <Card title="資料安全狀態">
        <dl className="kv">
          <dt>安裝狀態</dt>
          <dd>{standalone ? '已安裝（獨立視窗）' : '瀏覽器中開啟，可從選單「安裝應用程式」'}</dd>
          <dt>持久儲存</dt>
          <dd>
            {!persist
              ? '檢查中…'
              : !persist.supported
                ? '此瀏覽器不支援'
                : persist.persisted
                  ? '已啟用（瀏覽器不會自動清除）'
                  : '未獲准，請安裝 App 後再開一次，並定期匯出備份'}
          </dd>
          {persist?.usageBytes !== undefined && (
            <>
              <dt>已用空間</dt>
              <dd>{(persist.usageBytes / 1024).toFixed(0)} KB</dd>
            </>
          )}
          <dt>帳本 ID</dt>
          <dd className="mono">{data.meta.id.slice(0, 8)}</dd>
          <dt>App 版本</dt>
          <dd>v{__APP_VERSION__}（資料格式 v{data.meta.schemaVersion}）</dd>
          <dt>角色</dt>
          <dd>{profile ? `${profile.nickname || '（未取暱稱）'}・收藏 ${profile.owned.length} 件` : '尚未建立'}</dd>
        </dl>
      </Card>

      <ExportCard />
      <ImportCard />
    </>
  );
}

function ExportCard() {
  const svc = useService();
  const { error, busy, run } = useAction();
  const [last, setLast] = useState(() => localStorage.getItem(LAST_EXPORT_KEY));

  return (
    <Card title="匯出完整備份">
      <p className="muted small">上次匯出：{last ? new Date(last).toLocaleString('zh-TW') : '尚未匯出'}</p>
      <p className="muted small">備份檔含所有真實帳務，請存在自己的雲端硬碟或電腦，不要上傳到公開位置。</p>
      <ErrorText error={error} />
      <button
        className="primary block"
        disabled={busy}
        onClick={() =>
          run(async () => {
            const backup = await svc.exportBackup();
            const name = backupFileName(new Date());
            const file = new File([JSON.stringify(backup, null, 2)], name, { type: 'application/json' });
            if (navigator.canShare?.({ files: [file] })) {
              try {
                await navigator.share({ files: [file], title: name });
              } catch (e) {
                if ((e as Error).name === 'AbortError') return;
                downloadFile(file);
              }
            } else {
              downloadFile(file);
            }
            localStorage.setItem(LAST_EXPORT_KEY, backup.exportedAt);
            setLast(backup.exportedAt);
          })
        }
      >
        📤 匯出備份（.json）
      </button>
    </Card>
  );
}

function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ImportCard() {
  const svc = useService();
  const data = useLedger();
  const profile = useProfile();
  const { error, busy, run, setError } = useAction();
  const [check, setCheck] = useState<ImportCheck | null>(null);
  const [fileName, setFileName] = useState('');
  const [done, setDone] = useState(false);

  async function onFile(f: File | undefined) {
    setDone(false);
    setCheck(null);
    setError(null);
    if (!f) return;
    setFileName(f.name);
    setCheck(await inspectBackup(await f.text(), data, profile));
  }

  return (
    <Card title="從備份還原">
      <label className="file-btn">
        📥 選擇備份檔
        <input type="file" accept="application/json,.json" onChange={(e) => onFile(e.target.files?.[0])} hidden />
      </label>
      {done && <p className="ok">還原完成，餘額已依備份重新計算。</p>}

      {check && !check.ok && (
        <div className="error-box">
          <strong>無法匯入「{fileName}」</strong>
          <ul>
            {check.errors.slice(0, 5).map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      {check?.ok && (
        <div className="preview">
          <p className="ok">✓ 檔案格式驗證通過（資料格式 v{check.backup.schemaVersion}）</p>
          <p className="small">
            檔名：{fileName}
            <br />
            備份時間：{new Date(check.backup.exportedAt).toLocaleString('zh-TW')}
          </p>
          <PreviewTable incoming={check.incoming} current={check.current} />
          <p className="small">
            角色：
            {check.incomingProfile
              ? `備份為「${check.incomingProfile.nickname || '未取暱稱'}」（${check.incomingProfile.hair}・${check.incomingProfile.skin}，收藏 ${check.incomingProfile.owned} 件），會一起還原`
              : profile
                ? `備份沒有角色資料，保留目前的「${summarizeProfile(profile).nickname || '未取暱稱'}」`
                : '備份沒有角色資料，還原後請建立角色'}
          </p>
          {check.warnings.map((w) => (
            <p key={w} className="warning">⚠ {w}</p>
          ))}
          <p className="warning">確認還原後，將以備份檔<strong>取代</strong>目前本機的所有帳務資料。</p>
          <ErrorText error={error} />
          <div className="row">
            <button className="secondary" onClick={() => setCheck(null)}>
              取消
            </button>
            <button
              className="danger-btn"
              disabled={busy}
              onClick={async () => {
                if (check.ok && (await run(() => svc.restore(check.backup)))) {
                  setCheck(null);
                  setDone(true);
                }
              }}
            >
              確認還原並覆蓋本機
            </button>
          </div>
        </div>
      )}
    </Card>
  );
}

function PreviewTable({ incoming, current }: { incoming: LedgerSummary; current: LedgerSummary }) {
  const rows: [string, string, string][] = [
    ['帳戶', `${incoming.accounts} 個`, `${current.accounts} 個`],
    ['分帳', `${incoming.envelopes} 個`, `${current.envelopes} 個`],
    ['記帳紀錄', `${incoming.transactions} 筆`, `${current.transactions} 筆`],
    ['儲蓄撲滿', `${incoming.savings} 個`, `${current.savings} 個`],
    ['週結算', `${incoming.settlements} 週`, `${current.settlements} 週`],
    ['現金與銀行', formatMoney(incoming.cashTotal), formatMoney(current.cashTotal)],
    ['未分配', formatMoney(incoming.unassigned), formatMoney(current.unassigned)],
    ['信用卡欠款', formatMoney(incoming.cardDebt), formatMoney(current.cardDebt)],
    [
      '最新一筆',
      incoming.latestTx ? `${incoming.latestTx.date.slice(5)} ${incoming.latestTx.memo ?? ''}` : '—',
      current.latestTx ? `${current.latestTx.date.slice(5)} ${current.latestTx.memo ?? ''}` : '—',
    ],
  ];
  return (
    <table className="preview-table">
      <thead>
        <tr>
          <th>項目</th>
          <th>備份檔</th>
          <th>目前本機</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([k, a, b]) => (
          <tr key={k}>
            <td>{k}</td>
            <td className="num">{a}</td>
            <td className="num">{b}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function lastExportText() {
  const last = localStorage.getItem(LAST_EXPORT_KEY);
  return last ? new Date(last).toLocaleString('zh-TW') : '尚未匯出';
}
