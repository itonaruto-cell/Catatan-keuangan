import { useEffect, useState } from 'react';
import { CatatSheet } from './components/CatatSheet';
import { Icon } from './components/Icon';
import { toast, Toaster } from './components/ui';
import { autoRestored } from './lib/cloud';
import { db, type Transaction, type TxType } from './lib/db';
import { backupToDrive, driveConfigured } from './lib/gdrive';
import { useOnline } from './lib/offline';
import { getSettings, updateSettings, useApplyTheme } from './lib/settings';
import { Aset } from './pages/Aset';
import { Beranda } from './pages/Beranda';
import { DataPage } from './pages/DataPage';
import { Dompet } from './pages/Dompet';
import { Laporan } from './pages/Laporan';
import { Pengaturan } from './pages/Pengaturan';

type Page = 'beranda' | 'dompet' | 'aset' | 'laporan' | 'pengaturan' | 'data';
type Sheet = { edit?: Transaction; type?: TxType } | null;

const NAV: { page: Page; label: string; icon: string }[] = [
  { page: 'beranda', label: 'Beranda', icon: 'home' },
  { page: 'dompet', label: 'Dompet', icon: 'wallet' },
  { page: 'aset', label: 'Aset', icon: 'trend' },
  { page: 'laporan', label: 'Laporan', icon: 'chart' },
];

function pageFromHash(): Page {
  const h = location.hash.slice(1) as Page;
  return ['beranda', 'dompet', 'aset', 'laporan', 'pengaturan', 'data'].includes(h) ? h : 'beranda';
}

export function App() {
  useApplyTheme();
  const [page, setPage] = useState<Page>(pageFromHash);
  const [sheet, setSheet] = useState<Sheet>(null);
  // If the stored data cannot be opened, say so instead of showing an empty app.
  const [dbError, setDbError] = useState('');
  useEffect(() => { db.open().catch((e: Error) => setDbError(`${e.name}: ${e.message}`)); }, []);
  useEffect(() => { autoRestored.then((n) => { if (n) toast('Data di HP ini sempat terhapus, sudah dikembalikan dari cadangan online'); }); }, []);

  useEffect(() => {
    // History is kept flat: Beranda underneath, at most one other page on top, so the
    // phone's back button goes from any page to Beranda and from Beranda out of the app.
    if (pageFromHash() !== 'beranda') {
      const h = location.hash;
      history.replaceState(null, '', location.pathname);
      history.pushState(null, '', h);
    }
    const on = () => setPage(pageFromHash());
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [page]);

  // Daily automatic backup, silently, once the user has connected Google Drive.
  // Offline it waits and runs as soon as the phone is back online.
  const online = useOnline();
  useEffect(() => {
    const s = getSettings();
    if (!online || !driveConfigured() || !s.autoBackup || !s.lastBackupAt) return;
    if (Date.now() - new Date(s.lastBackupAt).getTime() < 24 * 3600 * 1000) return;
    backupToDrive(false).then((at) => updateSettings({ lastBackupAt: at.toISOString() })).catch(() => {});
  }, [online]);

  const go = (p: Page) => {
    if (p === page) return;
    if (p === 'beranda') { history.back(); return; }
    if (page === 'beranda') history.pushState(null, '', `#${p}`);
    else history.replaceState(null, '', `#${p}`);
    setPage(p);
  };

  return (
    <div className="app">
      {!online && <div className="offline-pill" role="status">Offline · data tetap tersimpan di HP</div>}
      {dbError && <div className="notice err" role="alert" style={{ margin: 12 }}>Data di HP ini gagal dibuka, jadi tampilannya kosong. Datanya belum tentu hilang, jangan hapus data browser. Kirim tulisan ini ke Claude: {dbError}</div>}
      <main>
        {page === 'beranda' && <Beranda onEdit={(t) => setSheet({ edit: t })} go={go} />}
        {page === 'dompet' && <Dompet />}
        {page === 'aset' && <Aset />}
        {page === 'laporan' && <Laporan onEdit={(t) => setSheet({ edit: t })} />}
        {page === 'pengaturan' && <Pengaturan onData={() => go('data')} />}
        {page === 'data' && <DataPage onBack={() => go('pengaturan')} onDone={() => go('beranda')} />}
      </main>

      <nav className="nav" aria-label="Menu utama">
        {NAV.slice(0, 2).map((n) => (
          <button key={n.page} aria-current={page === n.page ? 'page' : undefined} onClick={() => go(n.page)}><Icon name={n.icon} />{n.label}</button>
        ))}
        <div className="fab-wrap">
          <button className="fab" onClick={() => setSheet({})} aria-label="Catat transaksi"><Icon name="plus" size={26} stroke={2.2} /></button>
          <span aria-hidden="true">Catat</span>
        </div>
        {NAV.slice(2).map((n) => (
          <button key={n.page} aria-current={page === n.page ? 'page' : undefined} onClick={() => go(n.page)}><Icon name={n.icon} />{n.label}</button>
        ))}
      </nav>

      {sheet && <CatatSheet edit={sheet.edit} initialType={sheet.type} onClose={() => setSheet(null)} />}
      <Toaster />
    </div>
  );
}
