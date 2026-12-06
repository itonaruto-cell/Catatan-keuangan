// Automatic online backup (api/backup.js), stored in the owner's own Vercel Blob store.
// After the user sets a recovery code, every change is uploaded a few seconds later,
// so the data survives the phone or browser clearing its storage.

import { useSyncExternalStore } from 'react';
import { db, exportAll, restoreAll, type BackupData } from './db';

export { weakCode } from './weakCode';

const CODE = 'ck-cloud-code';
const LAST = 'ck-cloud-last';

export type CloudState = { code: string | null; lastAt: string | null; busy: boolean; error: string };

let state: CloudState = { code: load(CODE), lastAt: load(LAST), busy: false, error: '' };
const listeners = new Set<() => void>();
function set(patch: Partial<CloudState>) { state = { ...state, ...patch }; listeners.forEach((l) => l()); }
function load(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } }
function save(k: string, v: string | null) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* memory only */ } }

export function useCloud(): CloudState {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state);
}

async function call(method: 'GET' | 'PUT' | 'DELETE', code?: string, body?: BackupData, force = false): Promise<Response> {
  return fetch(`/api/backup${force ? '?force=1' : ''}`, {
    method, cache: 'no-store',
    headers: { ...(code ? { 'x-kode': code } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

/** 'ok' when online backup is switched on, otherwise why not. */
export async function cloudAvailable(): Promise<'ok' | 'not-connected' | 'offline' | `error ${number}`> {
  try {
    const r = await call('GET');
    return r.ok ? 'ok' : r.status === 503 ? 'not-connected' : `error ${r.status}`;
  } catch { return 'offline'; }
}

/** The backup stored under a code, or null when there is none. */
export async function fetchBackup(code: string): Promise<BackupData | null> {
  const r = await call('GET', code);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('Cadangan online belum bisa dibuka. Pastikan HP tersambung internet.');
  return r.json();
}

export async function uploadNow(force = false): Promise<void> {
  if (!state.code) return;
  set({ busy: true, error: '' });
  try {
    const r = await call('PUT', state.code, await exportAll(), force);
    if (r.status === 409) throw new Error('Data di HP ini jauh lebih sedikit dari cadangan online, jadi cadangan tidak ditimpa. Ketuk "Pulihkan dari cadangan".');
    if (!r.ok) throw new Error('Gagal mencadangkan. Akan dicoba lagi otomatis.');
    const { savedAt } = await r.json();
    save(LAST, savedAt);
    save('ck-last-count', String(count(await exportAll())));
    set({ lastAt: savedAt });
  } catch (e) {
    set({ error: e instanceof TypeError ? 'Tidak ada internet. Dicadangkan otomatis saat online.' : (e as Error).message });
    throw e;
  } finally {
    set({ busy: false });
  }
}

/** Turns on online backup with this code: either restores the backup stored under it, or uploads this phone's data. */
export async function connect(code: string, mode: 'restore' | 'upload'): Promise<void> {
  code = code.trim();
  if (mode === 'restore' && !(await fetchBackup(code))) throw new Error('Tidak ada cadangan dengan kode itu. Cek lagi ejaannya.');
  save(CODE, code);
  set({ code });
  // Restoring keeps anything already recorded on this phone.
  if (mode === 'restore') await restoreFromCloud();
  else await uploadNow();
  rememberCode(code);
}

// The code is also offered to the browser's password manager (Google Password Manager on Android),
// which survives the phone clearing the app's storage, so it can be filled in again later.
const CRED_ID = 'Catatan Keuangan';
export function rememberCode(code: string): void {
  try {
    const PC = (window as unknown as { PasswordCredential?: new (d: { id: string; password: string; name?: string }) => Credential }).PasswordCredential;
    if (PC && navigator.credentials) navigator.credentials.store(new PC({ id: CRED_ID, password: code, name: 'Kode pemulihan' })).catch(() => {});
  } catch { /* not supported */ }
}

/** The code saved in the browser's password manager, if the browser hands it over. */
export async function savedCode(mediation: 'silent' | 'optional' = 'silent'): Promise<string | null> {
  try {
    const c = await (navigator.credentials as unknown as { get(o: object): Promise<{ id?: string; password?: string } | null> })?.get({ password: true, mediation });
    return c?.password ?? null;
  } catch { return null; }
}

/** Moves the backup to a new code and deletes everything stored under the old one. */
export async function changeCode(newCode: string): Promise<void> {
  const old = state.code;
  newCode = newCode.trim();
  if (await fetchBackup(newCode)) throw new Error('Kode itu sudah dipakai untuk cadangan lain. Pilih kode lain.');
  save(CODE, newCode);
  set({ code: newCode });
  await uploadNow();
  rememberCode(newCode);
  if (old && old.toLowerCase() !== newCode.toLowerCase()) {
    const r = await call('DELETE', old);
    if (!r.ok) throw new Error('Kode baru sudah aktif, tapi cadangan lama belum terhapus. Coba lagi nanti.');
  }
}

const count = (d: Pick<BackupData, 'transactions' | 'wallets' | 'investments' | 'receivables'>) =>
  d.transactions.length + d.wallets.length + d.investments.length + d.receivables.length;
const txKey = (t: BackupData['transactions'][number]) => [t.date, t.type, t.amount, t.category, t.note, t.createdAt].join('|');

/** Puts the online backup back, keeping anything recorded on this phone since it was emptied. */
export async function restoreFromCloud(): Promise<number> {
  if (!state.code) throw new Error('Kode pemulihan belum diisi.');
  const backup = await fetchBackup(state.code);
  if (!backup) throw new Error('Cadangan online untuk kode ini tidak ditemukan.');
  const local = await exportAll();
  const known = new Set(backup.transactions.map(txKey));
  const fresh = local.transactions.filter((t) => !known.has(txKey(t)));
  await restoreAll(backup);
  if (fresh.length) await db.transactions.bulkAdd(fresh.map(({ id: _id, ...t }) => t));
  set({ error: '' });
  return count(backup) + fresh.length;
}

/** Times the app found this phone's data gone, for diagnosing what clears it. */
export function wipeLog(): { at: string; persisted: boolean | null; standalone: boolean; ua: string }[] {
  try { return JSON.parse(load('ck-wipes') ?? '[]'); } catch { return []; }
}

export function disconnect() {
  save(CODE, null); save(LAST, null);
  set({ code: null, lastAt: null, error: '' });
}

// Upload a few seconds after any change, and when the phone comes back online.
let timer: ReturnType<typeof setTimeout> | undefined;
let pending = false;
function schedule() {
  if (!state.code) return;
  pending = true;
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (navigator.onLine) uploadNow().then(() => { pending = false; }, () => {});
  }, 3000);
}
for (const t of [db.transactions, db.wallets, db.categories, db.investments, db.receivables]) {
  t.hook('creating', schedule);
  t.hook('updating', schedule);
  t.hook('deleting', schedule);
}
window.addEventListener('online', () => { if (pending) schedule(); });
// Safety upload on start in case a change was missed.
if (state.code && (!state.lastAt || Date.now() - new Date(state.lastAt).getTime() > 12 * 3600 * 1000)) setTimeout(schedule, 5000);

// On start: if this phone's data is gone (or nearly) but the online backup has it, bring it back by itself.
export let autoRestored: Promise<number> = Promise.resolve(0);
if (state.code) {
  autoRestored = (async () => {
    await db.open();
    const local = count(await exportAll());
    const last = Number(load('ck-last-count') ?? 0);
    if (last > 0 && local < last / 2) {
      let persisted: boolean | null = null;
      try { persisted = (await navigator.storage?.persisted?.()) ?? null; } catch { /* unknown */ }
      const log = [...wipeLog(), { at: new Date().toISOString(), persisted, standalone: matchMedia('(display-mode: standalone)').matches, ua: navigator.userAgent }].slice(-10);
      save('ck-wipes', JSON.stringify(log));
    }
    if (!navigator.onLine || (local > 0 && local >= last / 2)) return 0;
    const backup = await fetchBackup(state.code!);
    if (!backup || count(backup) === 0 || local >= count(backup) / 2) return 0;
    return restoreFromCloud();
  })().catch(() => 0);
}
