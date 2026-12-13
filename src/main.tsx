import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './ui/App';
import { LedgerService } from './app/ledgerService';
import { DexieRepository } from './storage/dexieRepository';
import './ui/styles.css';

registerSW({ immediate: true });

const service = new LedgerService(new DexieRepository(), undefined, __APP_VERSION__);

service.init().then(
  () => {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App service={service} />
      </StrictMode>,
    );
  },
  (err) => {
    document.getElementById('root')!.textContent = `無法開啟本機資料庫：${String(err)}`;
  },
);
