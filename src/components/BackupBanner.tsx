// Backup status on the home screen, so backing up never depends on finding a menu:
// - backup on: one quiet line with the time of the last copy
// - this phone is empty: "bring my data back" with the recovery code (filled in by the password manager when saved)
// - data only on this phone: switch online backup on right here

import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { cloudAvailable, connect, fetchBackup, savedCode, useCloud, weakCode } from '../lib/cloud';
import { db } from '../lib/db';
import { longDate, todayISO } from '../lib/format';
import { useOnline } from '../lib/offline';
import { Icon } from './Icon';
import { toast } from './ui';

function when(iso: string): string {
  const d = new Date(iso);
  const time = d.toTimeString().slice(0, 5).replace(':', '.');
  return todayISO(d) === todayISO() ? `hari ini ${time}` : `${longDate(todayISO(d))}, ${time}`;
}

export function BackupBanner({ go }: { go: (p: 'data') => void }) {
  const c = useCloud();
  const online = useOnline();
  const [ok, setOk] = useState<boolean | null>(null);
  const local = useLiveQuery(async () => (await db.transactions.count()) + (await db.wallets.count()) + (await db.investments.count()) + (await db.receivables.count()), []);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { if (online) cloudAvailable().then((s) => setOk(s === 'ok')); }, [online]);
  // Fill in the code saved in the phone's password manager, when the browser allows it without asking.
  useEffect(() => { if (!c.code) savedCode('silent').then((v) => { if (v) setCode(v); }); }, [c.code]);

  if (c.code) {
    return (
      <button className="row small" onClick={() => go('data')} style={{ border: 'none', background: 'transparent', padding: '2px 4px', textAlign: 'left', gap: 6 }}>
        {c.error
          ? <><span style={{ color: 'var(--exp)' }}><Icon name="cloud" size={16} /></span><span style={{ flex: 1 }}>{c.error}</span></>
          : <><span style={{ color: 'var(--inc)' }}><Icon name="check" size={16} /></span><span className="muted" style={{ flex: 1 }}>Tercadang otomatis{c.lastAt ? ` · ${when(c.lastAt)}` : ''}{c.busy ? ' · menyalin…' : ''}</span></>}
      </button>
    );
  }
  if (!ok || local === undefined) return null;

  const empty = local === 0;
  const run = (fn: () => Promise<void>) => async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await fn(); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };

  const restore = run(async () => {
    const data = await fetchBackup(code);
    if (!data) throw new Error('Tidak ada cadangan dengan kode itu. Cek lagi ejaannya.');
    await connect(code, 'restore');
    toast(`Data kembali: ${data.transactions.length} transaksi`);
  });
  const activate = run(async () => {
    if (code.trim().length < 8) throw new Error('Kode minimal 8 huruf atau angka.');
    if (weakCode(code)) throw new Error('Kode itu terlalu mudah ditebak. Pakai gabungan kata dan angka, misalnya mangga-bca-1987.');
    const existing = await fetchBackup(code);
    if (existing) {
      if (!confirm(`Kode ini sudah punya cadangan (${existing.transactions.length} transaksi). Gabungkan cadangan itu dengan data di HP ini?`)) return;
      await connect(code, 'restore');
      toast('Data digabung dan cadangan aktif');
      return;
    }
    await connect(code, 'upload');
    toast('Cadangan online aktif');
  });

  return (
    // A real form with a username and password field, so Chrome offers to save the code
    // in Google Password Manager, which keeps it even when the phone clears the app.
    <form className="card pad" onSubmit={empty ? restore : activate} style={{ display: 'flex', flexDirection: 'column', gap: 10, borderColor: empty ? 'var(--acc)' : 'var(--exp)' }}>
      <div className="row" style={{ gap: 8 }}>
        <span style={{ color: empty ? 'var(--acc-text)' : 'var(--exp)' }}><Icon name="cloud" /></span>
        <strong style={{ flex: 1 }}>{empty ? 'Kembalikan data dari cadangan' : 'Data hanya ada di HP ini'}</strong>
      </div>
      <span className="small">
        {empty
          ? 'Masukkan kode pemulihan Anda. Semua catatan akan kembali seperti semula.'
          : 'Kalau HP menghapus data aplikasi, catatan Anda hilang. Buat kode pemulihan sekali saja (contoh: mangga-bca-1987), setelah itu semua tersalin otomatis.'}
      </span>
      <input type="text" name="username" autoComplete="username" value="Catatan Keuangan" readOnly hidden />
      <label htmlFor="banner-code" className="sr-only">Kode pemulihan</label>
      <input id="banner-code" name="password" type="password" className="card" style={{ height: 48, padding: '0 14px', borderRadius: 24 }}
        autoComplete={empty ? 'current-password' : 'new-password'} autoCapitalize="none" placeholder="Kode pemulihan" value={code} onChange={(e) => setCode(e.target.value)} />
      {error && <div className="notice err" role="alert">{error}</div>}
      <button className="btn primary" type="submit" disabled={busy || code.trim().length < 8}>
        {busy ? 'Memproses…' : empty ? 'Kembalikan data' : 'Aktifkan cadangan otomatis'}
      </button>
      {empty && (
        <button type="button" className="btn small" style={{ alignSelf: 'center', border: 'none', background: 'transparent' }} onClick={() => savedCode('optional').then((v) => v ? setCode(v) : setError('Tidak ada kode tersimpan di HP ini. Ketik kodenya.'))}>
          Pakai kode yang tersimpan di HP
        </button>
      )}
      <span className="small muted">Simpan kodenya saat HP menawarkan "Simpan sandi", supaya tidak perlu diingat.</span>
    </form>
  );
}
