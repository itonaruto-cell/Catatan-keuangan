// TEMPORARY recovery endpoint. Delete this file (and the RESCUE_TOKEN env var) once the data is restored.
// Lists the online backups in the Blob store and returns one, guarded by a one-time token (?t=...).
import { timingSafeEqual } from 'node:crypto';
import { get, list } from '@vercel/blob';

const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

function authorized(url) {
  const expected = process.env.RESCUE_TOKEN ?? '';
  const given = url.searchParams.get('t') ?? '';
  if (expected.length < 32 || given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

const count = (d) => (d?.transactions?.length ?? 0) + (d?.wallets?.length ?? 0) + (d?.investments?.length ?? 0) + (d?.receivables?.length ?? 0);

async function read(pathname) {
  const r = await get(pathname, { access: 'private', useCache: false });
  if (!r || r.statusCode !== 200) return null;
  return JSON.parse(await new Response(r.stream).text());
}

export async function GET(request) {
  const url = new URL(request.url);
  if (!authorized(url)) return json({ error: 'forbidden' }, 403);

  const file = url.searchParams.get('file');
  if (file) {
    if (!/^backups\/[0-9a-f]{64}\/[0-9-]+\.json$|^backups\/[0-9a-f]{64}\/latest\.json$/.test(file)) return json({ error: 'bad file' }, 400);
    const data = await read(file);
    if (!data) return json({ error: 'not-found' }, 404);
    return new Response(JSON.stringify(data), {
      headers: {
        'content-type': 'application/json',
        'content-disposition': 'attachment; filename="catatan-keuangan-pemulihan.json"',
        'cache-control': 'no-store',
      },
    });
  }

  // Overview: every stored file, plus a record count for each folder's latest.json.
  const blobs = [];
  let cursor;
  do {
    const page = await list({ prefix: 'backups/', cursor });
    blobs.push(...page.blobs);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);

  const files = [];
  for (const b of blobs) {
    const row = { pathname: b.pathname, size: b.size, uploadedAt: b.uploadedAt };
    if (b.pathname.endsWith('/latest.json')) {
      try { const d = await read(b.pathname); row.records = count(d); row.transactions = d?.transactions?.length ?? 0; } catch { row.records = null; }
    }
    files.push(row);
  }
  return json({ files });
}
