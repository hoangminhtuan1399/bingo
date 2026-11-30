// URL của Cloudflare Worker (xem worker/README.md)
const WORKER_URL = 'https://bingo-push.bingo-net.workers.dev';

const fetchOptions = {
  method: 'POST', headers: {
    Authorization: 'Bearer 50291500:992e1f01-2451-4fc6-bed9-e7df5481e06d',
    Checksum: '02afccf9b76c80b3ef2ac24832ac4cdbd0e5c75329d92b2ef45959c152b35605'
  }
};

const fetchUrl = 'https://api.vietlott-sms.vn/mobile-api/customerAccount/getStatisticGbingoResult';

const fetchOffUrl = 'https://bingo-backend-roz7.onrender.com/data.json';

// Backend local (server/server.mjs): nhận kì mới từ API online để thêm vào DB
const syncUrl = 'https://bingo-backend-roz7.onrender.com/sync';

// Backend trên Render gói free ngủ sau ~15 phút không có request: request đầu bị treo rồi lỗi (502 của Render không kèm CORS
// nên trình duyệt chỉ báo "Failed to fetch"), tới khi server dậy (~30-60 giây) thì request sau mới chạy.
// wakeBackend() gọi /health lặp lại cho tới khi server trả lời; fetchBackend() đợi server dậy rồi mới gửi request thật
// (nên POST không bị gửi lặp). Trang tự gọi wakeBackend() khi mở để server dậy sẵn trước khi bấm nút.
const BACKEND_AWAKE_MS = 10 * 60 * 1000;
let backendAwakeAt = 0;
let wakePromise = null;

function wakeBackend() {
  if (Date.now() - backendAwakeAt < BACKEND_AWAKE_MS) return Promise.resolve();
  if (!wakePromise) {
    wakePromise = (async () => {
      const healthUrl = new URL('/health', syncUrl).href;
      for (let i = 0; i < 20; i++) {
        try {
          const res = await fetch(healthUrl, { signal: AbortSignal.timeout(8000), cache: 'no-store' });
          if (res.ok) { backendAwakeAt = Date.now(); return; }
        } catch (e) { /* server đang dậy, thử lại */ }
        await new Promise((r) => setTimeout(r, 3000));
      }
    })().finally(() => { wakePromise = null; });
  }
  return wakePromise;
}

async function fetchBackend(url, options) {
  await wakeBackend();
  return fetch(url, options);
}

wakeBackend();

function getHoa(winningResult) {
  const s = String(winningResult);
  return s[0] === s[1] && s[1] === s[2] ? parseInt(s[0]) : null;
}

// Gọi API ngay trên máy người dùng (Vietlott chặn IP ngoài Việt Nam nên không gọi từ Worker).
// Trả về kì mới nhất, hoa (null nếu không phải hoa) và số kì chưa ra hoa trước đó
// (VD hoa ở kì 100 và 180 -> 80). prevHoaGap = null nếu không thấy hoa trước đó trong `total` kì
async function fetchLatestDraw() {
  const json = await (await fetch(fetchUrl, fetchOptions)).json();
  const draws = (json.gbingoDraws || []).filter((d) => d.winningResult);
  if (!draws.length) return null;
  const last = draws.length - 1;
  const { winningResult, drawAt } = draws[last];
  const hoa = getHoa(winningResult);
  let prevHoaGap = null;
  if (hoa !== null) {
    for (let i = last - 1; i >= 0; i--) {
      if (getHoa(draws[i].winningResult) !== null) {
        prevHoaGap = last - i;
        break;
      }
    }
  }
  return { winningResult, drawAt, hoa, prevHoaGap, total: draws.length };
}

// Nội dung noti kết quả, dùng chung cho sw.js và event.js
function formatDrawNotification(draw) {
  if (!draw || !draw.winningResult) return 'Chưa có kết quả';
  if (draw.hoa === null || draw.hoa === undefined) return `${draw.winningResult} (không phải hoa)`;
  const gap = draw.prevHoaGap === null ? `≥${draw.total - 1}` : draw.prevHoaGap;
  return `${draw.winningResult} - Hoa ${draw.hoa}\nChưa ra hoa trước đó: ${gap} kì`;
}

// Lấy kết quả online (gọi từ máy người dùng vì Vietlott chặn IP ngoài VN) rồi gửi backend thêm kì mới vào DB.
// Dùng chung cho trang index và trang chiến thuật. Trả về JSON backend trả lại
async function syncOnline() {
  const json = await (await fetch(fetchUrl, fetchOptions)).json();
  const body = JSON.stringify({ gbingoDraws: json.gbingoDraws });
  const post = (token) => fetchBackend(syncUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token && { 'X-Sync-Token': token }) },
    body
  });
  let token = localStorage.getItem('syncToken') || '';
  let res = await post(token);
  if (res.status === 401) {
    // Backend yêu cầu SYNC_TOKEN: hỏi một lần rồi nhớ trong trình duyệt
    token = prompt('Sync token:') || '';
    res = await post(token);
    if (res.ok) localStorage.setItem('syncToken', token);
  }
  return res.json();
}
