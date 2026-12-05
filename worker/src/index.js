// Nguồn dữ liệu phụ, không chặn IP nước ngoài như API Vietlott. File ~3MB và gbingoDraws nằm
// gần cuối file, nên chỉ tải 100KB cuối (~1100 kì) bằng Range
const DATA_URL = 'https://bingo18.top/data/data.json';
const DATA_TAIL_BYTES = 100000;
// Kì đã xử lý gần nhất, lưu chung KV với subscription nên có prefix để phân biệt
const LAST_DRAW_KEY = 'state:lastDraw';
// Subscription cũ chưa có quy tắc thì chỉ báo hoa như trước
const DEFAULT_RULES = 'h*';

const encoder = new TextEncoder();

function b64u(input) {
  const bytes = typeof input === 'string' ? encoder.encode(input) : new Uint8Array(input);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64uDecode(str) {
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function concat(...arrays) {
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0));
  let offset = 0;
  arrays.forEach((a) => {
    out.set(a, offset);
    offset += a.length;
  });
  return out;
}

async function sha256Hex(text) {
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

async function vapidAuthorization(endpoint, env) {
  const header = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const payload = b64u(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
    sub: env.VAPID_SUBJECT
  }));
  const key = await crypto.subtle.importKey(
    'jwk', JSON.parse(env.VAPID_PRIVATE_JWK), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, encoder.encode(`${header}.${payload}`));
  return `vapid t=${header}.${payload}.${b64u(sig)}, k=${env.VAPID_PUBLIC_KEY}`;
}

// Mã hoá payload theo RFC 8291 (aes128gcm), bắt buộc khi push có nội dung
async function encryptPayload(subscription, plaintext) {
  const uaPublic = b64uDecode(subscription.keys.p256dh);
  const authSecret = b64uDecode(subscription.keys.auth);
  const asKeys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', asKeys.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asKeys.privateKey, 256)
  );

  const prkKey = await hmac(authSecret, ecdhSecret);
  const ikm = await hmac(prkKey, concat(encoder.encode('WebPush: info\0'), uaPublic, asPublic, [1]));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, encoder.encode('Content-Encoding: aes128gcm\0\x01'))).slice(0, 16);
  const nonce = (await hmac(prk, encoder.encode('Content-Encoding: nonce\0\x01'))).slice(0, 12);

  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce }, aesKey, concat(encoder.encode(plaintext), [2])
  ));

  // Header: salt (16) | record size (4) | độ dài public key (1) | public key của server (65)
  const header = new Uint8Array(21);
  header.set(salt);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  return concat(header, asPublic, cipher);
}

async function sendPush(subscription, message, env) {
  return fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidAuthorization(subscription.endpoint, env),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '300',
      Urgency: 'high'
    },
    body: await encryptPayload(subscription, JSON.stringify(message))
  });
}

function getHoa(winningResult) {
  const s = String(winningResult);
  return s[0] === s[1] && s[1] === s[2] ? parseInt(s[0]) : null;
}

function getTotal(winningResult) {
  return [...String(winningResult)].reduce((sum, d) => sum + parseInt(d), 0);
}

// Quy tắc subscribe: các mục cách nhau bằng dấu cách, tx = tổng bằng x (3-18), hx = hoa x (1-6), h* = mọi hoa.
// Trả về { totals, hoas, text } hoặc null nếu có mục sai
function parseRules(text) {
  const tokens = String(text || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return null;
  const totals = new Set();
  const hoas = new Set();
  for (const token of tokens) {
    const m = /^([th])(\d+|\*)$/.exec(token);
    if (!m) return null;
    const [, kind, value] = m;
    if (kind === 'h' && value === '*') [1, 2, 3, 4, 5, 6].forEach((h) => hoas.add(h));
    else if (value === '*') return null;
    else if (kind === 't' && +value >= 3 && +value <= 18) totals.add(+value);
    else if (kind === 'h' && +value >= 1 && +value <= 6) hoas.add(+value);
    else return null;
  }
  return { totals, hoas, text: tokens.join(' ') };
}

function matchesRules(draw, rules) {
  return (draw.hoa !== null && rules.hoas.has(draw.hoa)) || rules.totals.has(draw.total);
}

// Kì mới nhất, hoa (null nếu không phải hoa), tổng, và số kì chưa ra hoa / chưa ra tổng đó trước đó
// (VD hoa ở kì 100 và 180 -> 80). Gap = null nếu không thấy trong `count` kì đã tải
async function fetchLatestDraw() {
  const res = await fetch(DATA_URL, { headers: { Range: `bytes=-${DATA_TAIL_BYTES}` } });
  if (!res.ok) throw new Error(`${DATA_URL} -> ${res.status}`);
  const text = await res.text();
  const draws = [...text.matchAll(/"drawAt":\s*"([^"]+)",\s*"winningResult":\s*"(\d+)"/g)]
    .map(([, drawAt, winningResult]) => ({ drawAt, winningResult }));
  if (!draws.length) return null;

  const last = draws.length - 1;
  const { winningResult, drawAt } = draws[last];
  const hoa = getHoa(winningResult);
  const total = getTotal(winningResult);
  // Số kì kể từ lần gần nhất thoả điều kiện, null nếu không thấy trong dữ liệu đã tải
  const gapSince = (matches) => {
    for (let i = last - 1; i >= 0; i--) if (matches(draws[i].winningResult)) return last - i;
    return null;
  };
  const prevHoaGap = hoa === null ? null : gapSince((r) => getHoa(r) !== null);
  const prevTotalGap = gapSince((r) => getTotal(r) === total);
  return { winningResult, drawAt, hoa, prevHoaGap, total, prevTotalGap, count: draws.length };
}

// Khớp hoa thì báo theo hoa, còn lại báo theo tổng
function formatMessage(draw, rules) {
  const fmtGap = (gap) => (gap === null ? `≥${draw.count - 1}` : gap);
  if (draw.hoa !== null && rules.hoas.has(draw.hoa)) {
    return {
      title: `Hoa ${draw.hoa}`,
      body: `${draw.winningResult} - Hoa ${draw.hoa}\nChưa ra hoa trước đó: ${fmtGap(draw.prevHoaGap)} kì`,
      tag: draw.drawAt
    };
  }
  return {
    title: `Tổng ${draw.total}`,
    body: `${draw.winningResult} - Tổng ${draw.total}\nChưa ra tổng ${draw.total} trước đó: ${fmtGap(draw.prevTotalGap)} kì`,
    tag: draw.drawAt
  };
}

function corsHeaders(env) {
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(env);
    const reply = (body, status = 200, type = 'application/json') =>
      new Response(typeof body === 'string' ? body : JSON.stringify(body), {
        status, headers: { ...cors, 'Content-Type': type }
      });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    if (url.pathname === '/vapid-public-key') return reply(env.VAPID_PUBLIC_KEY, 200, 'text/plain');

    // Kiểm tra Worker có đọc được dữ liệu không
    if (url.pathname === '/latest') {
      try {
        return reply(await fetchLatestDraw() || {});
      } catch (e) {
        return reply({ error: String(e) }, 502);
      }
    }

    if (url.pathname === '/subscribe' && request.method === 'POST') {
      const sub = await request.json();
      if (!sub || !sub.endpoint || !sub.keys) return reply({ error: 'invalid subscription' }, 400);
      const rules = parseRules(sub.rules === undefined ? DEFAULT_RULES : sub.rules);
      if (!rules) return reply({ error: 'invalid rules' }, 400);
      const { endpoint, keys } = sub;
      await env.SUBS.put(await sha256Hex(endpoint), JSON.stringify({ endpoint, keys, rules: rules.text }));
      return reply({ ok: true, rules: rules.text });
    }

    if (url.pathname === '/unsubscribe' && request.method === 'POST') {
      const { endpoint } = await request.json();
      if (endpoint) await env.SUBS.delete(await sha256Hex(endpoint));
      return reply({ ok: true });
    }

    return reply({ error: 'not found' }, 404);
  },

  // Cron mỗi phút: mỗi kì mới chỉ xử lý một lần, push tới các máy có quy tắc khớp kết quả.
  // iOS luôn hiện noti cho mỗi push nhận được, nên không được gửi push khi không khớp
  async scheduled(event, env) {
    const draw = await fetchLatestDraw();
    if (!draw) return;
    if (await env.SUBS.get(LAST_DRAW_KEY) === draw.drawAt) return;
    await env.SUBS.put(LAST_DRAW_KEY, draw.drawAt);

    const { keys } = await env.SUBS.list();
    await Promise.all(keys.filter(({ name }) => !name.startsWith('state:')).map(async ({ name }) => {
      const sub = JSON.parse(await env.SUBS.get(name));
      const rules = parseRules(sub.rules || DEFAULT_RULES);
      if (!rules || !matchesRules(draw, rules)) return;
      const message = formatMessage(draw, rules);
      const res = await sendPush(sub, message, env);
      console.log(`push ${name.slice(0, 8)} [${rules.text}] ${message.title} -> ${res.status}`);
      if (res.status === 404 || res.status === 410) await env.SUBS.delete(name);
    }));
  }
};
