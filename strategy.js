const HOA_PAYOUT = 120;
const BET_UNIT = 10000;
const HOAS = [1, 2, 3, 4, 5, 6];

let simulation = null;

// Mức cược nhỏ nhất (bội số BET_UNIT) sao cho nếu trúng thì bù được cost + chính tiền cược
// VD: cost = 1.200.000 => 120 * buy >= 1.200.000 + buy => buy = 20.000
// Không thấp hơn baseBet (cược ban đầu)
// Cost chung: kì đặt `count` suất cược thì 120 * buy >= cost + count * buy
function getBuy(cost, baseBet, count = 1) {
  const units = Math.ceil(cost / (HOA_PAYOUT - count) / BET_UNIT);
  return Math.max(baseBet, units * BET_UNIT);
}

// Hoa trong Value (trống = cả 6 hoa) tính chung thành 1 chuỗi count. Count = số kì kể từ lần hoa trước (kì ngay sau hoa = 1).
// Mỗi lần hoa xuất hiện: tính lại best range trên toàn bộ lịch sử tới lúc đó, lấy hạng 1 của 3 tiêu chí
// (Đang chờ / dài nhất, Điểm xếp hạng, Chờ/Dài nhất × Điểm xếp hạng), giao 3 khoảng. Có tập số chung [a, b] thì
// cược các hoa trong Value ở các kì i+a … i+b (i = kì vừa ra hoa); không có tập chung thì bỏ qua, chờ hoa tiếp theo.
// Quá b mà chưa ra hoa thì dừng cược, chờ hoa tiếp theo.
function createRangePlanner({ values, width, maxRange, minHits, criteria }) {
  const counts = [];
  let lastHit = -1;
  let active = null; // { min, max }: khoảng chung đang áp dụng cho đến hoa tiếp theo
  const history = []; // mỗi lần hoa xuất hiện: kết quả tính lại best range

  // Hạng 1 theo một tiêu chí (giảm dần), hòa thì xét điểm xếp hạng, giống bảng best range ở trang index
  const topBy = (list, key) => list.reduce((best, r) => (r[key] - best[key] || r.score - best.score) > 0 ? r : best);

  return {
    // Trả về { hoa: count } cho các hoa cần cược ở kì index
    targets(index) {
      const targets = {};
      if (!active) return targets;
      const gap = index - lastHit;
      if (gap >= active.min && gap <= active.max) values.forEach((h) => { targets[h] = gap; });
      return targets;
    },
    update(index, hoa) {
      if (hoa === null || !values.includes(hoa)) return;
      counts.push(index - lastHit);
      lastHit = index;
      active = null;
      const entry = { index, hoa, hits: counts.length, ranges: null, common: null, note: '' };
      history.push(entry);
      if (counts.length < minHits) {
        entry.note = `Chưa đủ lịch sử (${counts.length}/${minHits} hoa)`;
        return;
      }
      const list = rankRanges(counts, width, maxRange);
      if (!list.length) {
        entry.note = 'Không có khoảng phù hợp';
        return;
      }
      const picks = { ratio: topBy(list, 'waitRatio'), score: topBy(list, 'score'), combo: topBy(list, 'waitScore') };
      entry.ranges = Object.fromEntries(Object.entries(picks).map(([k, r]) => [k, { min: r.min, max: r.max }]));
      // Chỉ giao các khoảng của tiêu chí được tick
      const chosen = criteria.map((k) => picks[k]);
      const min = Math.max(...chosen.map((r) => r.min));
      const max = Math.min(...chosen.map((r) => r.max));
      if (min > max) {
        entry.note = 'Không có tập số chung, bỏ qua';
        return;
      }
      entry.common = { min, max };
      active = entry.common;
    },
    history() {
      return history;
    }
  };
}

// "1 2 3" hoặc "1,2" => [1, 2, 3]; chỉ nhận hoa 1-6, trống/không hợp lệ = cả 6 hoa
function parseValues(text) {
  const values = [...new Set(text.split(/[\s,;]+/).map(Number).filter((n) => HOAS.includes(n)))];
  return values.length ? values : [...HOAS];
}

function simulate(draws, settings) {
  let { capital } = settings;
  const { mode, baseBet, selectedHoas, stopLoss, sharedCost } = settings;
  const planner = createRangePlanner(settings);
  // Cost chung: tất cả các hoa dùng chung cost[0]
  const cost = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  const costKey = (h) => (sharedCost ? 0 : h);
  const maxBet = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  let maxTotal = { total: 0, index: null };
  let minCapital = { capital, index: null };
  let bustIndex = null;
  const rows = [];
  const wins = [];
  const stopLosses = [];

  draws.forEach(({ winningResult, drawAt }, index) => {
    const hoa = getHoa(winningResult);
    const bets = {};
    const gaps = planner.targets(index);
    let total = 0;

    const multipliers = {};
    Object.keys(gaps).map(Number).filter((h) => selectedHoas.includes(h)).forEach((h) => {
      multipliers[h] = planner.multiplier ? planner.multiplier(h) : 1;
    });
    // Cost chung: mức cược phải bù được cost chung + toàn bộ tiền đặt kì này
    const count = sharedCost ? Object.values(multipliers).reduce((sum, m) => sum + m, 0) : 1;
    Object.entries(multipliers).forEach(([key, multiplier]) => {
      const h = parseInt(key);
      bets[h] = (mode === 'fixed' ? baseBet : getBuy(cost[costKey(h)], baseBet, count)) * multiplier;
      total += bets[h];
      if (bets[h] > maxBet[h]) maxBet[h] = bets[h];
    });

    if (total > maxTotal.total) maxTotal = { total, index };

    capital -= total;
    let payout = 0;
    if (sharedCost) {
      if (bets[hoa] !== undefined) {
        const buy = bets[hoa];
        payout = buy * HOA_PAYOUT;
        // Cost của lần trúng = cost chung + tiền đặt các hoa khác trong kì
        const winCost = cost[0] + total - buy;
        wins.push({ index, drawAt, winningResult, hoa, cost: winCost, buy, payout, benefit: payout - winCost - buy });
        cost[0] = 0;
      } else if (total) {
        cost[0] += total;
        if (stopLoss > 0 && cost[0] > stopLoss) {
          stopLosses.push({ index, drawAt, hoa: null, cost: cost[0] });
          cost[0] = 0;
        }
      }
    } else {
      Object.entries(bets).forEach(([key, buy]) => {
        const h = parseInt(key);
        if (h === hoa) {
          payout = buy * HOA_PAYOUT;
          const benefit = payout - cost[h] - buy;
          wins.push({ index, drawAt, winningResult, hoa: h, cost: cost[h], buy, payout, benefit });
          cost[h] = 0;
        } else {
          cost[h] += buy;
          if (stopLoss > 0 && cost[h] > stopLoss) {
            stopLosses.push({ index, drawAt, hoa: h, cost: cost[h] });
            cost[h] = 0;
          }
        }
      });
    }
    capital += payout;

    if (capital < minCapital.capital) minCapital = { capital, index };
    if (bustIndex === null && capital < 0) bustIndex = index;

    rows.push({ index, drawAt, winningResult, hoa, bets, gaps, total, payout, capital, cost: { ...cost } });

    planner.update(index, hoa);
  });

  const history = planner.history();
  return { rows, wins, stopLosses, maxBet, maxTotal, minCapital, bustIndex, history, finalCost: { ...cost } };
}

function readSettings() {
  const num = (id) => parseInt(document.getElementById(id).value);
  const values = parseValues(document.getElementById('value').value);
  return {
    capital: num('capital') || 0,
    values,
    selectedHoas: values,
    width: num('range'),
    maxRange: num('max-range'),
    minHits: num('min-hits') || 0,
    criteria: [...document.querySelectorAll('input[name="criteria"]:checked')].map((el) => el.value),
    mode: document.getElementById('mode').value,
    sharedCost: document.getElementById('cost-type').value === 'shared',
    stopLoss: num('stop-loss') || 0,
    // Làm tròn lên bội số BET_UNIT, tối thiểu 1 BET_UNIT
    baseBet: Math.max(1, Math.ceil((num('base-bet') || 0) / BET_UNIT)) * BET_UNIT
  };
}

// Chạy một thao tác fetch với trạng thái loading: khóa mọi nút fetch, nút được bấm hiện "Đang tải…" đến khi xong (kể cả khi lỗi)
async function withLoading(btn, task) {
  const status = document.getElementById('status');
  const buttons = document.querySelectorAll('button[data-fetch]');
  const label = btn.textContent;
  buttons.forEach((b) => { b.disabled = true; });
  btn.textContent = 'Đang tải…';
  try {
    await task();
  } catch (e) {
    console.error(e);
    status.textContent = `Lỗi: ${e.message}`;
  } finally {
    btn.textContent = label;
    buttons.forEach((b) => { b.disabled = false; });
  }
}

function runStrategy(source, btn) {
  return withLoading(btn, async () => {
    const status = document.getElementById('status');
    const settings = readSettings();
    if (!(settings.width > 0)) {
      status.textContent = 'Nhập Range (độ rộng khoảng) trước khi chạy';
      return;
    }
    if (!settings.criteria.length) {
      status.textContent = 'Tick ít nhất 1 tiêu chí range';
      return;
    }
    status.textContent = 'Đang tải dữ liệu...';
    const res = source === 'online' ? await fetch(fetchUrl, fetchOptions) : await fetchBackend(fetchOffUrl);
    const json = await res.json();
    const draws = json.gbingoDraws;
    status.textContent = 'Đang tính...';
    // Nhường trình duyệt vẽ trạng thái trước khi tính (chạy mô phỏng có thể mất vài giây)
    await new Promise((resolve) => setTimeout(resolve));
    simulation = { settings, draws, ...simulate(draws, settings) };
    status.textContent = `${draws.length} kì, từ ${formatDate(draws[0].drawAt)} đến ${formatDate(draws[draws.length - 1].drawAt)}`;
    renderAll();
  });
}

function runSync(btn) {
  return withLoading(btn, async () => {
    const status = document.getElementById('status');
    status.textContent = 'Đang sync...';
    status.textContent = `Sync: ${JSON.stringify(await syncOnline())}`;
  });
}

function formatMoney(value) {
  return Math.round(value).toLocaleString('vi-VN');
}

function formatDate(drawAt) {
  if (!drawAt) return '';
  const d = new Date(drawAt);
  const pad = (n) => n.toString().padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function signClass(value) {
  return value > 0 ? 'pos' : value < 0 ? 'neg' : '';
}

function renderAll() {
  renderSummary();
  renderChart();
  renderMaxTable();
  renderWinTable();
  renderHistory();
  renderDetail();
}

function renderSummary() {
  const { settings, rows, wins, stopLosses, maxTotal, minCapital, bustIndex, history } = simulation;
  const stopLossTotal = stopLosses.reduce((sum, s) => sum + s.cost, 0);
  const last = rows[rows.length - 1];
  const profit = last.capital - settings.capital;
  const totalBet = rows.reduce((sum, r) => sum + r.total, 0);
  const betDraws = rows.filter((r) => r.total > 0).length;
  const tiles = [
    ['Vốn cuối', formatMoney(last.capital), ''],
    ['Lãi / lỗ', formatMoney(profit), signClass(profit)],
    ['Vốn thấp nhất', formatMoney(minCapital.capital), minCapital.capital < settings.capital ? 'neg' : ''],
    ['Tổng tiền đã đặt', formatMoney(totalBet), ''],
    ['Số kì có đặt', `${betDraws} / ${rows.length}`, ''],
    ['Số lần trúng', wins.length, ''],
    ['Số lần cắt lỗ', settings.stopLoss > 0 ? `${stopLosses.length} (${formatMoney(stopLossTotal)})` : 'Tắt', stopLosses.length ? 'neg' : ''],
    ['Tổng lớn nhất 1 kì', formatMoney(maxTotal.total), ''],
    ['Cháy vốn', bustIndex === null ? 'Không' : `Kì #${bustIndex} (${formatDate(rows[bustIndex].drawAt)})`, bustIndex === null ? '' : 'neg']
  ];
  tiles.push(['Lần tính best range (có tập chung)', `${history.length} (${history.filter((h) => h.common).length})`, '']);
  document.getElementById('summary').innerHTML = tiles.map(([label, value, cls]) =>
    `<div class="tile"><div class="tile-label">${label}</div><div class="tile-value ${cls}">${value}</div></div>`
  ).join('');
}

function renderMaxTable() {
  const { maxBet, maxTotal, rows, finalCost, settings } = simulation;
  const head = HOAS.map((h) => `<th>Hoa ${h}</th>`).join('') + '<th>Tổng 1 kì</th>';
  const maxCells = HOAS.map((h) => `<td>${formatMoney(maxBet[h])}</td>`).join('') +
    `<td><b>${formatMoney(maxTotal.total)}</b>${maxTotal.index === null ? '' : `<div class="muted">kì #${maxTotal.index} · ${formatDate(rows[maxTotal.index].drawAt)}</div>`}</td>`;
  const costCells = settings.sharedCost
    ? `<td colspan="${HOAS.length}" class="muted">Cost chung</td><td>${formatMoney(finalCost[0])}</td>`
    : HOAS.map((h) => `<td>${formatMoney(finalCost[h])}</td>`).join('') + '<td></td>';
  document.getElementById('max-table').innerHTML =
    `<table><thead><tr><th></th>${head}</tr></thead><tbody>` +
    `<tr><th>Cược lớn nhất</th>${maxCells}</tr>` +
    `<tr><th>Cost hiện tại</th>${costCells}</tr>` +
    '</tbody></table>';
}

function renderWinTable() {
  const { wins } = simulation;
  if (!wins.length) {
    document.getElementById('win-table').innerHTML = '<p class="muted">Chưa có lần trúng nào</p>';
    return;
  }
  const body = wins.map((w) => `<tr>
    <td>#${w.index}</td><td>${formatDate(w.drawAt)}</td><td>${w.winningResult}</td><td>Hoa ${w.hoa}</td>
    <td>${formatMoney(w.cost)}</td><td>${formatMoney(w.buy)}</td><td>${formatMoney(w.payout)}</td>
    <td class="${signClass(w.benefit)}">${formatMoney(w.benefit)}</td></tr>`).join('');
  document.getElementById('win-table').innerHTML =
    '<table><thead><tr><th>Kì</th><th>Thời gian</th><th>Kết quả</th><th>Hoa</th><th>Cost</th><th>Cược</th><th>Trúng</th><th>Benefit</th></tr></thead>' +
    `<tbody>${body}</tbody></table>`;
}

function renderHistory() {
  const { history } = simulation;
  const el = document.getElementById('history-table');
  if (!history.length) {
    el.innerHTML = '<p class="muted">Chưa có lần hoa nào trong Value</p>';
    return;
  }
  const fmt = (r) => (r ? `${r.min}–${r.max}` : '');
  const body = history.slice().reverse().map((h) => `<tr class="${h.common ? 'hoa-row' : ''}">
    <td>#${h.index}</td><td>${formatDate(simulation.rows[h.index].drawAt)}</td><td>Hoa ${h.hoa}</td><td>${h.hits}</td>
    <td>${h.ranges ? fmt(h.ranges.ratio) : ''}</td><td>${h.ranges ? fmt(h.ranges.score) : ''}</td><td>${h.ranges ? fmt(h.ranges.combo) : ''}</td>
    <td>${h.common ? `<b>${fmt(h.common)}</b>` : `<span class="muted">${h.note}</span>`}</td></tr>`).join('');
  el.innerHTML =
    '<table><thead><tr><th>Kì</th><th>Thời gian</th><th>Hoa</th><th>Số hoa</th><th>Đang chờ / dài nhất</th><th>Điểm xếp hạng</th><th>Chờ/Dài × Điểm</th><th>Tập số chung</th></tr></thead>' +
    `<tbody>${body}</tbody></table>`;
}

function renderDetail() {
  return
  if (!simulation) return;
  const rows = simulation.rows.slice().reverse();
  const head = HOAS.map((h) => `<th>Hoa ${h}</th>`).join('');
  const body = rows.map((r) => {
    const cells = HOAS.map((h) => {
      const bet = r.bets[h];
      if (bet === undefined) return '<td class="muted">–</td>';
      const cls = r.hoa === h ? 'win' : '';
      return `<td class="${cls}">${formatMoney(bet)}<div class="muted">${r.gaps[h]} kì</div></td>`;
    }).join('');
    const net = r.payout - r.total;
    return `<tr class="${r.hoa !== null ? 'hoa-row' : ''}">
      <td>#${r.index}</td><td>${formatDate(r.drawAt)}</td><td>${r.winningResult}</td>${cells}
      <td>${r.total ? `<b>${formatMoney(r.total)}</b>` : ''}</td><td>${r.payout ? formatMoney(r.payout) : ''}</td>
      <td class="${signClass(net)}">${net ? formatMoney(net) : ''}</td><td>${formatMoney(r.capital)}</td></tr>`;
  }).join('');
  document.getElementById('detail-table').innerHTML =
    `<table><thead><tr><th>Kì</th><th>Thời gian</th><th>Kết quả</th>${head}<th>Tổng đặt</th><th>Trúng</th><th>+/−</th><th>Vốn</th></tr></thead>` +
    `<tbody>${body}</tbody></table>`;
}

function renderChart() {
  const { rows, settings } = simulation;
  const container = document.getElementById('chart');
  const W = Math.max(320, container.clientWidth || 1000), H = 280, pad = { l: 90, r: 16, t: 12, b: 28 };
  const values = rows.map((r) => r.capital);
  let min = Math.min(settings.capital, ...values);
  let max = Math.max(settings.capital, ...values);
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  min -= span * 0.05;
  max += span * 0.05;
  const x = (i) => pad.l + (rows.length === 1 ? 0 : (i / (rows.length - 1)) * (W - pad.l - pad.r));
  const y = (v) => pad.t + (1 - (v - min) / (max - min)) * (H - pad.t - pad.b);

  const ticks = [];
  for (let i = 0; i <= 4; i++) ticks.push(min + ((max - min) * i) / 4);
  const grid = ticks.map((v) =>
    `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" class="grid"/>` +
    `<text x="${pad.l - 8}" y="${y(v) + 4}" class="axis" text-anchor="end">${formatMoney(v)}</text>`
  ).join('');
  const baseline = `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(settings.capital)}" y2="${y(settings.capital)}" class="baseline"/>`;
  // Đường bậc thang: vốn giữ nguyên giữa các kì, chỉ đổi đúng tại kì có đặt / trúng
  const path = `M${x(0).toFixed(1)},${y(settings.capital).toFixed(1)}` +
    values.map((v, i) => `H${x(i).toFixed(1)}V${y(v).toFixed(1)}`).join('');
  const winDots = simulation.wins.map((w) =>
    `<circle cx="${x(w.index)}" cy="${y(rows[w.index].capital)}" r="4" class="win-dot"/>`).join('');
  const xLabels = [0, Math.floor((rows.length - 1) / 2), rows.length - 1].map((i, k) =>
    `<text x="${x(i)}" y="${H - 8}" class="axis" text-anchor="${['start', 'middle', 'end'][k]}">${formatDate(rows[i].drawAt)}</text>`
  ).join('');

  container.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Vốn qua từng kì">
      ${grid}${baseline}<path d="${path}" class="line"/>${winDots}${xLabels}
      <line class="cross" y1="${pad.t}" y2="${H - pad.b}" x1="0" x2="0" visibility="hidden"/>
      <rect x="${pad.l}" y="${pad.t}" width="${W - pad.l - pad.r}" height="${H - pad.t - pad.b}" fill="transparent" class="hit"/>
    </svg><div class="tooltip" hidden></div>`;

  const svg = container.querySelector('svg');
  const cross = svg.querySelector('.cross');
  const tooltip = container.querySelector('.tooltip');
  svg.querySelector('.hit').addEventListener('mousemove', (e) => {
    const rect = svg.getBoundingClientRect();
    const svgX = ((e.clientX - rect.left) / rect.width) * W;
    const i = Math.max(0, Math.min(rows.length - 1, Math.round(((svgX - pad.l) / (W - pad.l - pad.r)) * (rows.length - 1))));
    const r = rows[i];
    cross.setAttribute('x1', x(i));
    cross.setAttribute('x2', x(i));
    cross.setAttribute('visibility', 'visible');
    tooltip.hidden = false;
    tooltip.innerHTML = `<b>#${r.index}</b> · ${formatDate(r.drawAt)} · ${r.winningResult}<br>` +
      `Vốn: <b>${formatMoney(r.capital)}</b><br>Đặt: ${formatMoney(r.total)}${r.payout ? `<br>Trúng: ${formatMoney(r.payout)}` : ''}`;
    const left = (x(i) / W) * rect.width;
    tooltip.style.left = `${Math.min(left + 12, rect.width - tooltip.offsetWidth)}px`;
  });
  svg.querySelector('.hit').addEventListener('mouseleave', () => {
    cross.setAttribute('visibility', 'hidden');
    tooltip.hidden = true;
  });
}
