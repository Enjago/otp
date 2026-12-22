// analitika.js – izračuni za zavihek Analiza, brez DOM-a: dejstva, navzkrižni filtri, denarni tok,
// kategorije skozi čas, Pareto prejemnikov, vzorci v času in napoved. Zneski so v centih.
import { contributions, addMonths, groupKey, payeeName, changeOf, notSpend, monthOf } from './insights.js';

export const UNC = '__unc'; // nerazvrščeno
export const OTHER = '__other'; // združene manjše kategorije
export const DIMS = ['cat', 'gkey', 'wd', 'month', 'day'];
export const WD_SHORT = ['pon', 'tor', 'sre', 'čet', 'pet', 'sob', 'ned'];
export const WD_LONG = ['ponedeljek', 'torek', 'sreda', 'četrtek', 'petek', 'sobota', 'nedelja'];

const pad = (n) => String(n).padStart(2, '0');
const sum = (a) => a.reduce((x, y) => x + y, 0);
export const weekdayOf = (iso) => (new Date(`${iso.slice(0, 10)}T12:00:00Z`).getUTCDay() + 6) % 7;
export function daysInMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

// Meseci, v katerih so transakcije (za izbrani račun ali vse).
export function dataMonths(txs, account = null) {
  return [...new Set(txs.filter((t) => t.month && (!account || t.account === account)).map((t) => t.month))].sort();
}

// Dejstva: ena vrstica na prispevek transakcije (delitve med kategorije in razdelitve na več mesecev),
// z isto logiko kot mesečni pregled: prenosi ne štejejo, priliv v kategoriji stroška zmanjša porabo.
// base = del, ki pade v mesec plačila (samo ta ima pravi datum – za dneve v tednu in koledar).
export function facts(txs, { catMap = {}, aliases = {}, range = [], account = null } = {}) {
  const inRange = new Set(range);
  const rows = [];
  for (const t of txs) {
    if (!t.month || (account && t.account !== account)) continue;
    let gkey = null;
    let name = null;
    for (const c of contributions(t)) {
      if (!inRange.has(c.month)) continue;
      const cat = catMap[c.cat];
      if (notSpend(cat?.type)) continue;
      let exp = 0;
      let inc = 0;
      if (!cat) {
        if (c.amount < 0) exp = -c.amount;
        else inc = c.amount;
      } else if (cat.type === 'prihodek') inc = c.amount;
      else exp = -c.amount;
      if (gkey === null) {
        gkey = groupKey(t, aliases);
        name = payeeName(t, aliases) || '?';
      }
      const day = t.link?.date || t.date; // vračilo zniža dan nakupa
      const base = c.month === monthOf(t) && !!day;
      rows.push({ t, month: c.month, date: day || null, base, wd: base ? weekdayOf(day) : null, cat: cat ? cat.id : UNC, gkey, name, exp, inc });
    }
  }
  return rows;
}

// Denar, dan na stran (varčevanje, investicije) v obdobju – ni poraba, prikaže se posebej.
export function putAside(txs, { catMap = {}, range = [], account = null } = {}) {
  const inRange = new Set(range);
  let total = 0;
  for (const t of txs) {
    if (!t.month || (account && t.account !== account)) continue;
    for (const c of contributions(t)) if (inRange.has(c.month) && catMap[c.cat]?.type === 'investicija') total -= c.amount;
  }
  return total;
}

// ---------- navzkrižni filtri ----------
export const emptyFilters = () => ({ cat: null, gkey: null, wd: null, month: null, day: null });
export const activeDims = (f) => DIMS.filter((d) => f && f[d] !== null && f[d] !== undefined);
export const toggleFilter = (f, dim, v) => ({ ...f, [dim]: f[dim] === v ? null : v });

function matches(r, dim, v) {
  if (dim === 'cat') return r.cat === v;
  if (dim === 'gkey') return r.gkey === v;
  if (dim === 'wd') return r.base && r.wd === v;
  if (dim === 'month') return r.month === v;
  if (dim === 'day') return r.base && r.date === v;
  return true;
}

// Vrstice, ki ustrezajo vsem filtrom razen naštetih dimenzij (vsak graf ne filtrira samega sebe, ampak poudari izbiro).
export function filterRows(rows, f, except = []) {
  const act = activeDims(f).filter((d) => !except.includes(d));
  if (!act.length) return rows;
  return rows.filter((r) => act.every((d) => matches(r, d, f[d])));
}

// Filtri, ki ne veljajo več (mesec ali dan zunaj obdobja), se počistijo.
export function cleanFilters(f, range) {
  const out = { ...emptyFilters(), ...f };
  if (out.month && !range.includes(out.month)) out.month = null;
  if (out.day && !range.includes(out.day.slice(0, 7))) out.day = null;
  return out;
}

// ---------- seštevki ----------
export function totals(rows) {
  let exp = 0;
  let inc = 0;
  const ids = new Set();
  for (const r of rows) {
    exp += r.exp;
    inc += r.inc;
    if (r.exp > 0) ids.add(r.t.id);
  }
  return { exp, inc, net: inc - exp, n: ids.size, rate: inc > 0 ? (inc - exp) / inc : null };
}

export function monthly(rows, range, has = null) {
  const hasSet = has ? new Set(has) : null;
  const map = new Map(range.map((m) => [m, { month: m, exp: 0, inc: 0, has: hasSet ? hasSet.has(m) : true }]));
  for (const r of rows) {
    const e = map.get(r.month);
    if (!e) continue;
    e.exp += r.exp;
    e.inc += r.inc;
  }
  return [...map.values()];
}

// ---------- denarni tok (waterfall) ----------
// Prihodki → kategorije (kategorija z neto prilivom, npr. Flik, ki ti ga vrnejo, gre navzgor) → ostane.
export function waterfall(rows, { top = 7 } = {}) {
  const byCat = new Map();
  let income = 0;
  for (const r of rows) {
    income += r.inc;
    if (r.exp) byCat.set(r.cat, (byCat.get(r.cat) || 0) + r.exp);
  }
  const all = [...byCat.entries()].map(([cat, v]) => ({ cat, v })).filter((c) => c.v !== 0);
  const ups = all.filter((c) => c.v < 0).sort((a, b) => a.v - b.v);
  let downs = all.filter((c) => c.v > 0).sort((a, b) => b.v - a.v);
  let other = null;
  if (downs.length > top) {
    const rest = downs.slice(top - 1);
    other = { cat: OTHER, v: sum(rest.map((c) => c.v)), cats: rest.map((c) => c.cat) };
    downs = downs.slice(0, top - 1);
  }
  const spend = sum(all.map((c) => c.v));
  let level = income;
  const steps = [...ups, ...downs, ...(other ? [other] : [])].map((c) => {
    const start = level;
    level -= c.v;
    return { ...c, start, end: level, up: c.v < 0 };
  });
  const levels = [0, income, ...steps.map((s) => s.end)];
  return { income, spend, net: income - spend, steps, other, min: Math.min(...levels), max: Math.max(...levels) };
}

// ---------- kategorije skozi čas (small multiples) ----------
export function categorySeries(rows, range, has = range) {
  const idx = new Map(range.map((m, i) => [m, i]));
  const hasSet = new Set(has);
  const by = new Map();
  for (const r of rows) {
    if (!r.exp || !idx.has(r.month)) continue;
    if (!by.has(r.cat)) by.set(r.cat, range.map(() => 0));
    by.get(r.cat)[idx.get(r.month)] += r.exp;
  }
  const n = range.filter((m) => hasSet.has(m)).length;
  return [...by.entries()].map(([cat, arr]) => {
    const series = arr.map((v, i) => (hasSet.has(range[i]) ? v : null));
    const total = sum(arr);
    return { cat, series, total, avg: n ? Math.round(total / n) : 0, change: changeOf(series) };
  }).filter((c) => c.total > 0).sort((a, b) => b.total - a.total);
}

// ---------- matrika kategorija × mesec ----------
// level 0–4: mesec glede na druge mesece iste kategorije (0 = brez porabe), da izstopajo nenavadni meseci in ne le največje kategorije.
export function matrix(rows, range, has = range) {
  const cols = range.filter((m) => has.includes(m));
  const at = new Map(cols.map((m, i) => [m, i]));
  const by = new Map();
  for (const r of rows) {
    if (!r.exp || !at.has(r.month)) continue;
    if (!by.has(r.cat)) by.set(r.cat, cols.map(() => 0));
    by.get(r.cat)[at.get(r.month)] += r.exp;
  }
  // Tudi kategorije z neto prilivom (npr. vračila) ostanejo v matriki, da se vrstice seštejejo v vsoto.
  const out = [...by.entries()].map(([cat, series]) => {
    const pos = series.filter((v) => v > 0).sort((a, b) => a - b);
    const mid = pos.length ? quantile(pos, 0.5) : 0;
    const cells = series.map((v, i) => {
      let level = 0;
      if (v > 0) level = v < mid * 0.6 ? 1 : v <= mid * 1.25 ? 2 : v <= mid * 2 ? 3 : 4;
      return { month: cols[i], v, level };
    });
    const total = sum(series);
    return { cat, total, avg: Math.round(total / cols.length), cells };
  }).sort((a, b) => b.total - a.total);
  const totals = cols.map((m) => sum(rows.filter((r) => r.month === m).map((r) => r.exp)));
  return { cols, rows: out, totals, total: sum(totals) };
}

// ---------- Pareto in ABC prejemnikov ----------
export function pareto(rows) {
  const g = new Map();
  for (const r of rows) {
    if (!r.exp) continue;
    if (!g.has(r.gkey)) g.set(r.gkey, { gkey: r.gkey, name: r.name, spend: 0, ids: new Set() });
    const m = g.get(r.gkey);
    m.spend += r.exp;
    m.ids.add(r.t.id);
  }
  const sorted = [...g.values()].filter((m) => m.spend > 0).sort((a, b) => b.spend - a.spend || a.name.localeCompare(b.name, 'sl'));
  const total = sum(sorted.map((m) => m.spend));
  let cum = 0;
  const eps = 1e-9;
  const list = sorted.map((m, i) => {
    const before = total ? cum / total : 0;
    cum += m.spend;
    const cls = before < 0.8 - eps ? 'A' : before < 0.95 - eps ? 'B' : 'C';
    return { rank: i + 1, gkey: m.gkey, name: m.name, spend: m.spend, count: m.ids.size, share: total ? m.spend / total : 0, cum: total ? cum / total : 0, cls };
  });
  const n80 = list.length ? (list.findIndex((m) => m.cum >= 0.8 - eps) + 1 || list.length) : 0;
  const classes = {};
  for (const k of ['A', 'B', 'C']) {
    const xs = list.filter((m) => m.cls === k);
    classes[k] = { n: xs.length, spend: sum(xs.map((m) => m.spend)), share: total ? sum(xs.map((m) => m.spend)) / total : 0 };
  }
  return { list, total, n: list.length, n80, classes };
}

// ---------- vzorci v času ----------
// Koliko dni posameznega dneva v tednu je v mesecih s podatki (za povprečje na dan).
export function weekdayDays(months) {
  const days = new Array(7).fill(0);
  for (const m of months) {
    const n = daysInMonth(m);
    for (let d = 1; d <= n; d++) days[weekdayOf(`${m}-${pad(d)}`)]++;
  }
  return days;
}

export function weekdays(rows, months, onlyDay = null) {
  const days = onlyDay ? new Array(7).fill(0).map((_, i) => (i === weekdayOf(onlyDay) ? 1 : 0)) : weekdayDays(months);
  const tot = new Array(7).fill(0);
  const ids = WD_SHORT.map(() => new Set());
  for (const r of rows) {
    if (!r.base || r.wd === null || !r.exp) continue;
    tot[r.wd] += r.exp;
    if (r.exp > 0) ids[r.wd].add(r.t.id);
  }
  const out = tot.map((total, wd) => ({ wd, total, days: days[wd], avg: days[wd] ? total / days[wd] : 0, count: ids[wd].size }));
  const dayTotal = sum(days);
  const mean = dayTotal ? sum(tot) / dayTotal : 0;
  return { list: out, mean };
}

// Profil meseca: delež porabe po dnevih v mesecu in kumulativa (»do 10. dne porabiš 40 %«).
export function dayProfile(rows) {
  const byDay = new Array(31).fill(0);
  for (const r of rows) {
    if (!r.base || !r.exp) continue;
    byDay[Number(r.date.slice(8, 10)) - 1] += r.exp;
  }
  const total = sum(byDay);
  let run = 0;
  const cum = byDay.map((v) => {
    run += v;
    return total > 0 ? run / total : 0;
  });
  const half = total > 0 ? cum.findIndex((c) => c >= 0.5) + 1 : null;
  return { byDay, cum, total, half };
}

export function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

// Koledar: vrstice so meseci, stolpci dnevi 1–31. Barva po kvantilih dnevne porabe (5 stopenj).
export function heatmap(rows, months) {
  const want = new Set(months);
  const byDate = new Map();
  const ids = new Map();
  for (const r of rows) {
    if (!r.base || !r.exp || !want.has(r.month)) continue;
    byDate.set(r.date, (byDate.get(r.date) || 0) + r.exp);
    if (r.exp > 0) {
      if (!ids.has(r.date)) ids.set(r.date, new Set());
      ids.get(r.date).add(r.t.id);
    }
  }
  const vals = [...byDate.values()].filter((v) => v > 0).sort((a, b) => a - b);
  const thresholds = vals.length ? [0.25, 0.5, 0.75, 0.9].map((q) => quantile(vals, q)) : [];
  const grid = months.map((m) => {
    const n = daysInMonth(m);
    const days = [];
    for (let d = 1; d <= 31; d++) {
      if (d > n) {
        days.push(null);
        continue;
      }
      const date = `${m}-${pad(d)}`;
      days.push({ day: d, date, v: byDate.get(date) || 0, count: ids.get(date)?.size || 0, wd: weekdayOf(date) });
    }
    return { month: m, days, total: sum(days.filter(Boolean).map((x) => x.v)) };
  });
  return { grid, thresholds, max: vals.at(-1) || 0 };
}
export const binOf = (v, th) => (v <= 0 ? 0 : 1 + th.filter((x) => v > x).length);

// ---------- napoved ----------
// Zadnji mesec je lahko delen (izpisek do sredine meseca): vrne datum, do katerega so podatki.
export function coverage(batches, month, account = null) {
  let end = null;
  for (const b of batches) {
    if (account && b.account !== account) continue;
    const to = b.periodTo || '';
    if (to.slice(0, 7) !== month) continue;
    if (!end || to > end) end = to;
  }
  if (!end) return null;
  const day = Number(end.slice(8, 10));
  const days = daysInMonth(month);
  return { month, end, day, days, partial: day > 0 && day < days };
}

// Napoved: mediana zadnjih (največ 6) celih mesecev, razpon med 25. in 75. percentilom.
// Delen zadnji mesec: kar je že porabljeno + pričakovan preostanek po profilu meseca.
export function forecast(series, { horizon = 3, window = 6, partial = null, profileCum = null } = {}) {
  if (!series.length) return null;
  const hist = series.filter((x) => x.has && !(partial && x.month === partial.month)).slice(-window).map((x) => x.exp);
  if (hist.length < 3) return null;
  const s = [...hist].sort((a, b) => a - b);
  const mid = Math.round(quantile(s, 0.5));
  const lo = Math.round(quantile(s, 0.25));
  const hi = Math.round(quantile(s, 0.75));
  const last = series.at(-1).month;
  let part = null;
  if (partial) {
    const cur = series.find((x) => x.month === partial.month);
    const soFar = cur ? cur.exp : 0;
    const linear = 1 - partial.day / partial.days;
    const remain = profileCum && profileCum[partial.day - 1] > 0 ? Math.max(0, 1 - profileCum[partial.day - 1]) : linear;
    part = { month: partial.month, day: partial.day, soFar, mid: Math.round(soFar + mid * remain), lo: Math.round(soFar + lo * remain), hi: Math.round(soFar + hi * remain) };
  }
  const points = [];
  for (let i = 1; i <= horizon; i++) points.push({ month: addMonths(last, i), mid, lo, hi });
  return { mid, lo, hi, n: hist.length, points, partial: part };
}

// Ocena za koledarsko leto zadnjega meseca: dosedanja poraba + napoved za preostale mesece.
export function yearProjection(yearSeries, fc, lastMonth, prevYearTotal = null) {
  const year = lastMonth.slice(0, 4);
  const ytd = sum(yearSeries.filter((x) => x.has && x.month.startsWith(year)).map((x) => x.exp));
  const remaining = 12 - Number(lastMonth.slice(5, 7));
  const out = { year, ytd, remaining, prev: prevYearTotal, projected: null, lo: null, hi: null };
  if (remaining === 0 && !fc?.partial) {
    out.projected = ytd;
    out.lo = ytd;
    out.hi = ytd;
    out.complete = true;
  } else if (fc) {
    const p = fc.partial;
    out.projected = ytd + (p ? p.mid - p.soFar : 0) + fc.mid * remaining;
    out.lo = ytd + (p ? p.lo - p.soFar : 0) + fc.lo * remaining;
    out.hi = ytd + (p ? p.hi - p.soFar : 0) + fc.hi * remaining;
  }
  out.vsPrev = out.projected !== null && prevYearTotal > 0 ? (out.projected - prevYearTotal) / prevYearTotal : null;
  return out;
}

// ---------- drill-down ----------
export function txOfRows(rows) {
  const m = new Map();
  for (const r of rows) {
    if (!m.has(r.t.id)) m.set(r.t.id, { t: r.t, exp: 0, inc: 0 });
    const e = m.get(r.t.id);
    e.exp += r.exp;
    e.inc += r.inc;
  }
  return [...m.values()].sort((a, b) => (b.t.date || '').localeCompare(a.t.date || '') || b.exp - a.exp);
}
