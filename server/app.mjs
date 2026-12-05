// Logic backend dùng chung cho Vercel Function (api/index.mjs) và server Node chạy ở máy (server/server.mjs).
// handle(request) nhận Request, trả Response (Web standard)
import { createHash, timingSafeEqual } from 'node:crypto';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_LIMIT = 200000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const STREAM_CHUNK_ROWS = 5000;

// Id kì liên tục theo khung giờ: mỗi ngày 159 kì, kì đầu 6:05, cách nhau 6 phút, kì cuối 21:53 (GMT+7)
const FIRST_SLOT_MIN = 6 * 60 + 5;
const STEP_MIN = 6;
const SLOTS_PER_DAY = 159;
const DRAW_AT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):00\+07:00$/;

// Thứ tự khung giờ tuyệt đối của kì; null nếu drawAt sai định dạng hoặc lệch lưới giờ
function slotIndex(drawAt) {
  const m = DRAW_AT_RE.exec(drawAt);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const offset = h * 60 + mi - FIRST_SLOT_MIN;
  if (offset < 0 || offset % STEP_MIN || offset / STEP_MIN >= SLOTS_PER_DAY) return null;
  return Math.round(Date.UTC(y, mo - 1, d) / 86400000) * SLOTS_PER_DAY + offset / STEP_MIN;
}

// from/to dạng YYYY-MM-DD (tính cả ngày `to`), limit = lấy N kì mới nhất
function filterDraws(all, { from, to, limit }) {
  let rows = all;
  if (from) rows = rows.filter((r) => r.drawn_at >= from);
  if (to) rows = rows.filter((r) => r.drawn_at.slice(0, 10) <= to);
  return limit ? rows.slice(-limit) : rows;
}

function parseParams(search) {
  const from = search.get('from') || undefined;
  const to = search.get('to') || undefined;
  const limit = search.has('limit') ? Number(search.get('limit')) : undefined;
  if ((from && !DATE_RE.test(from)) || (to && !DATE_RE.test(to))) throw new Error('from/to phải dạng YYYY-MM-DD');
  if (limit !== undefined && !(Number.isInteger(limit) && limit > 0 && limit <= MAX_LIMIT)) {
    throw new Error(`limit phải là số nguyên từ 1 đến ${MAX_LIMIT}`);
  }
  return { from, to, limit };
}

const toDraw = (r) => ({ drawAt: r.drawn_at, winningResult: r.result });
const toLatest = (r) => ({ id: r.id, ...toDraw(r) });
const sha256 = (s) => createHash('sha256').update(String(s)).digest();

export function createApp({ db, env = process.env }) {
  // POST (ghi DB) chỉ nhận từ localhost hoặc origin trong ALLOWED_ORIGINS (phân tách bằng dấu phẩy), chặn trang web lạ.
  // Có SYNC_TOKEN thì POST còn phải gửi đúng header X-Sync-Token (client không phải trình duyệt giả được Origin)
  const allowedOrigins = (env.ALLOWED_ORIGINS || 'https://hoangminhtuan1399.github.io').split(',');
  const isAllowedOrigin = (origin) =>
    !origin || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) || allowedOrigins.includes(origin);
  const hasValidToken = (request) =>
    !env.SYNC_TOKEN || timingSafeEqual(sha256(request.headers.get('x-sync-token') ?? ''), sha256(env.SYNC_TOKEN));

  // Toàn bộ kì (tăng dần theo giờ) giữ trong bộ nhớ, đọc DB đủ một lần rồi mỗi request chỉ đọc thêm kì mới hơn kì cuối.
  // Trên Vercel nhiều instance chạy song song, đọc thêm như vậy để instance này thấy kì instance khác vừa sync.
  // Kì thêm vào DB với giờ cũ hơn kì cuối (sửa tay) thì chỉ thấy sau khi khởi động lại / deploy lại
  let draws = null;
  let refreshing = null;
  async function refresh() {
    if (!draws) {
      const rs = await db.execute('SELECT id, drawn_at, result FROM draws ORDER BY drawn_at');
      draws = rs.rows.map((r) => ({ id: String(r.id), drawn_at: r.drawn_at, result: r.result }));
    } else {
      const rs = await db.execute({
        sql: 'SELECT id, drawn_at, result FROM draws WHERE drawn_at > ? ORDER BY drawn_at',
        args: [draws.at(-1).drawn_at],
      });
      draws.push(...rs.rows.map((r) => ({ id: String(r.id), drawn_at: r.drawn_at, result: r.result })));
    }
    return draws;
  }
  // Gộp các request đến cùng lúc vào một lần đọc DB
  function loadDraws() {
    refreshing ??= refresh().finally(() => { refreshing = null; });
    return refreshing;
  }

  // Thêm các kì mới hơn kì cuối trong DB. API online không có id nên id = id kì cuối + số khung giờ cách nhau
  async function syncDraws(input) {
    if (!Array.isArray(input)) throw new Error('gbingoDraws phải là mảng');
    const all = await loadDraws();
    const last = all.findLast((r) => !r.id.includes('.'));
    const lastSlot = slotIndex(last.drawn_at);
    const lastId = Number(last.id);
    const maxTime = Date.now() + 60000;

    const fresh = new Map();
    let ignored = 0;
    for (const d of input) {
      const slot = typeof d?.drawAt === 'string' ? slotIndex(d.drawAt) : null;
      const valid = slot !== null && /^[1-6]{3}$/.test(d.winningResult) && Date.parse(d.drawAt) <= maxTime;
      if (!valid || d.drawAt <= last.drawn_at) ignored++;
      else fresh.set(d.drawAt, { slot, drawAt: d.drawAt, result: d.winningResult });
    }
    const rows = [...fresh.values()]
      .sort((a, b) => a.slot - b.slot)
      .map((r) => ({ slot: r.slot, id: String(lastId + r.slot - lastSlot).padStart(7, '0'), drawn_at: r.drawAt, result: r.result }));

    if (rows.length) {
      await db.batch(
        rows.map((r) => ({ sql: 'INSERT INTO draws (id, drawn_at, result) VALUES (?, ?, ?)', args: [r.id, r.drawn_at, r.result] })),
        'write'
      );
      // Lần đọc thêm sau chỉ lấy kì mới hơn kì cuối, nên không bị nhân đôi các kì vừa ghi
      all.push(...rows.map(({ id, drawn_at, result }) => ({ id, drawn_at, result })));
    }
    // Số khung giờ giữa kì cuối cũ và kì mới nhất mà API online không có (quá cũ so với cửa sổ ~6 ngày của API)
    const missing = rows.length ? rows.at(-1).slot - lastSlot - rows.length : 0;
    return { added: rows.length, ignored, missing, latest: toLatest(all.at(-1)) };
  }

  // Hai request sync đồng thời trong cùng instance sẽ cùng tính id từ một kì cuối, nên xếp hàng xử lý lần lượt
  let syncQueue = Promise.resolve();
  const enqueueSync = (input) => {
    const run = syncQueue.then(() => syncDraws(input));
    syncQueue = run.catch(() => {});
    return run;
  };

  const baseHeaders = { 'Access-Control-Allow-Origin': '*' };
  const json = (status, body) =>
    new Response(JSON.stringify(body), { status, headers: { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8' } });

  // Toàn bộ ~110k kì khoảng 7MB, vượt giới hạn 4,5MB của response thường trên Vercel, nên trả theo luồng và nén gzip
  function streamJson(request, prefix, items, suffix) {
    const encoder = new TextEncoder();
    let i = 0;
    let body = new ReadableStream({
      pull(controller) {
        if (i === 0) controller.enqueue(encoder.encode(prefix));
        if (i >= items.length) {
          controller.enqueue(encoder.encode(suffix));
          controller.close();
          return;
        }
        const part = items.slice(i, i + STREAM_CHUNK_ROWS).map((x) => JSON.stringify(x)).join(',');
        controller.enqueue(encoder.encode((i ? ',' : '') + part));
        i += STREAM_CHUNK_ROWS;
      },
    });
    const headers = { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
    if (/\bgzip\b/.test(request.headers.get('accept-encoding') || '')) {
      body = body.pipeThrough(new CompressionStream('gzip'));
      headers['Content-Encoding'] = 'gzip';
    }
    return new Response(body, { headers });
  }

  const routes = {
    // Cùng định dạng https://bingo18.top/data/data.json mà app đang dùng (fetchOffUrl)
    '/data.json': async (request, search) =>
      streamJson(request, '{"gbingoDraws":[', filterDraws(await loadDraws(), parseParams(search)).map(toDraw), ']}'),
    '/draws': async (request, search) =>
      streamJson(request, '[', filterDraws(await loadDraws(), parseParams(search)).map(toLatest), ']'),
    '/latest': async () => json(200, toLatest((await loadDraws()).at(-1))),
    '/health': async () => json(200, { ok: true }), // không đụng DB
  };

  async function handle(request) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          ...baseHeaders,
          'Access-Control-Allow-Methods': 'GET, POST',
          'Access-Control-Allow-Headers': 'Content-Type, X-Sync-Token',
          'Access-Control-Allow-Private-Network': 'true', // trang HTTPS (GitHub Pages) gọi vào localhost
        },
      });
    }
    try {
      if (request.method === 'POST' && url.pathname === '/sync') {
        if (!isAllowedOrigin(request.headers.get('origin'))) return json(403, { error: 'origin không được phép' });
        if (!hasValidToken(request)) return json(401, { error: 'thiếu hoặc sai sync token' });
        const text = await request.text();
        if (Buffer.byteLength(text) > MAX_BODY_BYTES) return json(413, { error: 'body quá lớn' });
        return json(200, await enqueueSync(JSON.parse(text || '{}').gbingoDraws));
      }
      const route = request.method === 'GET' && routes[url.pathname];
      if (!route) return json(404, { error: 'not found' });
      return await route(request, url.searchParams);
    } catch (e) {
      return json(400, { error: e.message });
    }
  }

  return { handle };
}
