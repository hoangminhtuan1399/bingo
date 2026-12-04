// Lấy kết quả theo nguồn đang chọn ở dropdown: online (API Vietlott, gọi từ máy người dùng) hoặc offline (backend DB)
async function fetchDraws() {
  const offline = document.querySelector('#source').value === 'offline';
  const res = offline ? await fetchBackend(fetchOffUrl) : await fetch(fetchUrl, fetchOptions);
  return (await res.json()).gbingoDraws;
}

async function handleGetTotal() {
  const results = await fetchDraws();
  const counts = { newest: results[results.length - 1], ...countTotal(getValues(), results) };
  console.log(counts);
  displayResult(counts);
}

async function handleGetTriple() {
  const results = await fetchDraws();
  const counts = { newest: results[results.length - 1], ...countTriple(getValues(), results) };
  console.log(counts);
  displayResult(counts);
}

async function handleGetIndexStatistic() {
  const results = await fetchDraws();
  const counts = { newest: results[results.length - 1], ...countIndex(getValues(), results) };
  console.log(counts);
  displayResult(counts);
}

// Lấy kết quả online (gọi từ máy người dùng vì Vietlott chặn IP ngoài VN) rồi gửi backend thêm kì mới vào DB
async function handleSyncOnline() {
  try {
    displayResult(await syncOnline());
  } catch (e) {
    console.error(e);
    displayResult({ error: e.message });
  }
}

// Các bảng "Gần đây" (tổng, hoa, đôi): mỗi hàng một mục, các cột là count của 10 lần xuất hiện gần nhất, mới → cũ.
// Count lớn hơn trung bình lý thuyết của mục thì in đậm.
const RECENT_LIMIT = 10;

// Giá trị nổi bật thì in đậm, còn lại màu xám để tạo tương phản
const emphasis = (on) => (on ? 'font-weight:bold' : 'color:#888');

function renderRecentTable(label, rows) {
  const minWindow = readStreakWindow();
  const minFloor = readMinFloor();
  const head = Array.from({ length: RECENT_LIMIT }, (_, i) => `<th>${i === 0 ? 'Mới nhất' : i + 1}</th>`).join('');
  const body = rows.map((r) => {
    const cells = Array.from({ length: RECENT_LIMIT }, (_, i) => {
      const c = r.counts[i];
      return c ? `<td title="${c.winningResult} - ${c.drawAt || ''}" style="${emphasis(c.count > r.mean)}">${c.count}</td>` : '<td></td>';
    }).join('');
    const s = streakStat(r.all, minWindow, minFloor);
    const last = s ? `<td title="min (${minWindow} count gần nhất) = ${s.min}, x = ${s.x.toFixed(4)}, y = ${s.y} → 1-(1-x)^(y+1)">${s.prob.toFixed(4)}</td>` : '<td></td>';
    const waitingBold = r.waiting !== null && s && r.waiting < s.min;
    // (min - đang chờ)/z: in đậm khi đang chờ < min và (min - đang chờ)/z <= hệ số × (1 - (1-x)^(y+1))
    const ratio = s && r.waiting !== null ? (s.min - r.waiting) / r.z : null;
    const ratioBold = ratio !== null && waitingBold && ratio <= s.prob * readMinFactor();
    const ratioCell = ratio !== null ? `<td title="min = ${s.min}, đang chờ = ${r.waiting}, z = ${r.z}" style="${emphasis(ratioBold)}">${ratio.toFixed(4)}</td>` : '<td></td>';
    return `<tr><th title="TB lý thuyết: ${+r.mean.toFixed(2)}">${r.key}</th><td style="${emphasis(waitingBold)}">${r.waiting === null ? '' : r.waiting}</td>${cells}${last}${ratioCell}</tr>`;
  }).join('');
  return `<table class="hit-table" cellpadding="3" style="border-collapse:collapse;font:12px sans-serif;margin-top:8px"><tbody>
      <tr><th>${label}</th><th>Đang chờ</th>${head}<th>1-(1-x)^(y+1)</th><th>(min-đang chờ)/z</th></tr>${body}</tbody></table>`;
}

// Số count gần nhất dùng để lấy min (ô "Số count lấy min", mặc định 10; ô trống/không hợp lệ → 10)
function readStreakWindow() {
  const el = document.querySelector('#streak-window');
  const v = el ? parseInt(el.value) : NaN;
  return v > 0 ? v : 10;
}

// Min chỉ xét các count >= giá trị này (ô "Min tối thiểu", mặc định 1 = chấp nhận min = 1; ô trống/không hợp lệ → 1)
function readMinFloor() {
  const el = document.querySelector('#min-floor');
  const v = el ? parseInt(el.value) : NaN;
  return v > 0 ? v : 1;
}

// Hệ số nhân với 1-(1-x)^(y+1) trong điều kiện in đậm min/z (ô "Hệ số min/z", mặc định 0.6; ô trống/không hợp lệ → 0.6)
function readMinFactor() {
  const el = document.querySelector('#min-factor');
  const v = el ? parseFloat(el.value) : NaN;
  return Number.isNaN(v) ? 0.6 : v;
}

// Giữ dữ liệu các bảng Gần đây đã tải để đổi hệ số thì vẽ lại ngay, không phải tải lại
let lastRecent = null;

function drawRecent() {
  if (!lastRecent) return;
  document.querySelector('#recent-totals').innerHTML =
    renderRecentTable('Tổng', lastRecent.totals)
    + renderRecentTable('Hoa', lastRecent.triples)
    + renderRecentTable('Đôi', lastRecent.doubles);
}

async function handleRecent() {
  const results = await fetchDraws();
  lastRecent = {
    totals: recentTotalCounts(results, RECENT_LIMIT),
    triples: recentTripleCounts(results, RECENT_LIMIT),
    doubles: recentDoubleCounts(results, RECENT_LIMIT)
  };
  drawRecent();
}

(function initRecentInputs() {
  ['#min-factor', '#streak-window', '#min-floor'].forEach((sel) => {
    const el = document.querySelector(sel);
    if (el) el.addEventListener('input', drawRecent);
  });
})();

// Chạy handler fetch với trạng thái loading: khóa mọi nút fetch, nút được bấm hiện "Đang tải…" đến khi xong (kể cả khi lỗi)
async function runWithLoading(btn, handler) {
  const buttons = document.querySelectorAll('button[data-fetch]');
  const label = btn.textContent;
  buttons.forEach((b) => { b.disabled = true; });
  btn.textContent = 'Đang tải…';
  btn.setAttribute('aria-busy', 'true');
  try {
    await handler();
  } catch (e) {
    console.error(e);
    displayResult({ error: e.message });
  } finally {
    btn.textContent = label;
    btn.removeAttribute('aria-busy');
    buttons.forEach((b) => { b.disabled = false; });
  }
}

function getValues() {
  if (!document.querySelector('#check-value').value) return [];
  return document.querySelector('#check-value').value.split(' ').map((item) => parseInt(item));
}

function displayResult(result) {
  const element = document.querySelector('#result');
  const best = findBestRanges(result);
  // JSON giữ nguyên kết quả count (không chèn best range, best range hiện ở bảng riêng)
  element.innerHTML = JSON.stringify(result, null, 2);
  drawChart(result, best);
  drawBestRanges(best);
  lastResult = result;
  drawDividerStats(result);
  drawHitList(result);
}

// Tỉ lệ các lần trúng rơi vào từng khoảng giữa các divider: ≤ d1, (d1, d2], …, > dn
// (mỗi chuỗi một dòng, thêm dòng gộp nếu có nhiều chuỗi). Cần ít nhất một divider hợp lệ.
let lastResult = null;

function readDividers() {
  const values = [...document.querySelectorAll('.divider-input')].map((el) => parseFloat(el.value)).filter((v) => !Number.isNaN(v));
  return [...new Set(values)].sort((x, y) => x - y);
}

function drawDividerStats(result) {
  const box = document.querySelector('#divider-stats');
  if (!box) return;
  const dividers = readDividers();
  const series = result
    ? extractSeries(result).map((s) => ({ name: s.name, counts: hitsOf(s).map((p) => p.y) })).filter((s) => s.counts.length)
    : [];
  if (!dividers.length || !series.length) {
    box.innerHTML = '';
    return;
  }
  if (series.length > 1) series.push({ name: 'tất cả', counts: series.flatMap((s) => s.counts) });
  const labels = dividers.map((d, i) => (i === 0 ? `≤ ${d}` : `> ${dividers[i - 1]} và ≤ ${d}`));
  labels.push(`> ${dividers[dividers.length - 1]}`);
  const pct = (n, total) => `${((n / total) * 100).toFixed(2)}%`;
  const rows = series.map((s) => {
    const bins = new Array(labels.length).fill(0);
    s.counts.forEach((c) => { bins[dividers.filter((d) => c > d).length]++; });
    const total = s.counts.length;
    return `<tr><th>${s.name}</th><td>${total}</td>${bins.map((n) => `<td>${n} (${pct(n, total)})</td>`).join('')}</tr>`;
  });
  box.innerHTML = `<table class="hit-table"><tbody>`
    + `<tr><th></th><th>Số lần trúng</th>${labels.map((l) => `<th>${l.replace(/>/g, '&gt;')}</th>`).join('')}</tr>`
    + rows.join('') + `</tbody></table>`;
}

function addDividerInput() {
  const item = document.createElement('span');
  item.className = 'divider-item';
  item.innerHTML = '<input type="text" class="divider-input" /><button type="button" class="divider-remove" title="Xóa divider">×</button>';
  document.querySelector('#dividers').appendChild(item);
  item.querySelector('input').focus();
}

// Gõ divider thì cập nhật bảng ngay trên kết quả đã tải; nút × xóa ô (luôn giữ lại ít nhất một ô)
(function initDividers() {
  const box = document.querySelector('#dividers');
  const add = document.querySelector('#add-divider');
  if (!box || !add) return;
  add.addEventListener('click', addDividerInput);
  box.addEventListener('input', () => drawDividerStats(lastResult));
  box.addEventListener('click', (e) => {
    const btn = e.target.closest && e.target.closest('.divider-remove');
    if (!btn) return;
    const items = box.querySelectorAll('.divider-item');
    if (items.length > 1) btn.parentElement.remove();
    else box.querySelector('.divider-input').value = '';
    drawDividerStats(lastResult);
  });
})();

function readRangeInputs() {
  return {
    width: parseInt(document.querySelector('#range').value),
    maxRange: parseInt(document.querySelector('#max-range').value)
  };
}

// Các lần trúng (có kết quả) của một chuỗi, theo thứ tự thời gian
const hitsOf = (s) => s.points.filter((p) => p.winningResult !== undefined);

function findBestRanges(result) {
  const { width, maxRange } = readRangeInputs();
  if (!(width > 0)) return null;
  const series = extractSeries(result).filter((s) => s.points.length);
  if (!series.length) return null;
  const best = series.map((s) => ({ name: s.name, list: rankRanges(hitsOf(s).map((p) => p.y), width, maxRange) }));
  return best.some((b) => b.list.length) ? best : null;
}

// Vẽ bảng top 10 khoảng, bấm tiêu đề cột để sort (lần đầu cao → thấp, bấm lại đảo chiều).
// lists: [{ name, list }]; extra (tuỳ chọn): cột thêm cuối bảng { label, cell(row) }, không sort được.
function renderBestTables(container, lists, extra) {
  const TOP = 10;
  const columns = [
    { key: 'min', label: 'Khoảng', cell: (r) => `${r.min}–${r.max}` },
    { key: 'hits', label: 'Trúng trong khoảng', cell: (r) => `${r.hits}/${r.total}` },
    { key: 'before', label: 'Ra trước khoảng', cell: (r) => r.before },
    { key: 'longestOut', label: 'Chuỗi ngoài dài nhất', cell: (r) => r.longestOut },
    { key: 'meanOut', label: 'TB chuỗi ngoài', cell: (r) => r.meanOut },
    { key: 'currentOut', label: 'Đang chờ', cell: (r) => r.currentOut },
    { key: 'waitRatio', label: 'Đang chờ / dài nhất', cell: (r) => r.waitRatio },
    { key: 'score', label: 'Điểm xếp hạng', cell: (r) => r.score },
    { key: 'waitScore', label: 'Chờ/Dài nhất × Điểm × 10000', cell: (r) => r.waitScore }
  ];
  if (extra) columns.push({ key: null, label: extra.label, cell: extra.cell });
  const sortKeys = lists.map(() => 'score');
  const sortDirs = lists.map(() => -1); // -1: cao → thấp, 1: thấp → cao

  function render() {
    container.innerHTML = lists.map((b, bi) => {
      const key = sortKeys[bi];
      const dir = sortDirs[bi];
      // Sort trên bản sao để thứ tự gốc (hạng 1 theo điểm) dùng tô dải trên biểu đồ không bị đổi
      const rows = [...b.list].sort((x, y) => dir * (x[key] - y[key]) || y.score - x.score).slice(0, TOP);
      const head = columns.map((c) => c.key
        ? `<th data-s="${bi}" data-k="${c.key}" style="cursor:pointer">${c.label}${c.key === key ? (dir < 0 ? ' ▼' : ' ▲') : ''}</th>`
        : `<th>${c.label}</th>`).join('');
      const body = rows.map((r, i) => `<tr${i === 0 ? ' style="font-weight:bold"' : ''}>${columns.map((c) => `<td>${c.cell(r)}</td>`).join('')}</tr>`).join('');
      return `<div style="font:12px sans-serif;margin:8px 0 2px">Top ${rows.length}/${b.list.length} khoảng${lists.length > 1 ? ` — ${b.name}` : ''} (bấm tiêu đề cột để sort cao → thấp, bấm lại để đảo chiều)</div>
        <table border="1" cellpadding="3" style="border-collapse:collapse;font:12px sans-serif"><tr>${head}</tr>${body}</table>`;
    }).join('');
  }

  container.onclick = (e) => {
    const th = e.target.closest('th[data-k]');
    if (!th) return;
    e.stopPropagation(); // không để sự kiện lọt ra danh sách lần trúng bên ngoài
    const bi = +th.dataset.s;
    if (sortKeys[bi] === th.dataset.k) {
      sortDirs[bi] = -sortDirs[bi]; // bấm lại cùng cột → đảo chiều
    } else {
      sortKeys[bi] = th.dataset.k;
      sortDirs[bi] = -1; // cột mới luôn bắt đầu từ cao → thấp
    }
    render();
  };
  render();
}

function drawBestRanges(best) {
  const box = document.querySelector('#best-ranges');
  if (!box) return;
  if (!best) {
    box.innerHTML = '';
    box.onclick = null;
    return;
  }
  renderBestTables(box, best);
}

// ---- Danh sách lần trúng + nút "Phân tích" ----
// Phân tích một lần trúng: chạy lại bảng best range trên các lần trúng đứng trước nó (từ đầu đến kì ngay trước),
// kèm cột đối chiếu count thực tế của lần trúng đó với từng khoảng.
const HIT_PAGE = 50;
let hitListState = null; // { series, shown: [số dòng đang hiện mỗi chuỗi], open: 'si:hi' | null }

function drawHitList(result) {
  const box = document.querySelector('#hit-list');
  if (!box) return;
  const series = extractSeries(result).filter((s) => hitsOf(s).length);
  if (!series.length) {
    hitListState = null;
    box.innerHTML = '';
    box.onclick = null;
    return;
  }
  hitListState = { series, shown: series.map(() => HIT_PAGE), open: null };
  renderHitList(box);
  box.onclick = (e) => {
    const more = e.target.closest('button[data-more]');
    if (more) {
      hitListState.shown[+more.dataset.more] += HIT_PAGE;
      hitListState.open = null;
      renderHitList(box);
      return;
    }
    const btn = e.target.closest('button[data-a]');
    if (btn) toggleAnalysis(box, btn);
  };
}

function renderHitList(box) {
  const { series, shown } = hitListState;
  box.innerHTML = series.map((s, si) => {
    const hits = hitsOf(s);
    const latest = hits.map((p, hi) => ({ p, hi })).reverse().slice(0, shown[si]);
    const rows = latest.map(({ p, hi }) => `<tr><td>${hi + 1}</td><td>${p.winningResult}</td><td>${p.y}</td><td>${p.drawAt || ''}</td>
      <td><button type="button" data-a="${si}:${hi}">Phân tích</button></td></tr>`).join('');
    const more = hits.length > shown[si]
      ? `<button type="button" data-more="${si}" style="margin-top:4px">Hiện thêm ${HIT_PAGE} (${shown[si]}/${hits.length})</button>` : '';
    return `<div style="font:12px sans-serif;margin:8px 0 2px">Các lần trúng${series.length > 1 ? ` — ${s.name}` : ''}</div>
      <table class="hit-table" cellpadding="3" style="border-collapse:collapse;font:12px sans-serif">
        <tr><th>#</th><th>Kết quả</th><th>Count</th><th>Giờ quay</th><th></th></tr>${rows}
      </table>${more}`;
  }).join('');
}

function toggleAnalysis(box, btn) {
  const state = hitListState;
  const key = btn.dataset.a;
  const row = btn.closest('tr');
  // Chỉ mở một bảng tại một thời điểm: đóng bảng đang mở trước
  box.querySelectorAll('tr.analysis').forEach((tr) => tr.remove());
  box.querySelectorAll('button[data-a]').forEach((b) => { b.textContent = 'Phân tích'; });
  if (state.open === key) {
    state.open = null;
    return;
  }
  state.open = key;
  btn.textContent = 'Đóng';

  const [si, hi] = key.split(':').map(Number);
  const hit = hitsOf(state.series[si])[hi];
  const cols = row.children.length;
  const detail = document.createElement('tr');
  detail.className = 'analysis';
  const cell = document.createElement('td');
  cell.colSpan = cols;
  detail.appendChild(cell);
  row.after(detail);

  const { width, maxRange } = readRangeInputs();
  if (!(width > 0)) {
    cell.textContent = 'Nhập Range để phân tích.';
    return;
  }
  const prior = hitsOf(state.series[si]).slice(0, hi).map((p) => p.y);
  if (!prior.length) {
    cell.textContent = 'Chưa có dữ liệu trước lần trúng này.';
    return;
  }
  const list = rankRanges(prior, width, maxRange);
  if (!list.length) {
    cell.textContent = 'Không có khoảng phù hợp.';
    return;
  }
  // Đối chiếu count thực tế của lần trúng này với từng khoảng
  const verdict = (r) => (hit.y > r.max ? '✘ ngoài khoảng' : hit.y >= r.min ? '✔ trong khoảng' : '– ra trước khoảng');
  const top = list[0];
  const head = document.createElement('div');
  head.style.cssText = 'font:12px sans-serif;margin:4px 0';
  head.textContent = `Phân tích lần trúng #${hi + 1} (kết quả ${hit.winningResult}, count ${hit.y}) — dữ liệu ${prior.length} lần trúng trước đó. `
    + `Khoảng hạng 1: ${top.min}–${top.max} → ${verdict(top)}.`;
  const tables = document.createElement('div');
  cell.append(head, tables);
  renderBestTables(tables, [{ name: state.series[si].name, list }], { label: `Count thực tế (${hit.y})`, cell: verdict });
}

// Biểu đồ mặc định ẩn, bấm nút để bật/tắt (vẫn được vẽ sẵn khi ẩn)
function handleToggleChart() {
  const box = document.querySelector('#chart');
  box.hidden = !box.hidden;
  document.querySelector('#chart-toggle').textContent = box.hidden ? 'Hiện biểu đồ' : 'Ẩn biểu đồ';
}

// Danh sách lần trúng mặc định ẩn, bấm nút để bật/tắt (vẫn được vẽ sẵn khi ẩn)
function handleToggleHitList() {
  const box = document.querySelector('#hit-list');
  box.hidden = !box.hidden;
  document.querySelector('#hit-list-toggle').textContent = box.hidden ? 'Hiện danh sách lần trúng' : 'Ẩn danh sách lần trúng';
}

// Lấy các chuỗi count (theo thứ tự thời gian, cũ → mới) từ kết quả countTotal/countTriple/countIndex
function extractSeries(result) {
  if (!result || typeof result !== 'object') return [];
  const toSeries = (name, items) => {
    const list = items.filter((it) => it && typeof it.count === 'number').reverse();
    const stat = items.find((it) => it && typeof it.mean === 'number');
    return {
      name,
      mean: stat ? stat.mean : null,
      points: list.map((it) => ({ y: it.count, index: it.index, winningResult: it.winningResult, drawAt: it.drawAt }))
    };
  };

  const weekKeys = Object.keys(result).filter((k) => /^week_\d+$/.test(k));
  if (weekKeys.length) {
    // week_0 → week_N đang xếp từ mới đến cũ
    const items = weekKeys.sort((a, b) => parseInt(a.slice(5)) - parseInt(b.slice(5))).flatMap((k) => result[k]);
    return [toSeries('count', items)];
  }
  if (Array.isArray(result[0]) && Array.isArray(result[1]) && Array.isArray(result[2])) {
    return [0, 1, 2].map((i) => toSeries(`vị trí ${i + 1}`, result[i]));
  }
  return [];
}

// Biểu đồ có zoom: lăn chuột = zoom tại con trỏ, kéo = di chuyển, nhấp đôi / nút ⟲ = reset, pinch trên cảm ứng
function drawChart(result, best) {
  const box = document.querySelector('#chart');
  if (!box) return;
  const series = extractSeries(result).filter((s) => s.points.length);
  if (!series.length) {
    box.innerHTML = '';
    return;
  }

  const colors = ['#1e40af', '#dc2626', '#16a34a'];
  const W = 1200, H = 280, L = 40, R = 12, T = 12, B = 28;
  const plotW = W - L - R;
  const n = Math.max(...series.map((s) => s.points.length));
  const minSpan = Math.min(n - 1, 10) || 1;
  const view = { start: 0, end: Math.max(n - 1, 1) };

  box.innerHTML = '';
  const bar = document.createElement('div');
  bar.style.cssText = 'font:12px sans-serif;display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:4px';
  const legend = series.length > 1
    ? series.map((s, i) => `<span style="color:${colors[i % colors.length]};margin-right:6px">● ${s.name}</span>`).join('')
    : '';
  bar.innerHTML = `${legend}<button type="button" data-z="in">＋</button><button type="button" data-z="out">－</button><button type="button" data-z="reset">⟲</button><span data-role="range" style="color:#666"></span>`;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('width', '100%');
  svg.style.cssText = `max-width:${W}px;font:11px sans-serif;display:block;touch-action:pan-y;user-select:none;cursor:grab`;
  box.append(bar, svg);
  const rangeLabel = bar.querySelector('[data-role=range]');

  function render() {
    const i0 = Math.max(0, Math.floor(view.start));
    const i1 = Math.min(n - 1, Math.ceil(view.end));
    const span = view.end - view.start;
    let maxY = 0;
    series.forEach((s) => {
      for (let i = i0; i <= i1 && i < s.points.length; i++) maxY = Math.max(maxY, s.points[i].y);
      if (s.mean !== null) maxY = Math.max(maxY, s.mean);
    });
    const step = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((s) => maxY / s <= 6) || 1000;
    const top = Math.max(Math.ceil(maxY / step) * step, step);
    const x = (i) => L + ((i - view.start) / span) * plotW;
    const y = (v) => T + (1 - v / top) * (H - T - B);

    let out = `<defs><clipPath id="chart-clip"><rect x="${L}" y="${T}" width="${plotW}" height="${H - T - B}" /></clipPath></defs>`;
    for (let v = 0; v <= top; v += step) {
      out += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#999" stroke-opacity="0.25" />`;
      out += `<text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" fill="#666">${v}</text>`;
    }
    out += `<text x="${L}" y="${H - 8}" fill="#666">#${i0 + 1}</text>`;
    out += `<text x="${W - R}" y="${H - 8}" text-anchor="end" fill="#666">#${i1 + 1} / ${n}</text>`;

    out += '<g clip-path="url(#chart-clip)">';
    const showDots = i1 - i0 <= 300;
    series.forEach((s, si) => {
      const color = colors[si % colors.length];
      // Dải khoảng min-max tốt nhất (hạng 1)
      const bandSrc = best && best.find((b) => b.name === s.name);
      const band = bandSrc && bandSrc.list[0];
      if (band) {
        out += `<rect x="${L}" y="${y(band.max + 0.5)}" width="${plotW}" height="${y(band.min - 0.5) - y(band.max + 0.5)}" fill="${color}" fill-opacity="0.12"><title>Khoảng tốt nhất ${band.min}–${band.max}</title></rect>`;
      }
      if (s.mean !== null) {
        out += `<line x1="${L}" x2="${W - R}" y1="${y(s.mean)}" y2="${y(s.mean)}" stroke="${color}" stroke-dasharray="4 4" stroke-opacity="0.6" />`;
      }
      const a = Math.max(0, i0 - 1), b = Math.min(s.points.length - 1, i1 + 1);
      const pts = [];
      for (let i = a; i <= b; i++) pts.push(`${x(i)},${y(s.points[i].y)}`);
      out += `<polyline fill="none" stroke="${color}" stroke-width="1.5" stroke-linejoin="round" points="${pts.join(' ')}" />`;
      if (showDots) {
        for (let i = a; i <= b; i++) {
          const p = s.points[i];
          const open = p.winningResult === undefined; // điểm cuối chưa ra kết quả (đang chạy) vẽ rỗng
          const tip = `${s.name}: ${p.y}${open ? ' (đang chạy)' : ` (kết quả ${p.winningResult})`}${p.drawAt ? ` - ${p.drawAt}` : ''}`;
          out += `<circle cx="${x(i)}" cy="${y(p.y)}" r="3" fill="${open ? '#fff' : color}" stroke="${color}"><title>${tip}</title></circle>`;
        }
      }
    });
    out += '</g>';
    svg.innerHTML = out;
    rangeLabel.textContent = `${i1 - i0 + 1}/${n} điểm`;
  }

  function clampView(start, span) {
    span = Math.min(Math.max(span, minSpan), Math.max(n - 1, 1));
    start = Math.min(Math.max(start, 0), Math.max(n - 1, 1) - span);
    view.start = start;
    view.end = start + span;
  }
  // frac: vị trí con trỏ trong vùng vẽ (0..1) được giữ cố định khi zoom
  function zoom(factor, frac) {
    const span = view.end - view.start;
    const anchor = view.start + frac * span;
    const newSpan = span * factor;
    clampView(anchor - frac * newSpan, newSpan);
    render();
  }
  const fracOf = (clientX) => {
    const rect = svg.getBoundingClientRect();
    return Math.min(Math.max(((clientX - rect.left) / rect.width * W - L) / plotW, 0), 1);
  };

  bar.addEventListener('click', (e) => {
    const z = e.target.dataset && e.target.dataset.z;
    if (z === 'in') zoom(0.5, 0.5);
    else if (z === 'out') zoom(2, 0.5);
    else if (z === 'reset') { clampView(0, n); render(); }
  });
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoom(e.deltaY < 0 ? 0.8 : 1.25, fracOf(e.clientX));
  }, { passive: false });
  svg.addEventListener('dblclick', () => { clampView(0, n); render(); });

  const pointers = new Map();
  let pinchDist = 0;
  svg.addEventListener('pointerdown', (e) => {
    svg.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX });
    if (pointers.size === 2) pinchDist = Math.abs([...pointers.values()][0].x - [...pointers.values()][1].x);
    svg.style.cursor = 'grabbing';
  });
  svg.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    if (pointers.size === 1) {
      const rect = svg.getBoundingClientRect();
      const span = view.end - view.start;
      const dx = e.clientX - p.x;
      clampView(view.start - (dx / rect.width * W / plotW) * span, span);
      p.x = e.clientX;
      render();
    } else if (pointers.size === 2) {
      p.x = e.clientX;
      const [a, b] = [...pointers.values()];
      const dist = Math.abs(a.x - b.x);
      if (pinchDist > 0 && dist > 0) zoom(pinchDist / dist, fracOf((a.x + b.x) / 2));
      pinchDist = dist;
    }
  });
  const release = (e) => {
    pointers.delete(e.pointerId);
    pinchDist = 0;
    if (!pointers.size) svg.style.cursor = 'grab';
  };
  svg.addEventListener('pointerup', release);
  svg.addEventListener('pointercancel', release);

  render();
}

function urlBase64ToUint8Array(base64) {
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function postJson(path, body) {
  return fetch(`${WORKER_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.error('[sw] register failed:', e));
}

async function refreshSubscribeUi() {
  const btn = document.querySelector('#subscribe-btn');
  const status = document.querySelector('#subscribe-status');
  if (!pushSupported) {
    status.textContent = 'Trình duyệt không hỗ trợ push (iOS: cần Add to Home Screen từ Safari, rồi mở app từ icon)';
    return;
  }
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  btn.textContent = sub ? 'Unsubscribe' : 'Subscribe';
  status.textContent = sub ? 'Đang subscribe: sẽ báo khi có hoa, kể cả khi đóng app' : '';
}

async function handleToggleSubscribe() {
  const status = document.querySelector('#subscribe-status');
  if (!pushSupported) return refreshSubscribeUi();

  // Phải gọi ngay trong user gesture (iOS rất nghiêm ngặt việc này)
  const permissionPromise = Notification.permission === 'default'
    ? Notification.requestPermission()
    : Promise.resolve(Notification.permission);

  try {
    const reg = await navigator.serviceWorker.ready;
    const existing = await reg.pushManager.getSubscription();

    if (existing) {
      await postJson('/unsubscribe', { endpoint: existing.endpoint });
      await existing.unsubscribe();
      return refreshSubscribeUi();
    }

    const permission = await permissionPromise;
    if (permission !== 'granted') {
      status.textContent = `Quyền thông báo: ${permission}. Hãy cho phép thông báo cho trang này`;
      return;
    }

    const publicKey = await (await fetch(`${WORKER_URL}/vapid-public-key`)).text();
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey)
    });
    const res = await postJson('/subscribe', sub.toJSON());
    if (!res.ok) throw new Error(`subscribe failed: ${res.status}`);

    // Noti xác nhận
    const draw = await fetchLatestDraw();
    await reg.showNotification('Đã subscribe', {
      body: formatDrawNotification(draw),
      icon: 'icon-192.png'
    });
    await refreshSubscribeUi();
  } catch (e) {
    console.error(e);
    status.textContent = `Lỗi: ${e.message}`;
  }
}

refreshSubscribeUi();
