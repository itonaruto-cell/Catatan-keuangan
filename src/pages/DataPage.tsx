import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { ModalHeader, toast } from '../components/ui';
import { applyImport } from '../lib/applyImport';
import { exportAll, restoreAll, type BackupData } from '../lib/db';
import { changeCode, cloudAvailable, connect, disconnect, fetchBackup, restoreFromCloud, uploadNow, useCloud, weakCode, wipeLog } from '../lib/cloud';
import { backupToDrive, driveConfigured, restoreFromDrive } from '../lib/gdrive';
import { FIELD_LABELS, findHeaderRow, guessMapping, mapRows, readSheet, type Cell, type Field, type Mapping } from '../lib/importer';
import { longDate, rp, todayISO } from '../lib/format';
import { updateSettings, useSettings } from '../lib/settings';

export function DataPage({ onBack, onDone }: { onBack: () => void; onDone: () => void }) {
  return (
    <div className="page">
      <ModalHeader title="Impor & Cadangan" onClose={onBack} />
      <CloudSection onDone={onDone} />
      <BackupSection />
      <ImportSection onDone={onDone} />
    </div>
  );
}

function ImportSection({ onDone }: { onDone: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<Cell[][] | null>(null);
  const [header, setHeader] = useState(0);
  const [mapping, setMapping] = useState<Mapping>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showMapping, setShowMapping] = useState(false);
  const [done, setDone] = useState<{ added: number; duplicates: number } | null>(null);

  async function onFile(f: File | undefined) {
    if (!f) return;
    setError(''); setDone(null); setShowMapping(false);
    try {
      const r = await readSheet(f);
      if (!r.length) throw new Error();
      const h = findHeaderRow(r);
      const m = guessMapping(r[h]);
      setRows(r); setHeader(h); setMapping(m); setFileName(f.name);
      setShowMapping(!mapRows(r.slice(h + 1), m).rows.length);
    } catch {
      setError('File tidak bisa dibaca. Pakai file Excel (.xlsx/.xls) atau CSV.');
      setRows(null);
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  const body = rows ? rows.slice(header + 1) : [];
  const result = rows ? mapRows(body, mapping) : null;
  const cols = rows ? Math.max(...rows.slice(header, header + 20).map((r) => r.length)) : 0;
  const colName = (i: number) => (rows && rows[header][i] != null && String(rows[header][i]).trim()) || `Kolom ${i + 1}`;
  const fields: Field[] = ['date', 'amount', 'type', 'income', 'expense', 'category', 'note'];

  async function doImport() {
    if (!result) return;
    setBusy(true);
    try {
      const r = await applyImport(result.rows);
      setDone({ added: r.added, duplicates: r.duplicates });
      setRows(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="section-label">Pindahkan catatan lama</div>
      {done && (
        <div className="card pad" role="status" style={{ display: 'flex', flexDirection: 'column', gap: 8, textAlign: 'center', alignItems: 'center' }}>
          <span className="round-btn" style={{ background: 'var(--inc-soft)', color: 'var(--inc)' }}><Icon name="check" /></span>
          <strong style={{ fontSize: 18 }}>{done.added} transaksi masuk ke riwayat</strong>
          {done.duplicates > 0 && <span className="small muted">{done.duplicates} transaksi sudah ada sebelumnya, jadi tidak dimasukkan lagi.</span>}
          <button className="btn primary block" onClick={onDone}>Lihat di Beranda</button>
        </div>
      )}
      {!rows && (
        <div className="card pad" style={{ border: '2px dashed var(--acc)', background: 'var(--acc-soft)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, textAlign: 'center' }}>
          <span className="round-btn" style={{ background: 'var(--acc)', color: '#fff' }}><Icon name="upload" /></span>
          <strong>Unggah file dari aplikasi lama</strong>
          <span className="small muted">Excel (.xlsx/.xls) atau CSV hasil ekspor</span>
          <button className="btn primary" onClick={() => fileRef.current?.click()}>Pilih file</button>
        </div>
      )}
      {/* No accept filter: some Android apps hand over Excel files with a generic type, which a filter would grey out. */}
      <input ref={fileRef} type="file" hidden onChange={(e) => onFile(e.target.files?.[0])} />
      {error && <div className="notice err" role="alert">{error}</div>}

      {rows && result && (
        <div className="card pad" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="row"><Icon name="file" /><strong style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{fileName}</strong>
            <button className="btn small" onClick={() => setRows(null)}>Batal</button></div>
          <div className="bold" style={{ fontSize: 17 }}>{result.rows.length} transaksi siap dimasukkan</div>
          <button className="btn primary block" disabled={!result.rows.length || busy} onClick={doImport}>{busy ? 'Memasukkan…' : `Masukkan ${result.rows.length} transaksi`}</button>
          {!result.rows.length && <div className="notice warn">Belum ada transaksi yang terbaca. Ketuk “Ubah pencocokan kolom” dan pilih kolom tanggal serta jumlahnya.</div>}
          {result.skipped > 0 && <div className="small muted">{result.skipped} baris dilewati karena tidak ada tanggal atau jumlahnya.</div>}
          {result.rows.length > 0 && (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Tanggal</th><th>Kategori</th><th>Jumlah</th><th>Keterangan</th></tr></thead>
                <tbody>
                  {result.rows.slice(0, 5).map((r, i) => (
                    <tr key={i}><td>{r.date}</td><td>{r.category}</td><td className={r.type === 'in' ? 'inc' : 'exp'}>{r.type === 'in' ? '+' : '−'}{rp(r.amount)}</td><td>{r.note}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <button className="btn small" style={{ alignSelf: 'flex-start' }} onClick={() => setShowMapping(!showMapping)} aria-expanded={showMapping}>{showMapping ? 'Tutup pencocokan kolom' : 'Ubah pencocokan kolom'}</button>
          {showMapping && (
            <>
              <div className="small muted">Cocokkan kolom file dengan isian aplikasi. Saya sudah menebak, ubah kalau salah.</div>
              <div className="card fields">
                {fields.map((f) => (
                  <div className="field" key={f}>
                    <label htmlFor={`map-${f}`} style={{ width: 150 }}>{FIELD_LABELS[f]}</label>
                    <select id={`map-${f}`} value={mapping[f] ?? ''} onChange={(e) => setMapping({ ...mapping, [f]: e.target.value === '' ? undefined : Number(e.target.value) })}>
                      <option value="">Tidak ada</option>
                      {Array.from({ length: cols }, (_, i) => <option key={i} value={i}>{colName(i)}</option>)}
                    </select>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function BackupSection() {
  const s = useSettings();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const jsonRef = useRef<HTMLInputElement>(null);

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label); setError('');
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  }

  const backupNow = () => run('backup', async () => {
    const at = await backupToDrive(true);
    updateSettings({ lastBackupAt: at.toISOString() });
    toast('Tercadang di Google Drive');
  });
  const restoreDrive = () => run('restore', async () => {
    if (!confirm('Data di HP ini akan diganti dengan cadangan dari Google Drive. Lanjutkan?')) return;
    const d = await restoreFromDrive();
    toast(`Dipulihkan: ${d.transactions.length} transaksi`);
  });
  const downloadJson = async () => {
    const data = await exportAll();
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `catatan-keuangan-${todayISO()}.json` });
    a.click();
    URL.revokeObjectURL(url);
  };
  const restoreJson = (f: File | undefined) => f && run('json', async () => {
    const data = JSON.parse(await f.text()) as BackupData;
    if (!confirm(`Ganti semua data di HP ini dengan isi file (${data.transactions?.length ?? 0} transaksi)?`)) return;
    await restoreAll(data);
    toast('Data dipulihkan dari file');
  });

  const last = s.lastBackupAt ? new Date(s.lastBackupAt) : null;

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {driveConfigured() ? (
        <>
          <div className="section-label">Cadangan Google Drive</div>
          <div className="card fields">
            <div className="field">
              <label htmlFor="auto-backup" style={{ flex: 1, width: 'auto', color: 'var(--text)' }}>Cadangkan otomatis tiap hari</label>
              <input id="auto-backup" type="checkbox" checked={s.autoBackup} onChange={(e) => updateSettings({ autoBackup: e.target.checked })} style={{ flex: 'none', width: 22, height: 22, accentColor: 'var(--acc)' }} />
            </div>
            <div className="field"><span className="muted" style={{ flex: 1, fontSize: 14 }}>Terakhir dicadangkan</span><span className="bold" style={{ fontSize: 14 }}>{last ? `${longDate(todayISO(last))}, ${last.toTimeString().slice(0, 5).replace(':', '.')}` : 'Belum pernah'}</span></div>
          </div>
          <div className="grid2">
            <button className="btn primary" disabled={!!busy} onClick={backupNow}>{busy === 'backup' ? 'Mencadangkan…' : 'Cadangkan sekarang'}</button>
            <button className="btn" disabled={!!busy} onClick={restoreDrive}>{busy === 'restore' ? 'Memulihkan…' : 'Pulihkan dari Drive'}</button>
          </div>
          <p className="small muted" style={{ margin: 0 }}>File “Catatan Keuangan - cadangan.json” disimpan di Google Drive Anda. Aplikasi hanya bisa melihat file yang dibuatnya sendiri.</p>
        </>
      ) : null}
      {error && <div className="notice err" role="alert">{error}</div>}

      <div className="section-label" style={{ marginTop: 6 }}>Salinan ke file (tambahan)</div>
      <div className="grid2">
        <button className="btn" onClick={downloadJson}><Icon name="download" size={18} />Unduh file</button>
        <button className="btn" onClick={() => jsonRef.current?.click()}><Icon name="upload" size={18} />Pulihkan file</button>
      </div>
      <input ref={jsonRef} type="file" accept="application/json,.json" hidden onChange={(e) => { restoreJson(e.target.files?.[0]); e.target.value = ''; }} />
      <p className="small muted" style={{ margin: 0 }}>Tidak wajib kalau cadangan online aktif. Berguna sebagai salinan ekstra, misalnya sebulan sekali, simpan filenya ke Google Drive atau WhatsApp ke diri sendiri.</p>
    </section>
  );
}

function when(iso: string): string {
  const d = new Date(iso);
  return `${longDate(todayISO(d))}, ${d.toTimeString().slice(0, 5).replace(':', '.')}`;
}

function CloudSection({ onDone }: { onDone: () => void }) {
  const c = useCloud();
  const [status, setStatus] = useState<Awaited<ReturnType<typeof cloudAvailable>> | null>(null);
  const available = status === null ? null : status === 'ok';
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { cloudAvailable().then(setStatus); }, []);

  async function run(fn: () => Promise<void>) {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  const restore = () => run(async () => {
    const data = await fetchBackup(code);
    if (!data) throw new Error('Tidak ada cadangan dengan kode itu. Cek lagi ejaannya.');
    if (!confirm(`Pulihkan ${data.transactions.length} transaksi, ${data.wallets.length} dompet, ${data.investments.length} aset, dan ${data.receivables.length} piutang dari cadangan ${when(data.exportedAt)}? Catatan yang sudah ada di HP ini tetap disimpan.`)) return;
    await connect(code, 'restore');
    toast('Data dipulihkan');
    onDone();
  });
  const restoreActive = () => run(async () => {
    if (!confirm('Kembalikan data dari cadangan online? Catatan baru di HP ini tetap disimpan.')) return;
    await restoreFromCloud();
    toast('Data dipulihkan');
    onDone();
  });
  const wipes = wipeLog();
  const change = () => run(async () => {
    const next = prompt('Kode pemulihan baru (minimal 8 huruf/angka, sulit ditebak orang lain):')?.trim();
    if (!next) return;
    if (next.length < 8) throw new Error('Kode minimal 8 huruf atau angka.');
    if (weakCode(next)) throw new Error('Kode itu terlalu mudah ditebak. Pakai gabungan kata dan angka, misalnya mangga-bca-1987.');
    await changeCode(next);
    toast('Kode diganti, cadangan lama dihapus');
  });
  const start = () => run(async () => {
    if (weakCode(code)) throw new Error('Kode itu terlalu mudah ditebak. Pakai gabungan kata dan angka, misalnya mangga-bca-1987.');
    if (await fetchBackup(code)) throw new Error('Kode ini sudah punya cadangan. Ketuk "Pulihkan" untuk mengambilnya, atau pakai kode lain.');
    await connect(code, 'upload');
    setCode('');
    toast('Cadangan online aktif');
  });

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="section-label">Cadangan online otomatis</div>
      {available === false && (
        <div className="notice warn">
          {status === 'offline' ? 'HP sedang tidak tersambung internet. Buka halaman ini lagi saat online.'
            : status === 'not-connected' ? 'Cadangan online belum aktif: penyimpanan Blob belum tersambung ke proyek di Vercel.'
            : `Cadangan online belum bisa dihubungi (${status}). Kirim tulisan ini ke Claude.`}
        </div>
      )}
      {available && c.code && (
        <div className="card pad" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="row"><span style={{ color: 'var(--inc)' }}><Icon name="check" /></span><strong style={{ flex: 1 }}>Aktif, tersalin otomatis tiap ada perubahan</strong></div>
          <div className="small muted">Terakhir dicadangkan: {c.lastAt ? when(c.lastAt) : 'belum'}{c.busy ? ' · mencadangkan…' : ''}</div>
          <div className="small">Kode pemulihan: <strong>{c.code}</strong>. Simpan kode ini, karena hanya kode ini yang bisa mengembalikan data Anda.</div>
          {c.error && <div className="notice warn">{c.error}</div>}
          {weakCode(c.code) && <div className="notice warn">Kode ini terlalu mudah ditebak, jadi orang lain bisa membuka cadangan Anda. Ketuk “Ganti kode”.</div>}
          {error && <div className="notice err" role="alert">{error}</div>}
          <button className="btn primary" disabled={busy || c.busy} onClick={restoreActive}>Pulihkan dari cadangan</button>
          <button className="btn" disabled={busy || c.busy} onClick={change}>{busy ? 'Memproses…' : 'Ganti kode'}</button>
          {wipes.length > 0 && <div className="small muted">Data di HP ini terdeteksi terhapus {wipes.length}× (terakhir {when(wipes[wipes.length - 1].at)}, penyimpanan permanen: {String(wipes[wipes.length - 1].persisted)}, {wipes[wipes.length - 1].standalone ? 'ikon layar utama' : 'browser'}).</div>}
          <div className="grid2">
            <button className="btn primary" disabled={c.busy} onClick={() => uploadNow().then(() => toast('Tercadang online'), () => {})}>Cadangkan sekarang</button>
            <button className="btn" onClick={() => { if (confirm('Matikan cadangan online di HP ini? Cadangan yang sudah tersimpan tidak dihapus.')) disconnect(); }}>Matikan</button>
          </div>
        </div>
      )}
      {available && !c.code && (
        <div className="card pad" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span className="small">Buat kode pemulihan yang mudah Anda ingat, minimal 8 huruf, gabungan kata dan angka yang sulit ditebak orang lain, misalnya <em>mangga-bca-1987</em>. Data HP ini akan tersalin otomatis ke penyimpanan online Anda. Di HP mana pun, data bisa dikembalikan dengan kode yang sama.</span>
          <div className="card fields"><div className="field"><input type="text" name="username" autoComplete="username" value="Catatan Keuangan" readOnly hidden /><label htmlFor="cloud-code">Kode</label><input id="cloud-code" name="password" type="password" autoComplete="current-password" autoCapitalize="none" placeholder="Kode pemulihan" value={code} onChange={(e) => setCode(e.target.value)} /></div></div>
          <div className="grid2">
            <button className="btn primary" disabled={busy || code.trim().length < 8} onClick={start}>Aktifkan</button>
            <button className="btn" disabled={busy || code.trim().length < 8} onClick={restore}>Pulihkan</button>
          </div>
          {error && <div className="notice err" role="alert">{error}</div>}
        </div>
      )}
    </section>
  );
}
