/* dish-greens: everything the page computes, in one place the tests can reach.
 * data.json is built by build.py; this file only reads it. UMD: the browser gets window.DG.
 */
(function () {
  const DAY = 86400000;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const utc = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
  const iso = (t) => new Date(t).toISOString().slice(0, 10);

  // A season runs Aug 1 of y to Jul 31 of y+1.
  const seasonY = (d) => (+d.slice(5, 7) >= 8 ? +d.slice(0, 4) : +d.slice(0, 4) - 1);
  const dayOfSeason = (d, y) => Math.round((utc(d) - Date.UTC(y, 7, 1)) / DAY);
  const addDays = (d, n) => iso(utc(d) + n * DAY);
  const fmt = (d) => `${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}`;
  const fmtY = (d) => `${fmt(d)}, ${d.slice(0, 4)}`;

  // Hill colour for an NDVI: summer gold to winter green, mixed in OKLab so the middle is an
  // olive rather than a muddy grey. lo/hi are the record's typical summer floor and winter peak.
  const GOLD = [196, 160, 82], GREEN = [62, 122, 58];
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const gam = (c) => { const v = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055; return Math.round(Math.min(1, Math.max(0, v)) * 255); };
  function toLab([r, g, b]) {
    [r, g, b] = [lin(r), lin(g), lin(b)];
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  }
  function fromLab([L, a, b]) {
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [gam(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
      gam(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
      gam(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
  }
  const LGOLD = toLab(GOLD), LGREEN = toLab(GREEN);
  function colour(v, lo = 0.28, hi = 0.75) {
    const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
    const c = fromLab(LGOLD.map((x, i) => x + (LGREEN[i] - x) * t));
    return '#' + c.map((x) => x.toString(16).padStart(2, '0')).join('');
  }

  // Every view in date order: the 16-day series, the 8-day quick look, then Sentinel-2 (build.py
  // keeps each one's views dated after the last of those before it, so they never overlap).
  const views = (data) => data.series.concat(data.quick || [], data.s2 || []);

  // One season's composites as [dayOfSeason, ndvi].
  const cells = (data, y) => views(data)
    .filter(([d]) => seasonY(d) === y).map(([d, v]) => [dayOfSeason(d, y), v]);

  const complete = (data) => data.seasons.filter((s) => s.greenup && s.soak);

  // Where the green-up should land once the season's rain since Aug 1 reached the record's
  // threshold on `from`: the middle half and the median of the record's lags after that day.
  // Not a weather forecast; only the hills' delay, measured out of sample at about +-3 weeks.
  const predict = (total, from) => ({
    soonest: addDays(from, total.lag_q1), likely: addDays(from, total.lag_median), latest: addDays(from, total.lag_q3)
  });

  // The season in progress, as of `today`.
  function current(data, today) {
    const y = seasonY(today);
    const row = data.seasons.find((s) => s.y === y) || { y, season: `${y}-${String((y + 1) % 100).padStart(2, '0')}`, soak: null, rain_to_date: 0 };
    const pts = views(data).filter(([d]) => seasonY(d) === y);
    const last = pts.length ? pts[pts.length - 1] : null;
    const thr = data.seasons.filter((s) => s.threshold).map((s) => s.threshold);
    const medThr = thr.length ? thr.slice().sort((a, b) => a - b)[thr.length >> 1] : 0.5;
    // The first view on or after Sep 15 at the threshold, as build.py dates a green-up. It used
    // to be the latest view, so each later green view moved the date on, and one dip under 0.52
    // took the green back and put the forecast up again.
    const first = pts.find(([d, v]) => d >= `${y}-09-15` && v >= medThr) || null;
    const greened = row.greenup || (first ? first[0] : null);
    const reached = row.total_day && row.total_day <= today ? row.total_day : null;
    // The season's dry level: the median view before the rain passed the threshold (3+ views),
    // so the card can say whether the latest reading has moved off it ("up from 0.30").
    const pre = reached ? pts.filter(([d]) => d < reached).map(([, v]) => v).sort((a, b) => a - b) : [];
    const dry = pre.length >= 3 ? pre[pre.length >> 1] : null;
    return { y, season: row.season, rain: row.rain_to_date || 0, reached, greened, first, last, threshold: medThr, dry,
      prediction: reached && !greened ? predict(data.total, reached) : null };
  }

  // Rain the page fetched itself for the days after the build (Open-Meteo archive, the same
  // source build.py reads). `days` is [[iso, mm], ...]. Days on or before data.rain_last are
  // already counted; the first missing value ends the top-up, so "as of" never skips a gap.
  // `today` is unfinished: the archive fills it with forecast (10.1 mm at noon on 2026-11-16
  // against ~3 mm at the airports), so it and anything after it end the top-up.
  // Returns a copy of data with each touched season's rain_to_date, total_day and cum moved on.
  function topUp(data, days, today) {
    const out = { ...data, seasons: data.seasons.map((s) => ({ ...s, cum: (s.cum || []).slice() })) };
    for (const [d, mm] of days) {
      if (d <= out.rain_last) continue;
      if (today && d >= today) break;
      if (typeof mm !== 'number' || !isFinite(mm) || mm < 0) break;
      const y = seasonY(d);
      let row = out.seasons.find((s) => s.y === y);
      if (!row) {
        row = { y, season: `${y}-${String((y + 1) % 100).padStart(2, '0')}`, soak: null, partial: true, rain_to_date: 0, total_day: null, cum: [] };
        out.seasons.push(row);
      }
      row.rain_to_date = Math.round(((row.rain_to_date || 0) + mm) * 10) / 10;
      if (!row.total_day && row.rain_to_date >= out.total.mm) row.total_day = d;
      if (row.cum.length === dayOfSeason(d, y)) row.cum.push(Math.round(row.rain_to_date));
      out.rain_last = d;
    }
    return out;
  }

  // How this season stands: of the past seasons, how many had passed the threshold by the same
  // day of their season. Counted by day of season so a leap February does not shift it.
  function pace(data, today) {
    const y = seasonY(today), day = dayOfSeason(today, y);
    const past = data.seasons.filter((s) => s.y < y);
    return { by: past.filter((s) => s.total_day && dayOfSeason(s.total_day, s.y) <= day).length, of: past.length };
  }

  // Rain since Aug 1 by day of season (build.py's cum, whole mm): this season's curve, every
  // earlier season's, and their median on each day all of them cover. `typical` is that median
  // on this season's last day, so "a typical season had N mm by now" compares like with like.
  function rainSoFar(data, y) {
    const row = data.seasons.find((s) => s.y === y);
    const now = (row && row.cum) || [];
    const past = data.seasons.filter((s) => s.y < y && s.cum && s.cum.length).map((s) => s.cum);
    const median = [];
    for (let k = 0; past.length && past.every((c) => c.length > k); k++) {
      const v = past.map((c) => c[k]).sort((a, b) => a - b), h = v.length >> 1;
      median.push(v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2);
    }
    const typical = now.length && median.length >= now.length ? median[now.length - 1] : null;
    return { now, past, median, typical };
  }

  // The rain chart's y-axis: 200 mm holds most seasons to midwinter, but a wet one runs past
  // it in November (2026-27 had 189 mm by Nov 19), so grow to the next 100 above this season.
  function rainScale(nowMax) {
    const max = Math.max(200, Math.ceil(((nowMax || 0) + 1) / 100) * 100), step = max > 200 ? 100 : 50;
    const ticks = [];
    for (let mm = 0; mm <= max; mm += step) ticks.push(mm);
    return { max, ticks };
  }

  // Sentinel-2 passes since the build, fetched by the page with the call fetch.py makes (the
  // Planetary Computer's statistics over data.s2_grass). s2Expr: NDVI on clear pixels, -9 on the
  // rest; reflectance from processing baseline 04.00 carries +1000, taken off in the sum.
  const s2Expr = (baseline) => `where((SCL==4)|(SCL==5),(B08-B04)/(B08+B04-${baseline >= '04.00' ? 2000 : 0}),-9)`;
  // One statistics answer -> [median NDVI of the clear pixels, clear fraction], or null. The
  // histogram's bins split [-1, 1], so the -9s fall outside it and its counts are the clear ones.
  function s2Scene(j) {
    const st = j && j.properties && j.properties.statistics, v = st && Object.values(st)[0];
    const h = v && v.histogram && v.histogram[0];
    if (!Array.isArray(h) || !h.length || !(v.count > 0)) return null;
    const n = h.reduce((a, b) => a + b, 0), w = 2 / h.length;
    if (!n) return [null, 0];
    for (let i = 0, acc = 0; i < h.length; acc += h[i], i++) {
      if (h[i] && acc + h[i] >= n / 2) return [-1 + w * (i + (n / 2 - acc) / h[i]), n / v.count];
    }
    return null;
  }
  // scenes: [[iso, processing, rawNdvi, clearFraction], ...]. Keeps those dated after the latest
  // view and at least half clear (build.py's rule), the latest processing of each day, mapped by
  // build.py's line. Returns data itself when nothing is new, else a copy with s2 extended.
  function s2TopUp(data, scenes) {
    const fit = data.s2_agree, all = views(data), after = all.length ? all[all.length - 1][0] : '';
    if (!fit || !Array.isArray(scenes)) return data;
    const by = {};
    for (const sc of scenes) {
      if (!sc) continue;
      const [d, proc, v, clear] = sc;
      if (!(d > after) || typeof v !== 'number' || !isFinite(v) || !(clear >= 0.5)) continue;
      if (!by[d] || proc > by[d][0]) by[d] = [proc, v];
    }
    const add = Object.keys(by).sort().map((d) => [d, Math.round((fit.a + fit.b * by[d][1]) * 1000) / 1000]);
    return add.length ? { ...data, s2: (data.s2 || []).concat(add) } : data;
  }

  // The passes after the latest view that were too cloudy to read (under half clear, or no
  // clear pixel at all), one date each. Without them the card's "last saw the Dish on Nov 29"
  // read as a stale page on Dec 8, when two passes had come since (Dec 1: 0% clear, Dec 4: 2%).
  // A scene that failed to answer (null) is not a cloudy pass: nothing is known about it.
  function s2Cloudy(data, scenes) {
    const all = views(data), after = all.length ? all[all.length - 1][0] : '';
    if (!Array.isArray(scenes)) return [];
    const out = new Set();
    for (const sc of scenes) {
      const [d, , v, clear] = sc || [];   // no date, so `d > after` drops it
      if (d > after && !(typeof v === 'number' && isFinite(v) && clear >= 0.5)) out.add(d);
    }
    return [...out].sort();
  }

  function headline(stats) {
    return `In ${stats.n} seasons the Dish has turned green as early as ${fmt(stats.earliest.greenup)} and as late as ${fmt(stats.latest.greenup)} — ${stats.spread_days} days apart.`;
  }

  // When the satellite last looked, so "not green yet" can be read as "not seen yet": its
  // composites land weeks after the days they cover (Nov 5's view arrived around Nov 20).
  // A view from before the rain passed the threshold says nothing against the forecast, so
  // say so (Dec 2026: the latest view was Nov 10, the rain passed 85 mm on Nov 16).
  function seen(c, data) {
    if (!c.last) return '';
    const early = c.reached && c.last[0] < c.reached;
    const what = early ? `, before the rain passed ${data.total.mm} mm: too soon to expect green` : ': not green yet';
    return ` The satellite last saw the Dish on ${fmt(c.last[0])}${what} (greenness ${c.last[1].toFixed(2)}${early ? '' : moved(c)}; green is ${c.threshold.toFixed(2)}).${clouded(c, data)}`;
  }
  // ", up from 0.30 before the rains": how far the latest view has come off the season's dry
  // level, the one question the card left open ("not green yet" read the same at 0.31 and 0.50).
  // 0.03 is about twice the Sentinel-2 mapping's error (0.016). It is not a clock: in past
  // seasons the first such rise after the threshold came 5 to 63 days before the green.
  function moved(c) {
    if (c.dry == null || !c.last) return '';
    // In thousandths, as the views are stored: 0.282 - 0.252 is 0.0299999... in floating point.
    return Math.round((c.last[1] - c.dry) * 1000) >= 30 ? `, up from ${c.dry.toFixed(2)} before the rains` : `, still at its dry-season ${c.dry.toFixed(2)}`;
  }
  // " The Dec 1 and Dec 4 passes since were too cloudy to see the ground." Only passes after
  // the view the card names, so a stale list can never contradict it.
  function clouded(c, data) {
    const d = (data.s2_cloudy || []).filter((x) => c.last && x > c.last[0]);
    if (!d.length) return '';
    if (d.length > 3) return ` All ${d.length} passes since, the latest on ${fmt(d[d.length - 1])}, were too cloudy to see the ground.`;
    const names = d.map(fmt), list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
    return ` The ${list} pass${d.length === 1 ? ' since was' : 'es since were'} too cloudy to see the ground.`;
  }

  // The satellite's "not green yet" moves the forecast on. Once the latest view is past the
  // window's soonest day, the past seasons that were also still not green that many days after
  // the threshold say more than the whole record: when half of them had turned, and how many ran
  // past the window (2026-12-12: the card still said "most likely around Dec 10" two days after
  // it, under a Dec 9 view that was not green). Fewer than 5 such seasons say nothing.
  function still(c, data) {
    if (!c.prediction || !c.last || c.last[0] < c.prediction.soonest) return null;
    const k = dayOfSeason(c.last[0], c.y) - dayOfSeason(c.reached, c.y);
    const lags = complete(data).map((s) => s.total_lag).filter((l) => typeof l === 'number' && l > k).sort((a, b) => a - b);
    if (lags.length < 5) return null;
    const half = lags[Math.ceil(lags.length / 2) - 1];
    return { k, n: lags.length, half, by: addDays(c.reached, half), past: lags.filter((l) => l > data.total.lag_q3).length };
  }
  function stillLine(c, data) {
    const s = still(c, data);
    if (!s) return '';
    const over = s.past ? `; ${s.past} of them went past ${fmt(c.prediction.latest)}` : '';
    return ` In the ${s.n} past seasons still not green ${s.k} days after passing ${data.total.mm} mm, half had turned within ${s.half} days, which this year is ${fmt(s.by)}${over}.`;
  }

  // The latest view is under green but within 0.03 of it (2026-12-14: 0.51 against 0.52, while
  // still() counted days alone and said "half had turned within 44 days, Dec 30"). The past
  // seasons that also had a view that close and not yet over their own green line say more:
  // how soon after that view they turned. 0.03 is moved()'s step, twice the Sentinel-2 mapping's
  // error. In thousandths, as moved() does. Fewer than 5 such seasons say nothing.
  function near(c, data) {
    if (c.greened || !c.last || c.last[0] < `${c.y}-09-15`) return null;
    const close = (thr, v) => { const s = Math.round((thr - v) * 1000); return s > 0 && s <= 30; };
    if (!close(c.threshold, c.last[1])) return null;
    const all = views(data), waits = [];
    for (const s of complete(data)) {
      const v = all.find(([d, x]) => d >= `${s.y}-09-15` && d < s.greenup && close(s.threshold, x));
      if (v) waits.push(dayOfSeason(s.greenup, s.y) - dayOfSeason(v[0], s.y));
    }
    if (waits.length < 5) return null;
    waits.sort((a, b) => a - b);
    const half = waits[Math.ceil(waits.length / 2) - 1];
    return { n: waits.length, half, by: addDays(c.last[0], half), max: waits[waits.length - 1] };
  }
  function nearLine(c, data) {
    const s = near(c, data);
    if (!s) return '';
    return ` In the ${s.n} past seasons with a view this close to green (within 0.03, not yet over it), half turned within ${s.half} days of that view, which this year is ${fmt(s.by)}; the longest wait was ${s.max} days.`;
  }
  // The closeness of the latest view says more than the days since the rain, so it takes the place.
  const forecast = (c, data) => nearLine(c, data) || stillLine(c, data);

  function nowLine(c, data) {
    const t = data.total;
    // Greened: say when the satellite saw it and how that sat against the rule, which is what
    // the card was predicting until then (it used to say only "greened this season (Nov 30)").
    if (c.greened) {
      const g = c.first && c.first[0] === c.greened ? ` (greenness ${c.first[1].toFixed(2)}; green is ${c.threshold.toFixed(2)})` : '';
      const head = `The satellite saw the Dish green on ${fmt(c.greened)}${g}`;
      const since = c.last && c.last[0] > c.greened ? ` Its latest view, ${fmt(c.last[0])}, reads ${c.last[1].toFixed(2)}.` : '';
      if (!c.reached) return `${head}, though the rain since August 1 is ${Math.round(c.rain)} mm as of ${fmt(data.rain_last)}, short of the ${t.mm} mm that usually comes first.${since}`;
      const lag = dayOfSeason(c.greened, c.y) - dayOfSeason(c.reached, c.y), n = Math.abs(lag);
      const when = `${n} day${n === 1 ? '' : 's'} ${lag < 0 ? 'before' : 'after'} the rain since August passed ${t.mm} mm on ${fmt(c.reached)}`;
      const vs = lag < t.lag_q1 ? 'sooner than' : lag > t.lag_q3 ? 'later than' : 'inside';
      return `${head}, ${when}: ${vs} the usual ${t.lag_q1}–${t.lag_q3} days.${since}`;
    }
    // Past the window with no green: say so, and when the satellite last looked, since its
    // composites run weeks behind and "not green yet" may only mean "not seen yet".
    if (c.prediction && data.rain_last > c.prediction.latest) return `The rain since August passed ${t.mm} mm on ${fmt(c.reached)} and is at ${Math.round(c.rain)} mm as of ${fmt(data.rain_last)}. The hills usually go green ${t.lag_q1}–${t.lag_q3} days after that, a window that closed ${fmt(c.prediction.latest)}, but the satellite has not shown it yet${c.last ? `: its latest view is from ${fmt(c.last[0])}` : ''}.${clouded(c, data)}${forecast(c, data)}`;
    if (c.prediction) return `The rain since August passed ${t.mm} mm on ${fmt(c.reached)} and is at ${Math.round(c.rain)} mm as of ${fmt(data.rain_last)}. In past seasons the hills went green ${t.lag_q1}–${t.lag_q3} days after that: expect green between ${fmt(c.prediction.soonest)} and ${fmt(c.prediction.latest)}${still(c, data) || near(c, data) ? '' : `, most likely around ${fmt(c.prediction.likely)}`}.${seen(c, data)}${forecast(c, data)}`;
    const p = pace(data, data.rain_last);
    const by = p.of ? ` By ${fmt(data.rain_last)}, ${p.by} of the last ${p.of} seasons had passed it.` : '';
    return `${Math.round(c.rain)} mm of rain since August 1, as of ${fmt(data.rain_last)}: ${Math.max(1, Math.round(t.mm - c.rain))} mm short of the ${t.mm} mm that comes before the green.${by} The hills have tended to go green ${t.lag_q1}–${t.lag_q3} days after the season's rain passes it.${seen(c, data)}`;
  }

  const api = { views, s2Expr, s2Scene, s2TopUp, s2Cloudy, seasonY, dayOfSeason, addDays, fmt, fmtY, colour, cells, complete, predict, current, still, near, topUp, pace, rainSoFar, rainScale, headline, nowLine };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.DG = api;
})();
