function getTotal(winningResult) {
    return parseInt(winningResult[0]) + parseInt(winningResult[1]) + parseInt(winningResult[2]);
}

function checkTriple(winningResult) {
    const stringResult = winningResult.toString();
    return stringResult[0] === stringResult[1] && stringResult[1] === stringResult[2];
}

function checkDouble(nums, winningResult) {
    const stringResult = winningResult.toString();
    let rs = false;
    nums.forEach((num) => {
        num = num.toString();
        if (
            (stringResult[0] === num && stringResult[1] === num) ||
            (stringResult[0] === num && stringResult[2] === num) ||
            (stringResult[1] === num && stringResult[2] === num)
        ) {
            rs = true;
        }
    });
    return rs;
}

function countTotal(totalArr, results) {
    const res = [];
    let count = 1;
    results.forEach(({ winningResult, drawAt }, index) => {
        const total = getTotal(winningResult);
        if (totalArr.includes(total)) {
            res.push({ winningResult, count, index, drawAt });
            count = 1;
        } else if (index === results.length - 1) {
            res.push({ count, index });
            count = 1;
        } else {
            count++;
        }
    });
    const arrayByRange = getResultsByRange(res.slice(0, res.length - 1));
    console.log(arrayByRange);
    res.push(getStandardDeviation(res));
    res.reverse();
    return getResultsByWeek(res);
}

// Với mỗi mục (keys: [{ key, mean, z }], z = hệ số trúng giải Vietlott: mua 10k trúng z × 10k): count (số kì từ lần ra trước đó) của `limit` lần xuất hiện gần nhất, mới → cũ (cùng cách tính count với countTotal),
// kèm `waiting` = số kì đang chờ kể từ lần ra gần nhất (giống chuỗi chưa ra kết quả ở cuối countTotal). Mục chưa từng ra: counts rỗng, waiting null.
// matches(winningResult, key): kết quả có thuộc mục này không. mean: count trung bình lý thuyết = 216 kết quả / số kết quả thuộc mục.
// `all` = mọi count của mục (cũ → mới) để giao diện tính min/x/y (streakStat) theo ô "Số count lấy min", độc lập với số cột hiển thị `limit`.
function recentCountsBy(results, limit, keys, matches) {
    return keys.map(({ key, mean, z }) => {
        const counts = [];
        let last = -1; // index lần ra gần nhất của mục này
        results.forEach(({ winningResult, drawAt }, index) => {
            if (!winningResult || !matches(String(winningResult), key)) return;
            counts.push({ count: index - last, winningResult, drawAt });
            last = index;
        });
        return { key, mean, z, waiting: last < 0 ? null : results.length - 1 - last, all: counts.slice(), counts: counts.reverse().slice(0, limit) };
    });
}

// counts: mọi count của mục, cũ → mới. min = nhỏ nhất trong `limit` count gần nhất, chỉ xét count >= floor
// (floor = "Min tối thiểu", mặc định 1 = xét mọi count; không count nào >= floor thì min = floor);
// x = tỉ lệ count <= min trong tất cả count; y = số count liên tiếp > min tính từ count <= min gần nhất đến nay;
// prob = 1 - (1 - x)^(y + 1). Chưa có count nào: null.
function streakStat(counts, limit, floor = 1) {
    if (!counts.length) return null;
    const eligible = counts.slice(-limit).map((c) => c.count).filter((c) => c >= floor);
    const min = eligible.length ? Math.min(...eligible) : floor;
    let below = 0;
    counts.forEach((c) => { if (c.count <= min) below++; });
    let y = 0;
    for (let i = counts.length - 1; i >= 0 && counts[i].count > min; i--) y++;
    const x = below / counts.length;
    return { min, x, y, prob: 1 - Math.pow(1 - x, y + 1) };
}

// Tổng 3..18 (VD tổng 10 có 27/216 tổ hợp → trung bình 8)
function recentTotalCounts(results, limit) {
    const keys = Object.keys(totalCombinations).map((t) => ({ key: +t, mean: 216 / totalCombinations[t], z: totalObject[t] }));
    return recentCountsBy(results, limit, keys, (r, total) => getTotal(r) === total);
}

// Hoa 1..6 (nnn): 1/216 → trung bình 216; thêm hàng "Chung" = bất kì hoa nào (6/216 → trung bình 36, z = 20)
function recentTripleCounts(results, limit) {
    const keys = [1, 2, 3, 4, 5, 6].map((n) => ({ key: n, mean: 216, z: 120 }));
    keys.push({ key: 'Chung', mean: 36, z: 20 });
    return recentCountsBy(results, limit, keys, (r, n) => (n === 'Chung' ? checkTriple(r) : r === String(n).repeat(3)));
}

// Đôi 1..6: tính như checkDouble/countDouble (có ít nhất 2 số n, gồm cả hoa nnn): 16/216 → trung bình 13.5
function recentDoubleCounts(results, limit) {
    const keys = [1, 2, 3, 4, 5, 6].map((n) => ({ key: n, mean: 216 / 16, z: 7.5 }));
    return recentCountsBy(results, limit, keys, (r, n) => checkDouble([n], r));
}

function countTriple(tripleArr, results) {
    const res = [];
    let count = 1;
    results.forEach(({ winningResult, drawAt }, index) => {
        const isTriple = checkTriple(winningResult);
        if (isTriple) {
            const num = parseInt(winningResult.toString()[0]);
            if (!tripleArr || !tripleArr.length || tripleArr.includes(num)) {
                res.push({ winningResult, count, index, drawAt });
                count = 1;
            } else {
                count++;
            }
        } else if (index === results.length - 1) {
            res.push({
                count,
                index,
            });
            count = 1;
        } else {
            count++;
        }
    });
    const arrayByRange = getResultsByRange(res.slice(0, res.length - 1));
    console.log(arrayByRange);
    res.push(getStandardDeviation(res));
    res.reverse();
    return getResultsByWeek(res);
}

function countDouble(nums, results) {
    const res = [];
    let count = 1;
    results.forEach(({ winningResult }, index) => {
        if (checkDouble(nums, winningResult)) {
            res.push({ winningResult, count, index });
            count = 1;
        } else if (index === results.length - 1) {
            res.push({ count, index });
            count = 1;
        } else {
            count++;
        }
    });
    return res;
}

function checkIndex(nums, winningResult) {
    const stringResult = winningResult.toString();
    let rs = false;
    nums.forEach((num) => {
        num = num.toString();
        if (
            (stringResult === num)
        ) {
            rs = true;
        }
    });
    return rs;
}

function countIndex(nums, results) {
    const res = {
        0: [],
        1: [],
        2: []
    }
    let counts = [1, 1, 1];
    results.forEach(({ winningResult, drawAt }, index) => {
        for (let i = 0; i < winningResult.length; i++) {
            if (checkIndex(nums, winningResult[i])) {
                res[i].push({ winningResult: winningResult, count: counts[i], index, drawAt });
                counts[i] = 1;
            } else if (index === results.length - 1) {
                res[i].push({
                    count: counts[i],
                    index,
                });
                counts[i] = 1;
            } else {
                counts[i]++;
            }
        }
    })
    res[0].push(getStandardDeviation(res[0]))
    res[0].reverse();
    res[1].push(getStandardDeviation(res[1]))
    res[1].reverse();
    res[2].push(getStandardDeviation(res[2]))
    res[2].reverse();
    return res;
}

function getStatisticAll(results) {
    const res = {
        trip_1: {
            double: countDouble(1, results),
            total: countTotal([3], results),
            triple: countTriple([], results),
        },
        trip_2: {
            double: countDouble(2, results),
            total: countTotal([6], results),
            triple: countTriple([], results),
        },
        trip_3: {
            double: countDouble(3, results),
            total: countTotal([9], results),
            triple: countTriple([], results),
        },
        trip_4: {
            double: countDouble(4, results),
            total: countTotal([12], results),
            triple: countTriple([], results),
        },
        trip_5: {
            double: countDouble(5, results),
            total: countTotal([15], results),
            triple: countTriple([], results),
        },
        trip_6: {
            double: countDouble(6, results),
            total: countTotal([18], results),
            triple: countTriple([], results),
        },
        total_4: {
            double_1: countDouble(1, results),
            total: countTotal([4], results),
        },
        total_17: {
            double_6: countDouble(6, results),
            total: countTotal([17], results),
        },
        total_5: {
            double_1: countDouble(1, results),
            double_2: countDouble(2, results),
            total: countTotal([5], results),
        },
        total_16: {
            double_6: countDouble(6, results),
            double_5: countDouble(5, results),
            total: countTotal([16], results),
        },
    };
    return res;
}

var totalCombinations = {
    3: 1,
    4: 3,
    5: 6,
    6: 10,
    7: 15,
    8: 21,
    9: 25,
    10: 27,
    11: 27,
    12: 25,
    13: 21,
    14: 15,
    15: 10,
    16: 6,
    17: 3,
    18: 1
};

function getStandardDeviation(arr) {
    const array = arr.filter((rs) => !!rs.winningResult).map((rs) => rs.count);
    const n = array.length;
    const mean = array.reduce((a, b) => a + b) / n;
    const sa = Math.sqrt(array.map((x) => Math.pow(x - mean, 2)).reduce((a, b) => a + b) / n);
    return {
        mean,
        sa,
    };
}

function getResultsByWeek(results) {
    let week = 0;
    let firstWeek = getWeekNumber(new Date(results[0].drawAt));
    const weekData = {
        week_0: [],
    };
    results.forEach((result, index) => {
        const { drawAt } = result;
        const date = new Date(drawAt);
        const weekDay = date.getDay();
        const weekOfMonth = getWeekNumber(date);
        if (weekOfMonth !== firstWeek) {
            week++;
            weekData[`week_${week}`] = [];
            firstWeek = weekOfMonth;
        }
        weekData[`week_${week}`].push({
            ...result,
            weekday: weekDay === 0 ? 8 : weekDay + 1
        });
    });

    return weekData;
}

function getWeekNumber(date) {
  const janFirst = new Date(date.getFullYear(), 0, 1);
  return Math.ceil((((date.getTime() - janFirst.getTime()) / 86400000) + janFirst.getDay() - 1) / 7);
}

function getResultsByRange(array) {
    const range = parseInt(document.getElementById('range').value || '10');
    const max_range = parseInt(document.getElementById('max-range').value || '0');
    const results = [];

    for (let i = 1; i <= max_range; i++) {
        const min = i;
        const max = i + range - 1;

        // Lọc các đối tượng trong array thỏa mãn điều kiện item.count >= min và item.count <= max
        const list = array.filter(item => item.count >= min && item.count <= max);

        // Tạo object và thêm vào mảng results
        results.push({ min, max, list });
    }

    return results;
}

var totalObject = {
    3: 120,
    4: 40,
    5: 20,
    6: 12,
    7: 8,
    8: 5.5,
    9: 4.7,
    10: 4.4,
    11: 4.4,
    12: 4.7,
    13: 5.5,
    14: 8,
    15: 12,
    16: 20,
    17: 40,
    18: 120
};

// Tìm khoảng [min, min+range-1] (range = ô Range) mà các lần trúng có count trong khoảng phân bố đều nhất:
// chuỗi liên tiếp các lần trúng có count NGOÀI khoảng càng ngắn càng tốt.
// Điểm xếp hạng = (hits / total) / (1 + TB chuỗi ngoài): tỉ lệ trúng cao, chuỗi ngoài thấp → điểm cao (0..1).
// Xếp hạng mặc định: điểm ↓, độ lệch chuẩn các chuỗi ngoài ↑, chuỗi ngoài dài nhất ↑. Trả về toàn bộ khoảng; bảng chỉ hiện top 10 và cho sort theo từng cột.
// Min quét từ 1; khoảng có max > Max Range thì bỏ (trống = không giới hạn, quét đến count lớn nhất).
// Chuỗi ngoài chỉ tính các lần trúng có count > max; count < min (ra trước khi tới khoảng) bị bỏ qua, không ngắt chuỗi.
// counts: mảng count của các lần trúng theo thứ tự thời gian (cũ → mới), chưa gồm chuỗi đang chờ.
function rankRanges(counts, width, maxRangeInput) {
  const maxMin = maxRangeInput > 0 ? maxRangeInput - width + 1 : Math.max(0, ...counts);
  const list = [];
  for (let min = 1; min <= maxMin; min++) {
    const max = min + width - 1;
    const streaks = []; // số lần trúng liên tiếp ngoài khoảng (count > max) giữa các lần trúng trong khoảng
    let run = 0, hits = 0, before = 0;
    counts.forEach((c) => {
      if (c > max) run++; // chờ qua hết khoảng mà chưa ra → tính là ngoài khoảng
      else if (c >= min) { streaks.push(run); run = 0; hits++; }
      else before++; // ra trước khi tới khoảng (count < min): chưa kịp vào khoảng nên không tính, không ngắt chuỗi
    });
    if (!hits) continue;
    const currentOut = run;
    streaks.push(run);
    const mean = streaks.reduce((a, b) => a + b, 0) / streaks.length;
    const std = Math.sqrt(streaks.reduce((a, b) => a + (b - mean) ** 2, 0) / streaks.length);
    const waitRatio = currentOut / Math.max(...streaks, 1);
    const score = (hits / counts.length) / (1 + mean);
    list.push({
      min, max, hits, before, total: counts.length,
      longestOut: Math.max(...streaks),
      meanOut: +mean.toFixed(2),
      stdOut: +std.toFixed(2),
      currentOut,
      waitRatio: +waitRatio.toFixed(3),
      score: +score.toFixed(4),
      waitScore: +(waitRatio * score * 10000).toFixed(2) // Đang chờ / Dài nhất × Điểm xếp hạng × 10000 (tính từ giá trị chưa làm tròn)
    });
  }
  list.sort((a, b) => b.score - a.score || a.stdOut - b.stdOut || a.longestOut - b.longestOut);
  return list;
}
